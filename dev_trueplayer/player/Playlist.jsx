import { useEffect, useMemo, useRef, useState } from '@wordpress/element';
import Player from './Player';
import AssignmentPanel from './components/AssignmentPanel';
import LessonPanel, { lessonRequest } from './components/LessonPanel';
import { resolveCustomize } from './customize';
import { normalizeConfig } from '@Utils/audio';
import { __, __sprintf } from '@Utils/translation';

/**
 * Load-strategy resolution, mirrored from includes/shortcode.php's
 * Shortcode::render() — a playlist has no SSR facade pass, so the client
 * works this out from the video's own config payload instead.
 */
function resolveLoadStrategy( config ) {
	const behavior = ( config && config.customize && config.customize.behavior ) || {};
	const apMode = behavior.autoplayMode || '';
	const autoplay = apMode ? apMode !== 'off' : !! behavior.autoplay;
	let strategy = [ 'facade', 'eager', 'onvisible' ].includes( behavior.loadStrategy ) ? behavior.loadStrategy : 'facade';
	if ( autoplay ) {
		strategy = 'eager';
	}
	return { strategy, autoplay };
}

/**
 * The effective accent for a member video — built-in default, then the
 * site-wide default, then the video's own value (resolveCustomize handles the
 * layering, including the legacy `branding.accent`).
 */
function resolveAccent( config ) {
	return resolveCustomize( config || {} ).appearance.accent || '';
}

/** Static poster + play button — matches the standalone embed's facade
 *  markup/CSS (includes/shortcode.php's render_facade()) so `.tp-facade`
 *  styling applies as-is. */
function Facade( { config, onPlay } ) {
	const source = ( config && config.source ) || {};
	const isAudio = source.mediaType === 'audio';
	const poster = source.poster || '';
	const appearance = ( config && config.customize && config.customize.appearance ) || {};
	const accent = resolveAccent( config );
	const ratio = appearance.aspectRatio || '';

	const style = {};
	if ( accent ) {
		style[ '--tp-accent' ] = accent;
	}
	if ( ratio && ratio !== '16:9' && ! isAudio && /^\d+:\d+$/.test( ratio ) ) {
		style.aspectRatio = ratio.replace( ':', ' / ' );
	}

	return (
		<button type="button" className={ `tp-facade${ isAudio ? ' is-audio' : '' }` } style={ style } aria-label={ __( 'Play video' ) } onClick={ onPlay }>
			{ poster && <img className="tp-facade-poster" src={ poster } alt="" loading="lazy" decoding="async" /> }
			<span className="tp-facade-btn">
				<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z" /></svg>
			</span>
		</button>
	);
}

/**
 * Renders a group of videos as a sidebar (main player + list) or a grid.
 * Clicking an item swaps the active video; autoplay-next advances on end.
 */
export default function Playlist( { data } ) {
	// Resolve each member's media type once, up front — the same job
	// mount.js's readConfig does for a standalone embed. Both the Facade and
	// the Player below read from these, so doing it here is what keeps them
	// agreeing about whether an item is audio.
	const items = useMemo(
		() => ( data.items || [] ).map( ( item ) => (
			'video' === ( item.type || 'video' ) ? { ...item, config: normalizeConfig( item.config || {} ) } : item
		) ),
		[ data.items ]
	);
	const first = items[ 0 ];
	const initial = ( first && 'video' === ( first.type || 'video' ) ) ? resolveLoadStrategy( first.config ) : { strategy: 'eager', autoplay: false };

	const [ active, setActive ] = useState( 0 );
	const [ autoStart, setAutoStart ] = useState( initial.autoplay );
	// Gates mounting the real <Player> (and the video element / provider it
	// creates on mount regardless of autoStart) the same way the standalone
	// embed's poster facade does — so a playlist sitting below the fold
	// doesn't pay the player-bundle + metadata-request cost on page load.
	const [ booted, setBooted ] = useState( initial.strategy === 'eager' );
	const containerRef = useRef( null );
	const item = items[ active ];

	// Which text and file lessons this visitor has completed, and which are not
	// open to them yet.
	const [ done, setDone ] = useState( [] );
	const [ locked, setLocked ] = useState( [] );
	const refreshLessons = () => {
		const lesson = items.find( ( it ) => 'lesson' === it.type );
		if ( lesson ) {
			lessonRequest( lesson.endpoint ).then( ( r ) => {
				( r.completed || [] ).forEach( addDone );
				setLocked( r.locked || [] );
			} ).catch( () => {} );
		}
	};
	const addDone = ( ref ) => setDone( ( list ) => ( list.includes( ref ) ? list : [ ...list, ref ] ) );
	// Finishing one lesson can open the next.
	const markDone = ( ref ) => {
		if ( ! done.includes( ref ) ) {
			addDone( ref );
			refreshLessons();
		}
	};
	// Checked again on every move: watching a video can unlock a lesson too.
	useEffect( () => {
		refreshLessons();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ active ] );

	useEffect( () => {
		if ( booted || initial.strategy !== 'onvisible' || ! ( 'IntersectionObserver' in window ) ) {
			return;
		}
		const node = containerRef.current;
		if ( ! node ) {
			return;
		}
		const io = new IntersectionObserver(
			( entries ) => {
				if ( entries.some( ( entry ) => entry.isIntersecting ) ) {
					io.disconnect();
					setBooted( true );
				}
			},
			{ rootMargin: '200px' }
		);
		io.observe( node );
		return () => io.disconnect();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [ booted ] );

	// Picking an item (or auto-advancing) should play it; the first render just
	// shows its poster so nothing loads until the viewer chooses to watch.
	const pick = ( i ) => {
		setActive( i );
		setAutoStart( true );
		setBooted( true );
	};
	// "Move to the next track" and "should we move on our own when this one
	// ends" were one function, which left no way to offer a Next button without
	// also enabling auto-advance. They are separate now; onEnded still consults
	// autoplayNext, so end-of-track behaviour is unchanged.
	const advance = () => {
		if ( active < items.length - 1 ) {
			pick( active + 1 );
		}
	};
	const goPrev = () => {
		if ( active > 0 ) {
			pick( active - 1 );
		}
	};
	const onTrackEnded = () => {
		if ( data.autoplayNext ) {
			advance();
		}
	};

	if ( ! item ) {
		return null;
	}

	// Grid shows poster thumbnails; the sidebar uses a compact icon so the list
	// stays slim (and titles get more room).
	const isGrid = data.layout === 'grid';

	const accent = resolveAccent( item.config );

	const isCourse = 'course' === data.kind;
	// A Cloud playlist or course keeps its list in a drawer that slides over the player.
	const slide = !! data.kind;
	const [ drawer, setDrawer ] = useState( false );
	const choose = ( i ) => {
		pick( i );
		setDrawer( false );
	};
	// A course lists its lessons under their sections, in the author's order of sections.
	const sectionGroups = [];
	if ( isCourse ) {
		const known = ( data.sections || [] ).map( ( sec ) => ( { id: sec.id, title: sec.title, indexes: [] } ) );
		const loose = { id: '', title: known.length ? __( 'Other' ) : '', indexes: [] };
		items.forEach( ( it, i ) => {
			( known.find( ( g ) => g.id === it.section ) || loose ).indexes.push( i );
		} );
		if ( loose.indexes.length ) {
			sectionGroups.push( loose );
		}
		known.forEach( ( g ) => g.indexes.length && sectionGroups.push( g ) );
		// Unsectioned items lead when the course has sections only for some.
		sectionGroups.sort( ( x, y ) => ( '' === x.id ? -1 : '' === y.id ? 1 : 0 ) );
	}

	const renderItem = ( it, i ) => {
						const isAssignment = 'assignment' === it.type;
		const isLesson = 'lesson' === it.type;
		const itemKey = isAssignment ? `a${ it.assignmentId }` : isLesson ? it.ref : it.videoId;
		return (
			<button key={ itemKey } className={ `tp-pl-item ${ i === active ? 'is-active' : '' }` } onClick={ () => choose( i ) }>
				{ isLesson ? (
					<span className="tp-pl-icon" aria-hidden="true">
						{ 'file' === it.kind ? (
							<svg viewBox="0 0 24 24"><path d="M5 20h14v-2H5v2zM19 9h-4V3H9v6H5l7 7 7-7z" /></svg>
						) : (
							<svg viewBox="0 0 24 24"><path d="M4 5h16v2H4V5zm0 6h16v2H4v-2zm0 6h10v2H4v-2z" /></svg>
						) }
					</span>
				) : isAssignment ? (
					<span className="tp-pl-icon tp-pl-icon--assignment" aria-hidden="true">
						<svg viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5V5.5z" /><path d="M4 20.5A2.5 2.5 0 016.5 18H20" /></svg>
					</span>
				) : isGrid ? (
					<span className="tp-pl-thumb" style={ it.poster ? { backgroundImage: `url("${ it.poster }")` } : undefined }>
						{ ! it.poster && ( i + 1 ) }
					</span>
				) : (
					<span className="tp-pl-icon" aria-hidden="true">
						<svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
					</span>
				) }
				{ data.showTitles && (
					<span className="tp-pl-item-title">
						{ it.title || ( isAssignment ? __( 'Assignment' ) : __sprintf( 'Video %d', i + 1 ) ) }
					</span>
				) }
				{ isLesson && locked.includes( it.ref ) && <span className="tp-pl-locked" role="img" aria-label={ __( 'Locked' ) }>🔒</span> }
				{ isLesson && done.includes( it.ref ) && ! locked.includes( it.ref ) && <span className="tp-pl-done" role="img" aria-label={ __( 'Completed' ) }>✓</span> }
			</button>
		);
	};


	const listNode = (
				<div className="tp-pl-list">
			{ isCourse ? sectionGroups.map( ( group ) => (
				<div className="tp-pl-section" key={ group.id }>
					{ group.title && <div className="tp-pl-section-title">{ group.title }</div> }
					{ group.indexes.map( ( i ) => renderItem( items[ i ], i ) ) }
				</div>
			) ) : items.map( renderItem ) }
		</div>
	);

	return (
		<div
			className={ `tp-pl ${ slide ? 'tp-pl-slide' : `tp-pl-${ data.layout }` }${ isCourse ? ' is-course' : '' }` }
			ref={ containerRef }
			style={ accent ? { '--tp-accent': accent } : undefined }
		>
			{ slide ? (
				data.title && <div className="tp-pl-title">{ data.title }</div>
			) : isCourse ? (
				<div className="tp-pl-head">
					<span className="tp-pl-badge">{ __( 'Course' ) }</span>
					{ data.title && <div className="tp-pl-title">{ data.title }</div> }
					<div className="tp-pl-meta">
						{ __sprintf( '%d lessons', items.length ) }
						{ ( data.sections || [] ).length > 0 && ' · ' + __sprintf( '%d sections', data.sections.length ) }
					</div>
				</div>
			) : (
				data.title && <div className="tp-pl-title">{ data.title }</div>
			) }
			<div className="tp-pl-body">
				<div className="tp-pl-main">
					<div className="trueplayer-mount">
						{ 'lesson' === item.type ? (
							<LessonPanel
								key={ item.ref }
								endpoint={ item.endpoint }
								lessonRef={ item.ref }
								title={ item.title }
								completed={ done.includes( item.ref ) }
								onComplete={ markDone }
							/>
						) : 'assignment' === item.type ? (
							<AssignmentPanel assignmentId={ item.assignmentId } title={ item.title } />
						) : booted ? (
							<Player
								key={ item.videoId }
								videoId={ item.videoId }
								config={ item.config }
								title={ item.title }
								autoStart={ autoStart }
								onEnded={ onTrackEnded }
								/* Null at the ends of the list — the player reads the
								   absence as "no such track" and hides the button. */
								onPrev={ active > 0 ? goPrev : null }
								onNext={ active < items.length - 1 ? advance : null }
							/>
						) : (
							<Facade config={ item.config } onPlay={ () => pick( active ) } />
						) }
					</div>
					{ slide && (
						<>
							<button
								type="button"
								className={ `tp-pl-toggle${ drawer ? ' is-hidden' : '' }` }
								tabIndex={ drawer ? -1 : 0 }
								aria-expanded={ drawer }
								onClick={ () => setDrawer( ( o ) => ! o ) }
							>
								<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16v2H4V6zm0 5h16v2H4v-2zm0 5h10v2H4v-2z" /></svg>
								<span>{ isCourse ? __( 'Course content' ) : __( 'Playlist' ) }</span>
							</button>
							<aside className={ `tp-pl-drawer${ drawer ? ' is-open' : '' }` } aria-hidden={ ! drawer }>
								<div className="tp-pl-drawer-head">
									<div className="tp-pl-drawer-titles">
										<span className="tp-pl-badge">{ isCourse ? __( 'Course' ) : __( 'Playlist' ) }</span>
										{ data.title && <div className="tp-pl-drawer-title">{ data.title }</div> }
										<div className="tp-pl-meta">
											{ isCourse
												? ( 1 === items.length ? __( '1 lesson' ) : __sprintf( '%d lessons', items.length ) )
												: ( 1 === items.length ? __( '1 video' ) : __sprintf( '%d videos', items.length ) ) }
											{ isCourse && ( data.sections || [] ).length > 0 && ' · ' + ( 1 === data.sections.length ? __( '1 section' ) : __sprintf( '%d sections', data.sections.length ) ) }
										</div>
									</div>
									<button type="button" className="tp-pl-close" aria-label={ __( 'Close' ) } onClick={ () => setDrawer( false ) }>×</button>
								</div>
								{ listNode }
							</aside>
						</>
					) }
				</div>
				{ ! slide && listNode }
			</div>
		</div>
	);
}
