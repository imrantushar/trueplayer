import { useState, useEffect, useRef, createPortal } from '@wordpress/element';
import { api } from '../api';
import { uploadLessonFile, MAX_LESSON_FILE } from '../lessonUpload';
import { Icon } from '../components/icons';
import { Card, Button, Input, Select, Toggle, Badge, Field, sourceMeta } from '../components/UI';
import { BsTrash } from 'react-icons/bs';
import { __, __sprintf, _nSprintf } from '@Utils/translation';

const uid = () => Math.random().toString( 36 ).slice( 2, 9 );

/**
 * The playlist in order: video ids (numbers) and text or file lesson refs
 * (strings). `config.videos` stays the video list every other reader uses;
 * `config.order` only matters once there is something besides videos.
 */
function orderOf( config ) {
	const all = [ ...( config.videos || [] ), ...( config.lessons || [] ).map( ( l ) => l.ref ) ];
	const kept = ( config.order || [] ).filter( ( key ) => all.includes( key ) );
	return [ ...kept, ...all.filter( ( key ) => ! kept.includes( key ) ) ];
}

const withOrder = ( config, order ) => ( { ...config, order, videos: order.filter( ( key ) => 'number' === typeof key ) } );

// The same choices a video has under its drip settings.
const RELEASE_MODES = [
	{ value: 'none', label: __( 'Right away' ) },
	{ value: 'by_date', label: __( 'On a fixed date' ) },
	{ value: 'after_enroll', label: __( 'Days after enrollment' ) },
	{ value: 'sequential', label: __( 'After the previous item is complete' ) },
	{ value: 'after_previous', label: __( 'Days after the previous item is complete' ) },
	{ value: 'by_section', label: __( 'With its section' ) },
];

/** When a text or file lesson opens. A video's schedule is set on the video. */
function LessonRelease( { drip = {}, onChange } ) {
	const mode = drip.mode || 'none';
	const change = ( partial ) => onChange( { ...drip, ...partial } );
	return (
		<>
			<Field label={ __( 'When it opens' ) } className="mt-3">
				<Select value={ mode } onChange={ ( e ) => change( { mode: e.target.value } ) }>
					{ RELEASE_MODES.map( ( m ) => <option key={ m.value } value={ m.value }>{ m.label }</option> ) }
				</Select>
			</Field>
			{ 'by_date' === mode && (
				<Field label={ __( 'Available from' ) } className="mt-3">
					<Input type="datetime-local" value={ drip.date || '' } onChange={ ( e ) => change( { date: e.target.value } ) } />
				</Field>
			) }
			{ ( 'after_enroll' === mode || 'after_previous' === mode ) && (
				<Field label={ __( 'Number of days' ) } className="mt-3">
					<Input type="number" min="0" value={ drip.days || 0 } onChange={ ( e ) => change( { days: parseInt( e.target.value, 10 ) || 0 } ) } />
				</Field>
			) }
			{ 'by_section' === mode && (
				<p className="text-xs text-gray-500 mt-2">{ __( 'Put the lesson in a section below. Each section opens the set number of days after the one before it.' ) }</p>
			) }
		</>
	);
}

const fileSize = ( bytes ) => ( bytes < 1048576 ? `${ Math.max( 1, Math.round( bytes / 1024 ) ) } KB` : `${ ( bytes / 1048576 ).toFixed( 1 ) } MB` );

// navigator.clipboard.writeText needs a secure context; fall back to the
// classic textarea + execCommand trick (e.g. plain-http local dev sites).
function legacyCopy( text ) {
	const ta = document.createElement( 'textarea' );
	ta.value = text;
	ta.style.position = 'fixed';
	ta.style.opacity = '0';
	document.body.appendChild( ta );
	ta.select();
	let ok = false;
	try {
		ok = document.execCommand( 'copy' );
	} catch ( e ) {
		ok = false;
	}
	document.body.removeChild( ta );
	return ok;
}

/**
 * A course made in the TruePlayer Cloud dashboard. This site holds a copy to
 * show it; changes are made in the dashboard and collected from there.
 */
function CloudCourse( { playlist, onBack, onEditState } ) {
	const { config = {}, cloud } = playlist;
	const lessons = Object.fromEntries( ( config.lessons || [] ).map( ( l ) => [ l.ref, l ] ) );

	useEffect( () => {
		onEditState && onEditState( { title: playlist.title, dirty: false, onBack, onTitleChange: () => {} } );
		return () => onEditState && onEditState( null );
	}, [] );

	return (
		<Card className="p-6">
			<h3 className="font-semibold text-ink !mb-2">{ playlist.title }</h3>
			<p className="text-sm text-gray-500 mb-4">{ __( 'This course is made and edited in TruePlayer Cloud. Changes made there appear here within a minute.' ) }</p>
			<ol className="space-y-2 mb-4">
				{ orderOf( config ).map( ( key, i ) => (
					<li key={ key } className="flex items-center gap-2 border border-line rounded-md p-2 bg-white text-sm">
						<span className="text-xs text-gray-400 w-4 text-center">{ i + 1 }</span>
						<span className="flex-1 truncate">{ lessons[ key ]?.title || cloud.titles?.[ key ] }</span>
						<Badge tone="brand">{ lessons[ key ] ? ( 'file' === lessons[ key ].kind ? __( 'File' ) : __( 'Text' ) ) : __( 'Video' ) }</Badge>
					</li>
				) ) }
			</ol>
			<p className="text-sm mb-4"><code>{ playlist.shortcode }</code></p>
			{ cloud.editUrl && (
				<a className="text-sm font-medium" href={ cloud.editUrl } target="_blank" rel="noreferrer">{ __( 'Edit in Cloud' ) }</a>
			) }
		</Card>
	);
}

/** Hands this course to the TruePlayer Cloud dashboard, where it is edited from then on. */
function MoveToCloud( { id, dirty, onMoved } ) {
	const [ busy, setBusy ] = useState( false );
	const [ error, setError ] = useState( '' );

	const move = async () => {
		if ( ! window.confirm( __( 'Move this course to TruePlayer Cloud? Learners keep their progress. From then on it is edited in the Cloud dashboard, and its videos and assignments can no longer be changed here. This cannot be undone.' ) ) ) {
			return;
		}
		setBusy( true );
		setError( '' );
		try {
			await api.moveCourseToCloud( id );
			onMoved();
		} catch ( e ) {
			setError( e?.message || __( 'The course could not be moved.' ) );
			setBusy( false );
		}
	};

	return (
		<div className="mt-4 pt-4 border-t border-line">
			<Button size="sm" onClick={ move } disabled={ busy || dirty }>{ busy ? __( 'Moving…' ) : __( 'Move to TruePlayer Cloud' ) }</Button>
			{ dirty && <p className="text-xs text-gray-500 mt-2">{ __( 'Save your changes first.' ) }</p> }
			{ error && <p className="text-xs text-red-600 mt-2">{ error }</p> }
		</div>
	);
}

// The playlist editor, reused by the combined Videos screen (Library).
export function PlaylistEditor( props ) {
	return props.playlist.cloud ? <CloudCourse { ...props } /> : <LocalPlaylistEditor { ...props } />;
}

function LocalPlaylistEditor( { playlist, videos, onBack, onSaved, onEditState } ) {
	const [ title, setTitle ] = useState( playlist.title );
	const [ config, setConfig ] = useState( { layout: 'sidebar', videos: [], autoplayNext: true, showTitles: true, ...( playlist.config || {} ) } );
	const [ saving, setSaving ] = useState( false );
	const [ saved, setSaved ] = useState( false );
	const [ dirty, setDirty ] = useState( false );
	const [ toolbarSlot, setToolbarSlot ] = useState( null );
	const mounted = useRef( false );

	const [ adding, setAdding ] = useState( false );
	const [ query, setQuery ] = useState( '' );
	const [ dragIndex, setDragIndex ] = useState( null );
	const [ overIndex, setOverIndex ] = useState( null );
	const [ copied, setCopied ] = useState( false );

	const copyShortcode = () => {
		const sc = playlist.shortcode;
		if ( ! sc ) {
			return;
		}
		const markCopied = () => {
			setCopied( true );
			setTimeout( () => setCopied( false ), 1500 );
		};
		if ( navigator.clipboard && window.isSecureContext ) {
			navigator.clipboard.writeText( sc ).then( markCopied ).catch( () => {
				if ( legacyCopy( sc ) ) {
					markCopied();
				}
			} );
		} else if ( legacyCopy( sc ) ) {
			markCopied();
		}
	};

	useEffect( () => {
		setToolbarSlot( document.getElementById( 'tp-topbar-slot' ) );
	}, [] );

	// title/config are seeded once from `playlist` — any change after mount is
	// a real edit.
	useEffect( () => {
		if ( ! mounted.current ) {
			mounted.current = true;
			return;
		}
		setDirty( true );
	}, [ title, config ] );

	// Report title/dirty/back state up to the app shell — it drives the
	// breadcrumb ("Media playlists > this playlist", title editable right in
	// the trail, parent crumb clicking back) and the unsaved-changes guard.
	useEffect( () => {
		onEditState && onEditState( { title, dirty, onBack, onTitleChange: setTitle } );
	}, [ title, dirty ] );
	useEffect( () => () => onEditState && onEditState( null ), [] );

	const set = ( partial ) => setConfig( ( c ) => ( { ...c, ...partial } ) );
	const selected = config.videos || [];
	const byId = Object.fromEntries( videos.map( ( v ) => [ v.id, v ] ) );
	// Videos not already in the playlist, filtered by the search box.
	const available = videos.filter( ( v ) => ! selected.includes( v.id ) );
	const results = available.filter( ( v ) => ( v.title || '' ).toLowerCase().includes( query.trim().toLowerCase() ) );

	const order = orderOf( config );
	const lessons = Object.fromEntries( ( config.lessons || [] ).map( ( l ) => [ l.ref, l ] ) );
	const hasLessons = ( config.lessons || [] ).length > 0;
	// Text and file lessons are served by TruePlayer Cloud, which only takes a
	// playlist whose videos are all hosted there.
	const lessonsOn = !! window.TruePlayerGlobal?.cloudLessons;
	const allCloud = selected.every( ( id ) => ! byId[ id ] || 'cloud' === byId[ id ].config?.source?.type );
	const [ openRef, setOpenRef ] = useState( null );
	const [ uploading, setUploading ] = useState( '' );
	const [ uploadError, setUploadError ] = useState( '' );
	const fileInput = useRef( null );

	const add = ( id ) => setConfig( ( c ) => withOrder( c, [ ...orderOf( c ), id ] ) );
	const addLesson = ( lesson ) => setConfig( ( c ) => {
		const next = { ...c, lessons: [ ...( c.lessons || [] ), lesson ] };
		return withOrder( next, orderOf( next ) );
	} );
	const editLesson = ( ref, partial ) => set( { lessons: config.lessons.map( ( l ) => ( l.ref === ref ? { ...l, ...partial } : l ) ) } );
	const remove = ( key ) => {
		if ( 'file' === lessons[ key ]?.kind && ! window.confirm( __( 'Remove this lesson? Its file is deleted from TruePlayer Cloud when you save.' ) ) ) {
			return;
		}
		setConfig( ( c ) => withOrder( { ...c, lessons: ( c.lessons || [] ).filter( ( l ) => l.ref !== key ) }, orderOf( c ).filter( ( x ) => x !== key ) ) );
	};
	const move = ( i, dir ) => {
		const next = [ ...order ];
		const j = i + dir;
		if ( j < 0 || j >= next.length ) {
			return;
		}
		[ next[ i ], next[ j ] ] = [ next[ j ], next[ i ] ];
		setConfig( ( c ) => withOrder( c, next ) );
	};
	const reorder = ( from, to ) => {
		if ( from === null || to === null || from === to ) {
			return;
		}
		const next = [ ...order ];
		const [ moved ] = next.splice( from, 1 );
		next.splice( to, 0, moved );
		setConfig( ( c ) => withOrder( c, next ) );
	};

	const addTextLesson = () => {
		const ref = `l${ uid() }`;
		addLesson( { ref, kind: 'text', title: __( 'New text lesson' ), body: '' } );
		setOpenRef( ref );
	};
	const addFileLesson = async ( file ) => {
		if ( ! file ) {
			return;
		}
		setUploadError( '' );
		if ( file.size > MAX_LESSON_FILE ) {
			setUploadError( __( 'A lesson file can be at most 100 MB.' ) );
			return;
		}
		setUploading( file.name );
		try {
			const fileId = await uploadLessonFile( file );
			addLesson( { ref: `l${ uid() }`, kind: 'file', title: file.name.replace( /\.[^.]+$/, '' ), fileId, filename: file.name, size: file.size } );
		} catch ( e ) {
			setUploadError( e.message );
		} finally {
			setUploading( '' );
		}
	};
	const titleOf = ( key ) => lessons[ key ]?.title || byId[ key ]?.title || __sprintf( '#%d', key );

	const save = async () => {
		setSaving( true );
		try {
			await api.updatePlaylist( playlist.id, { title, config } );
			setDirty( false );
			setSaved( true );
			setTimeout( () => setSaved( false ), 2000 );
			onSaved();
		} finally {
			setSaving( false );
		}
	};

	/**
	 * Sections — an optional grouping of this playlist's own `videos`, read by
	 * the drip addon's `by_section` mode (DripService::section_index()) and
	 * its `dripIntervalDays`. A video belongs to at most one section; anything
	 * in `selected` but not listed in any section's `videoIds` counts as
	 * unsectioned (section 0 on the backend — unlocks immediately on
	 * enrollment, same as no sections at all).
	 */
	const sections = config.sections || [];
	const setSections = ( next ) => set( { sections: next } );
	const inSection = ( section ) => [ ...( section.videoIds || [] ), ...( section.lessonRefs || [] ) ];
	const sectioned = new Set( sections.flatMap( inSection ) );
	const unsectioned = order.filter( ( key ) => ! sectioned.has( key ) );
	const listOf = ( key ) => ( 'number' === typeof key ? 'videoIds' : 'lessonRefs' );

	const addSection = () => setSections( [ ...sections, { id: uid(), title: __sprintf( 'Section %d', sections.length + 1 ), videoIds: [] } ] );
	const removeSection = ( i ) => setSections( sections.filter( ( _, idx ) => idx !== i ) );
	const renameSection = ( i, value ) => setSections( sections.map( ( s, idx ) => ( idx === i ? { ...s, title: value } : s ) ) );
	// An item moves into this section (and out of whichever one it was in,
	// since it can only be in one) rather than being added to several.
	const addToSection = ( i, key ) => setSections(
		sections.map( ( s, idx ) => {
			const list = ( s[ listOf( key ) ] || [] ).filter( ( x ) => x !== key );
			return { ...s, [ listOf( key ) ]: idx === i ? [ ...list, key ] : list };
		} )
	);
	const removeFromSection = ( i, key ) => setSections(
		sections.map( ( s, idx ) => ( idx === i ? { ...s, [ listOf( key ) ]: s[ listOf( key ) ].filter( ( x ) => x !== key ) } : s ) )
	);

	/**
	 * Assignments attached to this course — stored on the assignment's own
	 * config (`playlistId`/`position`), not inside this playlist's own
	 * `config.videos`: an assignment is a different CPT, and
	 * `Playlist::video_payload()` only ever resolves real `tp_video` posts.
	 * Each change here saves immediately through the assignments API, not
	 * through this screen's own Save button.
	 */
	const [ assignments, setAssignments ] = useState( null );
	const loadAssignments = () => api.listAssignments().then( setAssignments ).catch( () => setAssignments( [] ) );
	useEffect( () => { loadAssignments(); }, [] );

	const attached = ( assignments || [] )
		.filter( ( a ) => ( a.config?.playlistId || 0 ) === playlist.id )
		.sort( ( a, b ) => ( a.config?.position || 0 ) - ( b.config?.position || 0 ) );
	const attachable = ( assignments || [] ).filter( ( a ) => ( a.config?.playlistId || 0 ) !== playlist.id );

	const attachAssignment = async ( assignmentId ) => {
		const a = ( assignments || [] ).find( ( x ) => x.id === assignmentId );
		if ( ! a ) {
			return;
		}
		await api.updateAssignment( assignmentId, { config: { ...a.config, playlistId: playlist.id, position: attached.length } } );
		loadAssignments();
	};
	const detachAssignment = async ( assignmentId ) => {
		const a = ( assignments || [] ).find( ( x ) => x.id === assignmentId );
		if ( ! a ) {
			return;
		}
		await api.updateAssignment( assignmentId, { config: { ...a.config, playlistId: 0, position: 0 } } );
		loadAssignments();
	};
	const moveAssignment = async ( i, dir ) => {
		const j = i + dir;
		if ( j < 0 || j >= attached.length ) {
			return;
		}
		await Promise.all( [
			api.updateAssignment( attached[ i ].id, { config: { ...attached[ i ].config, position: attached[ j ].config?.position || 0 } } ),
			api.updateAssignment( attached[ j ].id, { config: { ...attached[ j ].config, position: attached[ i ].config?.position || 0 } } ),
		] );
		loadAssignments();
	};

	return (
		<div>
			{ /* Save lives in the topbar (portaled) — same pattern as the video editor. */ }
			{ toolbarSlot && createPortal(
				<>
					{ saved && <span className="inline-flex items-center gap-1 text-sm text-green-600"><Icon name="checkmark" className="w-4 h-4" /> { __( 'Saved' ) }</span> }
					<Button onClick={ save } disabled={ saving || ! dirty || !! uploading }>{ saving ? __( 'Saving…' ) : __( 'Save' ) }</Button>
				</>,
				toolbarSlot
			) }
			<div className="grid md:grid-cols-2 gap-6">
				<Card className="p-6">
					<h3 className="font-semibold text-ink !mb-5 !pb-4 border-b border-solid border-line">{ __( 'Playlist settings' ) }</h3>
					<Field label={ __( 'Layout' ) }>
						<Select value={ config.layout } onChange={ ( e ) => set( { layout: e.target.value } ) }>
							<option value="sidebar">{ __( 'Sidebar (player + list)' ) }</option>
							<option value="grid">{ __( 'Grid (cards)' ) }</option>
						</Select>
					</Field>
					<Toggle checked={ config.autoplayNext } onChange={ ( v ) => set( { autoplayNext: v } ) } label={ __( 'Autoplay the next video' ) } className="mb-6" />
					<Toggle checked={ config.showTitles } onChange={ ( v ) => set( { showTitles: v } ) } label={ __( 'Show video titles' ) } />
					<div className="mt-4 pt-4 border-t border-line flex items-center justify-between gap-4">
						<p className="text-[13px] font-medium text-ink mb-1">{ __( 'Embed' ) }</p>
						<code className="text-xs bg-gray-100 rounded px-2 py-1 cursor-pointer hover:text-brand-500" onClick={ copyShortcode } title={ __( 'Copy shortcode' ) }>
							{ copied ? <span className="inline-flex items-center gap-1"><Icon name="checkmark" className="w-3.5 h-3.5" /> { __( 'Copied' ) }</span> : playlist.shortcode }
						</code>
					</div>
					{ playlist.movable && <MoveToCloud id={ playlist.id } dirty={ dirty } onMoved={ onBack } /> }
				</Card>

				<Card className="p-6">
					<h3 className="font-semibold text-ink !mb-5 !pb-4 border-b border-solid border-line">{ __( 'Media in this playlist' ) }</h3>
					<p className="text-sm text-gray-500 mb-3">{ _nSprintf( '%d selected · drag to reorder.', '%d selected · drag to reorder.', order.length ) }</p>
					<div className="space-y-2 mb-4">
						{ order.map( ( key, i ) => {
							const lesson = lessons[ key ];
							const meta = lesson
								? { tone: 'brand', label: 'text' === lesson.kind ? __( 'Text' ) : __( 'File' ) }
								: sourceMeta( byId[ key ]?.config?.source || {} );
							const open = lesson && openRef === key;
							return (
								<div key={ key } className={ `border rounded-md bg-white transition ${ overIndex === i && dragIndex !== i ? 'border-brand-400 ring-2 ring-brand-100' : 'border-line' } ${ dragIndex === i ? 'opacity-50' : '' }` }>
									<div
										draggable
										onDragStart={ () => setDragIndex( i ) }
										onDragOver={ ( e ) => { e.preventDefault(); if ( overIndex !== i ) setOverIndex( i ); } }
										onDrop={ () => { reorder( dragIndex, i ); setDragIndex( null ); setOverIndex( null ); } }
										onDragEnd={ () => { setDragIndex( null ); setOverIndex( null ); } }
										className="flex items-center gap-2 p-2"
									>
										<span className="cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-600 select-none px-0.5" title={ __( 'Drag to reorder' ) } aria-hidden="true">⠿</span>
										<span className="text-xs text-gray-400 w-4 text-center">{ i + 1 }</span>
										<span className="flex-1 text-sm truncate">{ titleOf( key ) }</span>
										<Badge tone={ meta.tone }>{ meta.label }</Badge>
										{ lesson && (
											<Button variant="ghost" size="sm" aria-expanded={ open } onClick={ () => setOpenRef( open ? null : key ) }>{ open ? __( 'Close' ) : __( 'Edit' ) }</Button>
										) }
										<div className="flex">
											<button className="text-gray-300 hover:text-ink px-1" title={ __( 'Move up' ) } onClick={ () => move( i, -1 ) }>↑</button>
											<button className="text-gray-300 hover:text-ink px-1" title={ __( 'Move down' ) } onClick={ () => move( i, 1 ) }>↓</button>
										</div>
										<Button variant="danger" size="sm" onClick={ () => remove( key ) }><BsTrash /></Button>
									</div>
									{ open && (
										<div className="border-t border-line p-3">
											<Field label={ __( 'Lesson title' ) }>
												<Input value={ lesson.title } onChange={ ( e ) => editLesson( key, { title: e.target.value } ) } />
											</Field>
											{ 'text' === lesson.kind ? (
												<Field label={ __( 'Lesson text' ) }>
													<textarea className="w-full border border-solid border-line rounded-md p-2 text-sm" rows="8" value={ lesson.body || '' } onChange={ ( e ) => editLesson( key, { body: e.target.value } ) } />
													<p className="text-xs text-gray-500 mt-1">{ __( 'Leave a blank line between paragraphs. Basic HTML such as links and bold works.' ) }</p>
												</Field>
											) : (
												<p className="text-sm text-gray-500">{ lesson.filename } · { fileSize( lesson.size || 0 ) }</p>
											) }
											<LessonRelease drip={ lesson.drip } onChange={ ( drip ) => editLesson( key, { drip } ) } />
										</div>
									) }
								</div>
							);
						} ) }
						{ order.length === 0 && <p className="text-sm text-gray-400">{ __( 'No media yet — add one below.' ) }</p> }
					</div>

					{ hasLessons && ! allCloud && (
						<p role="alert" className="text-sm text-amber-700 mb-3">{ __( 'This playlist has a video that is not on TruePlayer Cloud, so its text and file lessons are not being sent there.' ) }</p>
					) }
					{ hasLessons && ! lessonsOn && (
						<p role="alert" className="text-sm text-amber-700 mb-3">{ __( 'Course sync is off, so changes to the text and file lessons are not sent to TruePlayer Cloud.' ) }</p>
					) }
					{ lessonsOn && allCloud && (
						<div className="flex flex-wrap gap-2 mb-3">
							<Button variant="subtle" onClick={ addTextLesson }>{ __( '+ Add text lesson' ) }</Button>
							<Button variant="subtle" disabled={ !! uploading } onClick={ () => fileInput.current.click() }>
								{ uploading ? __sprintf( 'Uploading %s…', uploading ) : __( '+ Add file lesson' ) }
							</Button>
							<input ref={ fileInput } type="file" className="hidden" onChange={ ( e ) => { addFileLesson( e.target.files[ 0 ] ); e.target.value = ''; } } />
						</div>
					) }
					{ uploadError && <p role="alert" className="text-sm text-red-600 mb-3">{ uploadError }</p> }

					{ ! adding ? (
						<Button variant="subtle" onClick={ () => { setAdding( true ); setQuery( '' ); } }>{ __( '+ Add media' ) }</Button>
					) : (
						<div className="border border-line rounded-md p-2">
							<Input autoFocus placeholder={ __( 'Search media to add…' ) } value={ query } onChange={ ( e ) => setQuery( e.target.value ) } />
							<div className="space-y-1 max-h-56 overflow-y-auto mt-2">
								{ results.map( ( v ) => {
									const meta = sourceMeta( v.config?.source || {} );
									return (
										<button key={ v.id } className="flex items-center gap-2 w-full text-left rounded-md p-2 hover:bg-gray-50" onClick={ () => { add( v.id ); setQuery( '' ); } }>
											<span className="text-brand-600">＋</span>
											<span className="flex-1 text-sm truncate">{ v.title }</span>
											<Badge tone={ meta.tone }>{ meta.label }</Badge>
										</button>
									);
								} ) }
								{ results.length === 0 && (
									<p className="text-sm text-gray-400 px-2 py-3">{ available.length === 0 ? __( 'All media is already in this playlist.' ) : __( 'No media matches your search.' ) }</p>
								) }
							</div>
							<div className="flex justify-end mt-2 pt-2 border-t border-line">
								<Button variant="ghost" size="sm" onClick={ () => { setAdding( false ); setQuery( '' ); } }>{ __( 'Done' ) }</Button>
							</div>
						</div>
					) }
				</Card>
			</div>

			<Card className="p-6">
				<h3 className="font-semibold text-ink !mb-5 !pb-4 border-b border-solid border-line">{ __( 'Sections' ) }</h3>
				<p className="text-sm text-gray-500 mb-4">
					{ __( "Group this playlist's videos and lessons into sections. Used by the drip addon's \u201cby section\u201d release mode \u2014 each section opens this many days after the one before it." ) }
				</p>
				<Field label={ __( 'Days between sections' ) } className="mb-5 max-w-[220px]">
					<Input type="number" min="0" value={ config.dripIntervalDays ?? 7 } onChange={ ( e ) => set( { dripIntervalDays: parseInt( e.target.value, 10 ) || 0 } ) } />
				</Field>

				<div className="space-y-3 mb-4">
					{ sections.map( ( s, i ) => (
						<div key={ s.id } className="border border-line rounded-md p-3">
							<div className="flex items-center gap-2 mb-2">
								<Input className="flex-1" value={ s.title } onChange={ ( e ) => renameSection( i, e.target.value ) } placeholder={ __sprintf( 'Section %d', i + 1 ) } />
								<Button variant="danger" size="sm" onClick={ () => removeSection( i ) }><BsTrash /></Button>
							</div>
							<div className="space-y-1 mb-2">
								{ inSection( s ).map( ( key ) => (
									<div key={ key } className="flex items-center gap-2 text-sm bg-gray-50 rounded px-2 py-1">
										<span className="flex-1 truncate">{ titleOf( key ) }</span>
										<button className="text-gray-400 hover:text-danger" title={ __( 'Remove from section' ) } onClick={ () => removeFromSection( i, key ) }>×</button>
									</div>
								) ) }
								{ 0 === inSection( s ).length && <p className="text-xs text-gray-400">{ __( 'Nothing in this section yet.' ) }</p> }
							</div>
							{ unsectioned.length > 0 && (
								<Select value="" onChange={ ( e ) => e.target.value && addToSection( i, unsectioned.find( ( key ) => String( key ) === String( e.target.value ) ) ) }>
									<option value="">{ __( '+ Add to this section\u2026' ) }</option>
									{ unsectioned.map( ( key ) => <option key={ key } value={ key }>{ titleOf( key ) }</option> ) }
								</Select>
							) }
						</div>
					) ) }
				</div>
				<Button variant="subtle" onClick={ addSection }>{ __( '+ Add section' ) }</Button>

				{ order.length > 0 && (
					<div className="mt-4 pt-4 border-t border-line">
						<p className="text-xs text-gray-500 mb-2">
							{ unsectioned.length === order.length
								? __( 'No sections yet \u2014 everything unlocks together on enrollment.' )
								: __sprintf( '%d not in any section \u2014 they unlock on enrollment, same as section 1.', unsectioned.length ) }
						</p>
					</div>
				) }
			</Card>

			<Card className="p-6">
				<h3 className="font-semibold text-ink !mb-5 !pb-4 border-b border-solid border-line">{ __( 'Assignments in this course' ) }</h3>
				<p className="text-sm text-gray-500 mb-4">{ __( "Attach an assignment created on the Assignments screen. Changes here save immediately \u2014 not with this screen's Save button." ) }</p>

				{ null === assignments && <p className="text-sm text-gray-400">{ __( 'Loading\u2026' ) }</p> }

				<div className="space-y-2 mb-4">
					{ attached.map( ( a, i ) => (
						<div key={ a.id } className="flex items-center gap-2 border border-line rounded-md p-2 bg-white">
							<span className="text-xs text-gray-400 w-4 text-center">{ i + 1 }</span>
							<span className="flex-1 text-sm truncate">{ a.title }</span>
							<Badge tone="brand">{ __( 'Assignment' ) }</Badge>
							<div className="flex">
								<button className="text-gray-300 hover:text-ink px-1" title={ __( 'Move up' ) } onClick={ () => moveAssignment( i, -1 ) }>↑</button>
								<button className="text-gray-300 hover:text-ink px-1" title={ __( 'Move down' ) } onClick={ () => moveAssignment( i, 1 ) }>↓</button>
							</div>
							<Button variant="danger" size="sm" onClick={ () => detachAssignment( a.id ) }><BsTrash /></Button>
						</div>
					) ) }
					{ assignments && 0 === attached.length && <p className="text-sm text-gray-400">{ __( 'No assignments attached yet.' ) }</p> }
				</div>

				{ attachable.length > 0 && (
					<Select value="" onChange={ ( e ) => e.target.value && attachAssignment( parseInt( e.target.value, 10 ) ) }>
						<option value="">{ __( '+ Attach an assignment\u2026' ) }</option>
						{ attachable.map( ( a ) => (
							<option key={ a.id } value={ a.id }>
								{ a.title }{ ( a.config?.playlistId || 0 ) > 0 ? __( ' (attached elsewhere)' ) : '' }
							</option>
						) ) }
					</Select>
				) }
			</Card>
		</div>
	);
}

// The playlist list + create now live inside the combined Videos screen
// (Library). This module exports only PlaylistEditor.
