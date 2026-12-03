import { useState, useEffect, useRef, createPortal } from '@wordpress/element';
import { api } from '../api';
import { Icon } from '../components/icons';
import { Card, Button, Input, Select, Toggle, Badge, Field, sourceMeta } from '../components/UI';
import { BsTrash } from 'react-icons/bs';
import { __, _n, sprintf } from '@Utils/translation';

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

// The playlist editor, reused by the combined Videos screen (Library).
export function PlaylistEditor( { playlist, videos, onBack, onSaved, onEditState } ) {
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

	const add = ( id ) => set( { videos: [ ...selected, id ] } );
	const remove = ( id ) => set( { videos: selected.filter( ( x ) => x !== id ) } );
	const move = ( i, dir ) => {
		const next = [ ...selected ];
		const j = i + dir;
		if ( j < 0 || j >= next.length ) {
			return;
		}
		[ next[ i ], next[ j ] ] = [ next[ j ], next[ i ] ];
		set( { videos: next } );
	};
	const reorder = ( from, to ) => {
		if ( from === null || to === null || from === to ) {
			return;
		}
		const next = [ ...selected ];
		const [ moved ] = next.splice( from, 1 );
		next.splice( to, 0, moved );
		set( { videos: next } );
	};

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

	return (
		<div>
			{ /* Save lives in the topbar (portaled) — same pattern as the video editor. */ }
			{ toolbarSlot && createPortal(
				<>
					{ saved && <span className="inline-flex items-center gap-1 text-sm text-green-600"><Icon name="checkmark" className="w-4 h-4" /> { __( 'Saved' ) }</span> }
					<Button onClick={ save } disabled={ saving || ! dirty }>{ saving ? __( 'Saving…' ) : __( 'Save' ) }</Button>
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
				</Card>

				<Card className="p-6">
					<h3 className="font-semibold text-ink !mb-5 !pb-4 border-b border-solid border-line">{ __( 'Media in this playlist' ) }</h3>
					<p className="text-sm text-gray-500 mb-3">{ sprintf( _n( '%d selected · drag to reorder.', '%d selected · drag to reorder.', selected.length ), selected.length ) }</p>
					<div className="space-y-2 mb-4">
						{ selected.map( ( id, i ) => {
							const meta = sourceMeta( byId[ id ]?.config?.source || {} );
							return (
								<div
									key={ id }
									draggable
									onDragStart={ () => setDragIndex( i ) }
									onDragOver={ ( e ) => { e.preventDefault(); if ( overIndex !== i ) { setOverIndex( i ); } } }
									onDrop={ () => { reorder( dragIndex, i ); setDragIndex( null ); setOverIndex( null ); } }
									onDragEnd={ () => { setDragIndex( null ); setOverIndex( null ); } }
									className={ `flex items-center gap-2 border rounded-md p-2 bg-white transition ${ overIndex === i && dragIndex !== i ? 'border-brand-400 ring-2 ring-brand-100' : 'border-line' } ${ dragIndex === i ? 'opacity-50' : '' }` }
								>
									<span className="cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-600 select-none px-0.5" title={ __( 'Drag to reorder' ) } aria-hidden="true">⠿</span>
									<span className="text-xs text-gray-400 w-4 text-center">{ i + 1 }</span>
									<span className="flex-1 text-sm truncate">{ byId[ id ]?.title || sprintf( __( '#%d' ), id ) }</span>
									<Badge tone={ meta.tone }>{ meta.label }</Badge>
									<div className="flex">
										<button className="text-gray-300 hover:text-ink px-1" title={ __( 'Move up' ) } onClick={ () => move( i, -1 ) }>↑</button>
										<button className="text-gray-300 hover:text-ink px-1" title={ __( 'Move down' ) } onClick={ () => move( i, 1 ) }>↓</button>
									</div>
									<Button variant="danger" size="sm" onClick={ () => remove( id ) }><BsTrash /></Button>
								</div>
							);
						} ) }
						{ selected.length === 0 && <p className="text-sm text-gray-400">{ __( 'No media yet — add one below.' ) }</p> }
					</div>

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
		</div>
	);
}

// The playlist list + create now live inside the combined Videos screen
// (Library). This module exports only PlaylistEditor.
