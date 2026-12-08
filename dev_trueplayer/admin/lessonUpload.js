/**
 * Uploads a course lesson's file to TruePlayer Cloud: the site asks Cloud for a
 * one-off address, then the browser sends the file straight to storage. It never
 * enters the media library, where anyone with the link could fetch it.
 */
import { __ } from '@Utils/translation';

export const MAX_LESSON_FILE = 100 * 1024 * 1024;

export async function uploadLessonFile( file ) {
	const g = window.TruePlayerGlobal || {};
	const type = file.type || 'application/octet-stream';
	const res = await fetch( ( g.rest_url || '/wp-json/' ) + 'tpc/v1/cloud/v1/files', {
		method: 'POST',
		headers: { 'Content-Type': 'application/json', 'X-WP-Nonce': g.nonce || '' },
		credentials: 'same-origin',
		body: JSON.stringify( { filename: file.name, content_type: type, size_bytes: file.size } ),
	} );
	const data = await res.json().catch( () => ( {} ) );
	if ( ! res.ok ) {
		throw new Error( data.detail || data.message || __( 'TruePlayer Cloud did not accept the file.' ) );
	}
	const put = await fetch( data.upload_url, { method: 'PUT', headers: { 'Content-Type': type }, body: file } );
	if ( ! put.ok ) {
		throw new Error( __( 'The file did not reach storage. Try again.' ) );
	}
	return data.file_id;
}
