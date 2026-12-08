import { rest } from '@Utils/rest';
import { __, __sprintf } from '@Utils/translation';

export const api = {
	listVideos: () => rest.get( 'videos' ),
	getVideo: ( id ) => rest.get( `videos/${ id }` ),
	createVideo: ( title, config = {} ) => rest.post( 'videos', { title, config } ),
	updateVideo: ( id, data ) => rest.put( `videos/${ id }`, data ),
	deleteVideo: ( id ) => rest.del( `videos/${ id }` ),

	/**
	 * Store a frame captured from a self-hosted video as that video's poster.
	 *
	 * The pixels come from the browser (see admin/utils/frameCapture.js) — the
	 * server can't decode video — and come back as a media-library attachment
	 * URL, so the poster behaves like any other image the author picked.
	 *
	 * `src` names the file the frame came from, so the poster can be named
	 * after it — the capture runs before the editor is saved, so the server's
	 * copy of the config still points at whatever file was there before.
	 *
	 * @param {number} id   Video id.
	 * @param {Blob}   blob The captured frame.
	 * @param {string} src  The video file the frame was captured from.
	 * @return {Promise<{id: number, url: string}>} The stored attachment.
	 */
	savePoster: ( id, blob, src ) => rest.upload( `videos/${ id }/poster?src=${ encodeURIComponent( src ) }`, blob ),

	/**
	 * Delete the frames captured for a video that no saved config uses — called
	 * when the author removes the video file, so a poster generated for a file
	 * that is now gone doesn't linger in the media library. The poster the saved
	 * config still points at is kept until the removal itself is saved.
	 *
	 * @param {number} id Video id.
	 */
	discardPosters: ( id ) => rest.del( `videos/${ id }/poster` ),
	getSettings: () => rest.get( 'settings' ),
	saveSettings: ( data ) => rest.post( 'settings', data ),
	listViewers: ( id ) => rest.get( `viewers?video=${ id }` ),
	resetViewer: ( id ) => rest.post( 'viewers/reset', { id } ),
	getAnalytics: ( id ) => rest.get( `analytics?video=${ id }` ),
	getViewerDetail: ( id ) => rest.get( `analytics/viewer?id=${ id }` ),
	testWebhook: ( url, secret ) => rest.post( 'webhooks/test', { url, secret } ),
	getIntegrations: () => rest.get( 'integrations' ),
	// No type filter here on purpose: the Presets screen shows both kinds as
	// tabs and needs the counts, so it fetches once and splits client-side.
	listPresets: () => rest.get( 'presets' ),
	getPreset: ( id ) => rest.get( `presets/${ id }` ),
	createPreset: ( title, config = {}, type = 'video' ) => rest.post( 'presets', { title, config, type } ),
	updatePreset: ( id, data ) => rest.put( `presets/${ id }`, data ),
	deletePreset: ( id ) => rest.del( `presets/${ id }` ),
	listPlaylists: () => rest.get( 'playlists' ),
	getPlaylist: ( id ) => rest.get( `playlists/${ id }` ),
	createPlaylist: ( title ) => rest.post( 'playlists', { title, config: { layout: 'sidebar', videos: [] } } ),
	updatePlaylist: ( id, data ) => rest.put( `playlists/${ id }`, data ),
	deletePlaylist: ( id ) => rest.del( `playlists/${ id }` ),

	// Attestation (pro)
	getAttestations: ( id ) => rest.get( `attestation?video=${ id }` ),
	// rest.url, not rest.base + '?': the REST root carries a query string of
	// its own on a site running plain permalinks.
	attestationExportUrl: ( id ) => rest.url( `attestation/export?video=${ id }&_wpnonce=${ nonce() }` ),
	certificateUrl: ( code ) => rest.url( `attestation/certificate?code=${ encodeURIComponent( code ) }` ),

	// Bunny.net Storage (pro) — the upload itself is chunked, see utils/bunnyUpload.js.
	bunnyStatus: () => rest.get( 'bunny/status' ),
	bunnyFiles: () => rest.get( 'bunny/files' ),

	// Gumlet (pro) — the upload itself goes straight from the browser to
	// Gumlet, see utils/gumletUpload.js; these are the surrounding calls.
	gumletStatus: () => rest.get( 'gumlet/status' ),
	/** Workspaces the saved key can see — Gumlet never shows these ids in its UI. */
	gumletCollections: () => rest.get( 'gumlet/collections' ),
	/** Resolve a pasted asset id or URL into a playable asset. */
	gumletAsset: ( id ) => rest.get( `gumlet/asset?id=${ encodeURIComponent( id ) }` ),

	// LMS course/lesson options (pro)
	getLmsOptions: () => rest.get( 'lms/options' ),

	// QuizPress quiz options, for the Gating tab's "use a QuizPress quiz" picker (pro)
	getQuizpressOptions: () => rest.get( 'quizpress/options' ),

	// H5P engine (Interactive content)
	h5pContentTypes: () => rest.get( 'h5p/content-types' ),
	h5pItems: () => rest.get( 'h5p/items' ),
	h5pInstallType: ( machineName ) => rest.post( 'h5p/content-types', { machineName } ),
	h5pSemantics: ( name ) => rest.get( `h5p/semantics/${ encodeURIComponent( name ) }` ),
	h5pSaveContent: ( data ) => rest.post( 'h5p/content', data ),
	h5pGetContent: ( video ) => rest.get( `h5p/content/${ video }` ),

	// Webhook delivery logs (pro)
	getWebhookLogs: ( limit = 100 ) => rest.get( `webhook-logs?limit=${ limit }` ),

	// Assignments (pro)
	listAssignments: () => rest.get( 'assignments' ),
	getAssignment: ( id ) => rest.get( `assignments/${ id }` ),
	createAssignment: ( title, config = {} ) => rest.post( 'assignments', { title, config } ),
	updateAssignment: ( id, data ) => rest.put( `assignments/${ id }`, data ),
	deleteAssignment: ( id ) => rest.del( `assignments/${ id }` ),
	getAssignmentSubmissions: ( id ) => rest.get( `assignments/${ id }/submissions` ),
	gradeSubmission: ( id, score, feedback ) => rest.post( `assignments/submissions/${ id }/grade`, { score, feedback } ),
	// rest.url, not rest.base + '?': same reasoning as attestationExportUrl —
	// a plain-permalinks REST root already carries its own query string.
	submissionFileUrl: ( id ) => rest.url( `assignments/submissions/${ id }/file?_wpnonce=${ nonce() }` ),

	// TruePlayer Cloud (pro) — a different REST namespace (tpc/v1, not
	// trueplayer/v1 — the cloud addon kept the standalone connector plugin's
	// own routes so an existing connection needs no re-setup), hence tpcFetch
	// rather than the `rest` helper above.
	cloudStatus: () => tpcFetch( 'status' ),
	cloudSettings: () => tpcFetch( 'settings' ),
	cloudSaveSettings: ( body ) => tpcFetch( 'settings', { method: 'POST', body } ),
	cloudVerify: () => tpcFetch( 'verify', { method: 'POST', body: {} } ),
	cloudSyncStatus: () => tpcFetch( 'sync' ),
	cloudSyncBatch: ( offset ) => tpcFetch( 'sync', { method: 'POST', body: { offset } } ),
	moveCourseToCloud: ( id ) => tpcFetch( `courses/move/${ id }`, { method: 'POST' } ),
	cloudImportBatch: ( cursor, switching = false ) => tpcFetch( 'import', { method: 'POST', body: { cursor, switch: switching } } ),
	cloudSwitchOff: () => tpcFetch( 'runtime/off', { method: 'POST', body: {} } ),
	cloudMovableAssignments: () => tpcFetch( 'assignments/move' ),
	cloudMoveAssignments: () => tpcFetch( 'assignments/move', { method: 'POST', body: {} } ),
	cloudVideos: ( params = {} ) => tpcFetch( 'cloud/videos?' + new URLSearchParams( params ).toString() ),

	/**
	 * Switch an addon on or off.
	 *
	 * Addons predate the REST controllers and live on admin-ajax with their own
	 * `trueplayer_nonce` (see includes/addons.php), so this one call doesn't go
	 * through `rest`. Activation runs the addon's own setup — for interactive
	 * content that means creating its tables — so the caller should reload
	 * rather than assume the UI can just re-render.
	 *
	 * @param {string}  slug   Addon slug, e.g. 'interactive'.
	 * @param {boolean} status Desired state.
	 */
	setAddonStatus: async ( slug, status ) => {
		const g = window.TruePlayerGlobal || {};
		const body = new URLSearchParams( {
			action: 'trueplayer/addons/save_addon_status',
			security: g.trueplayer_nonce || '',
			addon_slug: slug,
			status: status ? '1' : '0',
		} );
		const res = await fetch( g.ajax_url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
			credentials: 'same-origin',
			body,
		} );
		const json = await res.json().catch( () => null );
		if ( ! json || ! json.success ) {
			throw new Error( ( json && json.data && json.data.message ) || __( 'Could not change the addon status.' ) );
		}
		return json.data;
	},
};

function nonce() {
	return ( window.TruePlayerGlobal || {} ).nonce || '';
}

/** A call to the `tpc/v1` namespace (the TruePlayer Cloud addon's own routes), outside `rest`'s `trueplayer/v1` lock-in. GET unless `options.method` says otherwise. */
async function tpcFetch( path, options = {} ) {
	const g = window.TruePlayerGlobal || {};
	const res = await fetch( `${ g.rest_url || '/wp-json/' }tpc/v1/${ path }`, {
		method: options.method || 'GET',
		credentials: 'same-origin',
		headers: { 'X-WP-Nonce': nonce(), ...( options.body ? { 'Content-Type': 'application/json' } : {} ) },
		...( options.body ? { body: JSON.stringify( options.body ) } : {} ),
	} );
	const data = await res.json().catch( () => ( {} ) );
	if ( ! res.ok ) {
		throw new Error( data.message || __sprintf( 'Request failed (%d)', res.status ) );
	}
	return data;
}

export const EVENT_TYPES = [
	'view.started',
	'progress.milestone',
	'view.completed',
	'checkpoint.passed',
	'checkpoint.failed',
	'quiz.passed',
	'quiz.failed',
	'video.locked',
	'video.unlocked',
];
