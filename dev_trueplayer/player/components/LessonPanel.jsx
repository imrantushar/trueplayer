import { useEffect, useState } from '@wordpress/element';
import { __ } from '@Utils/translation';

/**
 * Calls a lesson endpoint. The addon that serves lessons gives each item its own
 * `endpoint`, so this does not go through the plugin's REST namespace.
 */
export async function lessonRequest( url, method = 'GET' ) {
	const res = await fetch( url, {
		method,
		credentials: 'same-origin',
		headers: { 'X-WP-Nonce': window.TruePlayerGlobal?.nonce || '' },
	} );
	const data = await res.json().catch( () => ( {} ) );
	if ( ! res.ok ) {
		const err = new Error( data.message || __( 'This lesson could not be opened.' ) );
		err.status = res.status;
		throw err;
	}
	return data;
}

const fileSize = ( bytes ) => ( bytes < 1048576 ? `${ Math.max( 1, Math.round( bytes / 1024 ) ) } KB` : `${ ( bytes / 1048576 ).toFixed( 1 ) } MB` );

/**
 * A text or file lesson, shown where the video player would be.
 * Mount it with a `key` per lesson: it keeps one lesson's state only.
 */
export default function LessonPanel( { endpoint, lessonRef, title, completed, onComplete } ) {
	const [ lesson, setLesson ] = useState( null );
	const [ error, setError ] = useState( '' );
	const [ busy, setBusy ] = useState( false );
	const url = `${ endpoint }/${ lessonRef }`;

	const load = () => lessonRequest( url ).then( ( data ) => {
		setLesson( data );
		if ( data.completed ) {
			onComplete( lessonRef );
		}
		return data;
	} );

	useEffect( () => {
		let timer;
		// A locked lesson reached by autoplay may be a moment ahead of the
		// video's last progress report, so look again shortly.
		const open = ( triesLeft ) => load().then( () => setError( '' ) ).catch( ( e ) => {
			setError( e.message );
			if ( 423 === e.status && triesLeft ) {
				timer = setTimeout( () => open( triesLeft - 1 ), 3000 );
			}
		} );
		open( 2 );
		return () => clearTimeout( timer );
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [] );

	// The download link lasts a few minutes, so ask for a fresh one on click.
	const download = async () => {
		setError( '' );
		try {
			const data = await load();
			window.location.assign( data.file.url );
		} catch ( e ) {
			setError( e.message );
		}
	};

	const markComplete = async () => {
		setBusy( true );
		setError( '' );
		try {
			await lessonRequest( `${ url }/complete`, 'POST' );
			onComplete( lessonRef );
		} catch ( e ) {
			setError( e.message );
		} finally {
			setBusy( false );
		}
	};

	return (
		<div className="tp-lesson">
			<h3 className="tp-lesson-title">{ title }</h3>
			{ ! lesson && ! error && <p>{ __( 'Loading…' ) }</p> }
			{ /* Sanitised by the server with wp_kses_post. */ }
			{ lesson?.body && <div className="tp-lesson-body" dangerouslySetInnerHTML={ { __html: lesson.body } } /> }
			{ lesson?.file && (
				<button type="button" className="tp-lesson-file" onClick={ download }>
					{ __( 'Download' ) } { lesson.file.name } ({ fileSize( lesson.file.size ) })
				</button>
			) }
			{ error && <p className="tp-lesson-error" role="alert">{ error }</p> }
			{ lesson && (
				completed ? (
					<p className="tp-lesson-done" role="status">✓ { __( 'Completed' ) }</p>
				) : (
					<button type="button" className="tp-lesson-complete" disabled={ busy } onClick={ markComplete }>
						{ busy ? __( 'Saving…' ) : __( 'Mark as complete' ) }
					</button>
				)
			) }
		</div>
	);
}
