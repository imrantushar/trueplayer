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
	const [ form, setForm ] = useState( { api_url: '', api_key: '', default_access: 'logged_in', bind_ip: false } );
	const [ busy, setBusy ] = useState( '' ); // '' | 'save' | 'verify'
	const [ toast, setToast ] = useState( null );

	const load = ( data ) => {
		setCfg( data );
		setForm( ( f ) => ( { ...f, api_url: data.api_url || '', api_key: '', default_access: data.default_access || 'logged_in', bind_ip: !! data.bind_ip } ) );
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

			{ toast && <Toast tone={ toast.tone } message={ toast.message } onDismiss={ () => setToast( null ) } /> }
		</div>
	);
}
