import { useEffect, useState } from '@wordpress/element';
import { __ } from '@Utils/translation';
import { Card, Button, Badge, Field, Input, Select, Toggle, Toast } from '../../components/UI';
import { api } from '../../api';

/**
 * Settings → TruePlayer Cloud. Connects this site to a TruePlayer Cloud account.
 *
 * Lives in TruePlayer's own Settings screen but is saved on its own: the values
 * are owned by the Pro cloud addon (`tpc/v1/settings`), not by the shared
 * TruePlayer settings blob the topbar Save writes. The API key is write-only —
 * the server never sends it back, and a blank field keeps the one already saved.
 *
 * Only rendered when the Pro Cloud addon is active (feature flag `cloud`).
 */
export default function CloudPanel() {
	const [ cfg, setCfg ] = useState( null );
	const [ form, setForm ] = useState( { api_url: '', api_key: '', default_access: 'logged_in', bind_ip: false, sync_courses: false } );
	const [ busy, setBusy ] = useState( '' ); // '' | 'save' | 'verify'
	const [ toast, setToast ] = useState( null );

	const load = ( data ) => {
		setCfg( data );
		setForm( ( f ) => ( { ...f, api_url: data.api_url || '', api_key: '', default_access: data.default_access || 'logged_in', bind_ip: !! data.bind_ip, sync_courses: !! data.sync_courses } ) );
	};

	useEffect( () => {
		api.cloudSettings().then( load ).catch( ( e ) => setToast( { tone: 'danger', message: e.message } ) );
	}, [] );

	const set = ( patch ) => setForm( ( f ) => ( { ...f, ...patch } ) );

	const save = async () => {
		setBusy( 'save' );
		try {
			const data = await api.cloudSaveSettings( form );
			load( data );
			setToast( { tone: data.connection?.ok ? 'success' : 'danger', message: data.connection?.message || __( 'Saved.' ) } );
		} catch ( e ) {
			setToast( { tone: 'danger', message: e.message } );
		} finally {
			setBusy( '' );
		}
	};

	const verify = async () => {
		setBusy( 'verify' );
		try {
			const r = await api.cloudVerify();
			setToast( { tone: 'success', message: r.message } );
			load( await api.cloudSettings() );
		} catch ( e ) {
			setToast( { tone: 'danger', message: e.message } );
			try {
				load( await api.cloudSettings() );
			} catch ( _e ) {}
		} finally {
			setBusy( '' );
		}
	};

	if ( ! cfg ) {
		return <p className="text-gray-400">{ __( 'Loading…' ) }</p>;
	}

	const conn = cfg.connection || {};
	return (
		<div className="space-y-6">
			<Card className="p-6">
				<div className="flex items-start justify-between gap-4 mb-1">
					<div>
						<h3 className="font-semibold text-gray-900 !mb-1">{ __( 'TruePlayer Cloud' ) }</h3>
						<p className="text-sm text-muted">{ __( 'Host videos on TruePlayer Cloud and play them here, gated by TruePlayer’s own access rules.' ) }</p>
					</div>
					{ cfg.connected
						? <Badge tone="green">{ conn.account ? `${ __( 'Connected' ) } · ${ conn.account }` : __( 'Key saved' ) }</Badge>
						: <Badge tone="gray">{ __( 'Not connected' ) }</Badge> }
				</div>

				<div className="mt-4 pt-5 border-t border-solid border-line">
					<Field label={ __( 'API URL' ) } hint={ cfg.url_locked ? __( 'Set in wp-config.php (TPC_CONNECTOR_API_URL).' ) : '' }>
						<Input type="url" value={ form.api_url } onChange={ ( e ) => set( { api_url: e.target.value } ) } placeholder="https://api.example.com" disabled={ cfg.url_locked } />
					</Field>
					<Field
						label={ __( 'API key' ) }
						hint={ cfg.key_locked
							? __( 'Set in wp-config.php (TPC_CONNECTOR_API_KEY).' )
							: __( 'Create a key in the TruePlayer Cloud dashboard with the Upload, Playback tokens and Read permissions. It stays on this server and is never sent to visitors.' ) }
					>
						<Input
							type="password"
							autoComplete="new-password"
							value={ form.api_key }
							onChange={ ( e ) => set( { api_key: e.target.value } ) }
							placeholder={ cfg.key_set ? __( '(saved — leave blank to keep)' ) : 'tpc_live_…' }
							disabled={ cfg.key_locked }
						/>
					</Field>
					<Field label={ __( 'Who can watch' ) } hint={ __( 'Default for new embeds. An embed can override it with access="public|logged_in|restricted".' ) }>
						<Select value={ form.default_access } onChange={ ( e ) => set( { default_access: e.target.value } ) }>
							<option value="logged_in">{ __( 'Logged-in users' ) }</option>
							<option value="restricted">{ __( 'Only people allowed by enrollment / purchase rules' ) }</option>
							<option value="public">{ __( 'Everyone' ) }</option>
						</Select>
					</Field>
					<Toggle
						checked={ form.bind_ip }
						onChange={ ( v ) => set( { bind_ip: !! v } ) }
						label={ __( 'Bind playback tokens to the viewer’s IP (stops a copied token working elsewhere, but breaks playback when a viewer’s IP changes mid-video)' ) }
					/>
					<div className="flex gap-2 mt-6">
						<Button onClick={ save } disabled={ busy !== '' }>{ busy === 'save' ? __( 'Saving…' ) : __( 'Save connection' ) }</Button>
						<Button variant="secondary" onClick={ verify } disabled={ busy !== '' || ! cfg.connected }>{ busy === 'verify' ? __( 'Checking…' ) : __( 'Verify connection' ) }</Button>
					</div>
				</div>
			</Card>

			{ cfg.connected && conn.account && (
				<Card className="p-6">
					<h3 className="font-semibold text-gray-900 !mb-3">{ __( 'Connection' ) }</h3>
					<dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
						<dt className="text-muted">{ __( 'Account' ) }</dt><dd>{ conn.account }</dd>
						<dt className="text-muted">{ __( 'Plan' ) }</dt><dd>{ conn.plan || '—' }</dd>
						<dt className="text-muted">{ __( 'Edge server' ) }</dt><dd>{ conn.edge_url || '—' }</dd>
						<dt className="text-muted">{ __( 'Key permissions' ) }</dt><dd>{ ( conn.scopes || [] ).join( ', ' ) || '—' }</dd>
					</dl>
				</Card>
			) }

			{ cfg.connected && (
				<CourseSync
					enabled={ !! cfg.sync_courses }
					checked={ form.sync_courses }
					onToggle={ ( v ) => set( { sync_courses: !! v } ) }
					onSave={ save }
					saving={ busy === 'save' }
					switched={ !! cfg.runtime }
					onSwitched={ () => api.cloudSettings().then( load ).catch( () => {} ) }
				/>
			) }

			{ toast && <Toast tone={ toast.tone } message={ toast.message } onDismiss={ () => setToast( null ) } /> }
		</div>
	);
}

/**
 * Copies quiz and drip settings, and playlists made only of Cloud videos, to TruePlayer Cloud.
 * `checked` is the switch as shown; `enabled` is what the server has saved.
 */
function CourseSync( { enabled, checked, onToggle, onSave, saving, switched, onSwitched } ) {
	const [ status, setStatus ] = useState( null );
	const [ running, setRunning ] = useState( false );
	const [ result, setResult ] = useState( null );
	const [ error, setError ] = useState( '' );

	const refresh = () => api.cloudSyncStatus().then( setStatus ).catch( () => {} );
	useEffect( () => {
		refresh();
	}, [ enabled ] );

	const run = async () => {
		setRunning( true );
		setError( '' );
		setResult( null );
		const total = { videos: 0, playlists: 0, removed: 0, skipped: [], failed: [] };
		try {
			let offset = 0;
			while ( offset !== null ) {
				const r = await api.cloudSyncBatch( offset );
				total.videos += r.videos;
				total.playlists += r.playlists;
				total.removed += r.removed;
				total.skipped.push( ...r.skipped );
				total.failed.push( ...r.failed );
				offset = r.next;
			}
			setResult( total );
		} catch ( e ) {
			setError( e.message );
		} finally {
			setRunning( false );
			refresh();
		}
	};

	const why = {
		mixed: __( 'has videos that are not on TruePlayer Cloud' ),
		duplicate: __( 'plays the same Cloud video twice' ),
	};
	// After a run its own list says what failed; otherwise show what background sends left behind.
	const failed = result ? result.failed : status?.errors || [];

	return (
		<Card className="p-6">
			<h3 className="font-semibold text-gray-900 !mb-1">{ __( 'Course sync' ) }</h3>
			<p className="text-sm text-muted">{ __( 'Copies quiz settings (including the correct answers), drip rules and Cloud-only playlists to your TruePlayer Cloud account. Quizzes and drip keep running on this site unless you switch them to Cloud below. Files learners submit for assignments in those playlists are stored in TruePlayer Cloud. While this is on, viewing progress and quiz answers on Cloud videos are also sent, without saying who watched or answered, so the two can be compared.' ) }</p>
			<div className="mt-4">
				<Toggle checked={ checked } onChange={ onToggle } label={ __( 'Copy course settings to TruePlayer Cloud' ) } />
			</div>
			<div className="flex gap-2 mt-4">
				<Button onClick={ onSave } disabled={ saving || running || checked === enabled }>{ saving ? __( 'Saving…' ) : __( 'Save' ) }</Button>
				<Button variant="secondary" onClick={ run } disabled={ ! enabled || running }>{ running ? __( 'Syncing…' ) : __( 'Sync now' ) }</Button>
			</div>
			{ status?.lastFull > 0 && (
				<p className="text-sm text-muted mt-3">{ __( 'Last full sync:' ) } { new Date( status.lastFull * 1000 ).toLocaleString() }</p>
			) }
			{ result && (
				<p className="text-sm mt-3">{ `${ __( 'Videos sent:' ) } ${ result.videos } · ${ __( 'Playlists sent:' ) } ${ result.playlists } · ${ __( 'Removed:' ) } ${ result.removed }` }</p>
			) }
			{ result?.skipped.length > 0 && (
				<ul className="text-sm text-muted mt-2">
					{ result.skipped.map( ( s, i ) => <li key={ i }>{ `“${ s.title }” ${ __( 'stays on this site only: it' ) } ${ why[ s.reason ] || s.reason }.` }</li> ) }
				</ul>
			) }
			{ failed.length > 0 && (
				<ul className="text-sm text-red-600 mt-2">
					{ failed.slice( 0, 10 ).map( ( f, i ) => <li key={ i }>{ `“${ f.title }”: ${ f.message }` }</li> ) }
				</ul>
			) }
			{ error && <p className="text-sm text-red-600 mt-3">{ error }</p> }
			{ status?.progress && ! switched && <ProgressCheck report={ status.progress } /> }
			{ enabled && ! switched && <LearnerHistory /> }
			{ enabled && <CloudDecides switched={ switched } onChange={ onSwitched } /> }
			{ enabled && <AssignmentMove /> }
		</Card>
	);
}

// Moves submissions made on this site to Cloud. Shown only when there are some to deal with.
function AssignmentMove() {
	const [ found, setFound ] = useState( null );
	const [ running, setRunning ] = useState( false );
	const [ moved, setMoved ] = useState( 0 );
	const [ error, setError ] = useState( '' );

	const refresh = () => api.cloudMovableAssignments().then( setFound ).catch( () => {} );
	useEffect( () => {
		refresh();
	}, [] );

	const waiting = found?.waiting || [];
	const kept = found?.kept || [];
	if ( ! waiting.length && ! kept.length && ! moved && ! error ) {
		return null;
	}
	const total = waiting.reduce( ( n, a ) => n + a.count, 0 );

	const run = async () => {
		// eslint-disable-next-line no-alert
		if ( ! window.confirm( __( 'Move these submissions and their files to TruePlayer Cloud? New submissions and grades for these assignments will be kept there. This cannot be undone from here.' ) ) ) {
			return;
		}
		setRunning( true );
		setError( '' );
		setMoved( 0 );
		try {
			let r;
			do {
				r = await api.cloudMoveAssignments();
				const { sent } = r;
				setMoved( ( n ) => n + sent );
			} while ( r.left > 0 && r.sent > 0 );
		} catch ( e ) {
			setError( e.message );
		} finally {
			setRunning( false );
			refresh();
		}
	};

	return (
		<div className="mt-5 pt-4 border-t border-gray-100">
			<h4 className="text-sm font-semibold text-gray-900 !mb-1">{ __( 'Assignment submissions' ) }</h4>
			<p className="text-sm text-muted">{ __( 'Submissions made on this site for assignments in Cloud courses can be moved to TruePlayer Cloud, with their files, notes and grades. The copies on this server are kept.' ) }</p>
			{ waiting.length > 0 && (
				<>
					<ul className="text-sm text-muted mt-2">
						{ waiting.map( ( a ) => <li key={ a.id }>{ `“${ a.title }”: ${ a.count }` }</li> ) }
					</ul>
					<div className="mt-3">
						<Button variant="secondary" onClick={ run } disabled={ running }>{ running ? __( 'Moving…' ) : `${ __( 'Move submissions to Cloud' ) } (${ total })` }</Button>
					</div>
				</>
			) }
			{ moved > 0 && <p className="text-sm mt-3" role="status">{ `${ __( 'Submissions moved:' ) } ${ moved }` }</p> }
			{ kept.length > 0 && (
				<ul className="text-sm text-muted mt-2">
					{ kept.map( ( k, i ) => <li key={ i }>{ `“${ k.title }” ${ __( 'stays on this site:' ) } ${ k.reason }.` }</li> ) }
				</ul>
			) }
			{ error && <p className="text-sm text-red-600 mt-3" role="alert">{ error }</p> }
		</div>
	);
}

// Moves the deciding to Cloud, and back. Switching on copies the settings and history first.
function CloudDecides( { switched, onChange } ) {
	const [ step, setStep ] = useState( '' );
	const [ error, setError ] = useState( '' );

	const switchOn = async () => {
		setError( '' );
		try {
			setStep( __( 'Copying course settings…' ) );
			const failed = [];
			let offset = 0;
			while ( offset !== null ) {
				const r = await api.cloudSyncBatch( offset );
				failed.push( ...r.failed );
				offset = r.next;
			}
			if ( failed.length ) {
				throw new Error( `“${ failed[ 0 ].title }”: ${ failed[ 0 ].message }` );
			}
			setStep( __( 'Copying learner history…' ) );
			let r = { next: null };
			do {
				r = await api.cloudImportBatch( r.next, true );
			} while ( r.next );
			if ( ! r.switched ) {
				throw new Error( __( 'The copy did not match this site, so nothing was switched. Someone may have been watching: try again.' ) );
			}
			await onChange();
		} catch ( e ) {
			setError( e.message );
		} finally {
			setStep( '' );
		}
	};

	const switchOff = async () => {
		setError( '' );
		setStep( __( 'Switching back…' ) );
		try {
			await api.cloudSwitchOff();
			await onChange();
		} catch ( e ) {
			setError( e.message );
		} finally {
			setStep( '' );
		}
	};

	return (
		<div className="mt-5 pt-4 border-t border-gray-100">
			<h4 className="text-sm font-semibold text-gray-900 !mb-1">{ __( 'Quizzes and progress' ) }</h4>
			<p className="text-sm text-muted">{ switched
				? __( 'TruePlayer Cloud decides what counts as watched and marks the quizzes on Cloud videos. This site keeps a copy of every result, so you can switch back at any time. If Cloud cannot be reached, quizzes ask the viewer to try again.' )
				: __( 'This site decides what counts as watched and marks quizzes. You can hand that to TruePlayer Cloud for Cloud videos. Your settings and learner history are copied first, with each learner’s user number on this site, or an anonymous id for guests. Names and email addresses are not sent.' ) }</p>
			<div className="mt-3 flex items-center gap-3">
				<Button variant="secondary" onClick={ switched ? switchOff : switchOn } disabled={ step !== '' }>
					{ switched ? __( 'Switch back to this site' ) : __( 'Switch to Cloud' ) }
				</Button>
				{ switched && <Badge tone="green">{ __( 'Cloud is deciding' ) }</Badge> }
			</div>
			{ step && <p className="text-sm text-muted mt-3" role="status">{ step }</p> }
			{ error && <p className="text-sm text-red-600 mt-3" role="alert">{ error }</p> }
		</div>
	);
}

// Copies who watched what, and quiz attempts, ahead of Cloud taking over those decisions.
function LearnerHistory() {
	const [ running, setRunning ] = useState( false );
	const [ result, setResult ] = useState( null );
	const [ error, setError ] = useState( '' );

	const run = async () => {
		setRunning( true );
		setError( '' );
		setResult( null );
		try {
			let r = { next: null };
			do {
				r = await api.cloudImportBatch( r.next );
			} while ( r.next );
			setResult( r );
		} catch ( e ) {
			setError( e.message );
		} finally {
			setRunning( false );
		}
	};

	const rows = [
		[ 'progress', __( 'Viewing records' ) ],
		[ 'completed', __( 'Completed' ) ],
		[ 'locked', __( 'Locked' ) ],
		[ 'watched_seconds', __( 'Seconds watched' ) ],
		[ 'attempts', __( 'Quiz attempts' ) ],
		[ 'passed', __( 'Passed attempts' ) ],
	];
	const matches = result && rows.every( ( [ key ] ) => result.site[ key ] === result.cloud[ key ] );

	return (
		<div className="mt-5 pt-4 border-t border-gray-100">
			<h4 className="text-sm font-semibold text-gray-900 !mb-1">{ __( 'Learner history' ) }</h4>
			<p className="text-sm text-muted">{ __( 'Copies viewing progress and quiz answers on Cloud videos to your TruePlayer Cloud account, with each learner’s user number on this site, or an anonymous id for guests. Names and email addresses are not sent. Nothing changes for viewers: this site still decides. Run it again to bring the copy up to date.' ) }</p>
			<div className="mt-3">
				<Button variant="secondary" onClick={ run } disabled={ running }>{ running ? __( 'Copying…' ) : __( 'Copy learner history' ) }</Button>
			</div>
			{ result && (
				<>
					<p className={ `text-sm mt-3 ${ matches ? '' : 'text-red-600' }` } role="status">
						{ matches ? __( 'Copied. Cloud’s totals match this site.' ) : __( 'The totals differ. Someone may have been watching while it ran: run it again.' ) }
					</p>
					<ul className="text-sm text-muted mt-1">
						{ rows.map( ( [ key, label ] ) => (
							<li key={ key }>{ `${ label }: ${ result.site[ key ] }` }{ result.site[ key ] !== result.cloud[ key ] && ` (${ __( 'in Cloud:' ) } ${ result.cloud[ key ] })` }</li>
						) ) }
					</ul>
				</>
			) }
			{ error && <p className="text-sm text-red-600 mt-3" role="alert">{ error }</p> }
		</div>
	);
}

// Whether Cloud, given the same viewing reports and quiz answers, decides what this site did.
function ProgressCheck( { report } ) {
	const { days, compared, differed, stale, differences } = report;
	const quiz = report.quiz || { compared: 0, differed: 0, stale: 0 };
	const outdated = stale + quiz.stale;
	return (
		<div className="mt-5 pt-4 border-t border-gray-100">
			<h4 className="text-sm font-semibold text-gray-900 !mb-1">{ __( 'Progress check' ) } { `(${ days } ${ __( 'days' ) })` }</h4>
			{ compared + quiz.compared + outdated === 0 ? (
				<p className="text-sm text-muted">{ __( 'Nothing compared yet. Watch a Cloud video, then reopen this screen.' ) }</p>
			) : (
				<p className="text-sm">{ `${ __( 'Reports compared:' ) } ${ compared } · ${ __( 'Different:' ) } ${ differed }` }</p>
			) }
			{ quiz.compared > 0 && (
				<p className="text-sm">{ `${ __( 'Quiz results compared:' ) } ${ quiz.compared } · ${ __( 'Different:' ) } ${ quiz.differed }` }</p>
			) }
			{ outdated > 0 && (
				<p className="text-sm text-muted">{ `${ __( 'Not compared because Cloud’s settings were out of date:' ) } ${ outdated }. ${ __( 'Run Sync now.' ) }` }</p>
			) }
			{ differences.length > 0 && (
				<ul className="text-sm text-red-600 mt-2">
					{ differences.slice( 0, 10 ).map( ( d, i ) => <li key={ i }>{ `“${ d.title }”: ${ d.fields.join( ', ' ) }` }</li> ) }
				</ul>
			) }
		</div>
	);
}
