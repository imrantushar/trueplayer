<?php

namespace TruePlayer;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

class Assets {

	const FRONTEND_SCRIPT_HANDLE = 'trueplayer-frontend';
	const FRONTEND_STYLE_HANDLE  = 'trueplayer-frontend';
	const BACKEND_SCRIPT_HANDLE  = 'trueplayer-backend';
	const BACKEND_STYLE_HANDLE   = 'trueplayer-backend';

	const GLOBAL_OBJECT = 'TruePlayerGlobal';

	/**
	 * Where the compiled bundles live. An addon that ships its own build of the
	 * same entries (backend/frontend/block, same version) can point these at it
	 * through `trueplayer/assets/build`; anything else keeps this plugin's own.
	 */
	private static function build_location(): array {
		static $loc = null;
		if ( null === $loc ) {
			$default = [
				'dir' => TRUEPLAYER_ASSETS_DIR_PATH . 'build/',
				'uri' => TRUEPLAYER_ASSETS_URI . 'build/',
			];
			$loc     = (array) apply_filters( 'trueplayer/assets/build', $default );
			if ( empty( $loc['dir'] ) || empty( $loc['uri'] ) ) {
				$loc = $default;
			}
		}
		return $loc;
	}

	public static function build_dir(): string {
		return trailingslashit( self::build_location()['dir'] );
	}

	public static function build_uri(): string {
		return trailingslashit( self::build_location()['uri'] );
	}

	public static function init(): void {
		$self = new self();

		add_filter( 'pre_load_script_translations', [ self::class, 'load_script_translations' ], 10, 4 );
		add_action( 'admin_enqueue_scripts', [ $self, 'enqueue_app_assets' ] );
		add_action( 'wp_enqueue_scripts', [ $self, 'enqueue_frontend_assets' ] );
	}

	/**
	 * Frontend runtime — only enqueued when a page actually mounts a player.
	 * Shortcode::init flips the `trueplayer_has_player` flag during the_content
	 * render, but we also enqueue on-demand from the shortcode itself; here we
	 * register so dependents resolve and localize the global object.
	 */
	public function enqueue_frontend_assets(): void {
		$deps = $this->load_asset_deps( 'frontend' );

		wp_register_style(
			self::FRONTEND_STYLE_HANDLE,
			self::build_uri() . 'style-frontend.css',
			[],
			TRUEPLAYER_VERSION
		);

		wp_register_script(
			self::FRONTEND_SCRIPT_HANDLE,
			self::build_uri() . sprintf( 'frontend.%s.js', TRUEPLAYER_VERSION ),
			$deps['dependencies'],
			$deps['version'],
			true
		);

		wp_localize_script( self::FRONTEND_SCRIPT_HANDLE, self::GLOBAL_OBJECT, $this->get_frontend_scripts_data() );
		wp_set_script_translations( self::FRONTEND_SCRIPT_HANDLE, 'trueplayer', TRUEPLAYER_ROOT_DIR_PATH . 'languages/' );
	}

	public function enqueue_app_assets( string $hook ): void {
		if ( ! self::is_app_screen( $hook ) ) {
			return;
		}

		// Admin-notice suppression on our screens is CSS-only (see
		// notice_suppression_css()): notices stay in the DOM for screen readers
		// and dismiss workflows, and other plugins' queued callbacks still fire.
		// wp.org flags plugins that remove notice actions wholesale.

		$deps = $this->load_asset_deps( 'backend' );

		// GemCRM uses the native system font stack (no blocking webfont request);
		// the family is set on `.tp-admin` in admin/style.css.

		wp_enqueue_style(
			self::BACKEND_STYLE_HANDLE,
			self::build_uri() . 'style-backend.css',
			[ 'wp-components' ],
			file_exists( self::build_dir() . 'style-backend.css' ) ? filemtime( self::build_dir() . 'style-backend.css' ) : TRUEPLAYER_VERSION
		);
		wp_add_inline_style( self::BACKEND_STYLE_HANDLE, self::notice_suppression_css() );

		// The live preview renders the real frontend player, which needs the
		// frontend player CSS. It's a separate webpack entry, so load it here.
		wp_enqueue_style(
			'trueplayer-preview-player',
			self::build_uri() . 'style-frontend.css',
			[],
			file_exists( self::build_dir() . 'style-frontend.css' ) ? filemtime( self::build_dir() . 'style-frontend.css' ) : TRUEPLAYER_VERSION
		);

		if ( ! did_action( 'wp_enqueue_media' ) ) {
			wp_enqueue_media();
		}

		// The Gating tab's live preview renders a QuizPress-sourced quiz inline
		// (QuizpressQuiz.jsx), which needs QuizPress's own frontend script for
		// its `quizpress.question-answer-widget.content` / `quizpress.submit-
		// question-answer` hooks. `QuizPress\Assets::frontend_scripts()` only
		// runs on the front-end `wp_enqueue_scripts` hook, which never fires in
		// wp-admin — call it directly here (idempotent: register-only, safe to
		// call twice) rather than re-deriving its build paths ourselves.
		//
		// Script only, deliberately not QuizPress's stylesheet: both plugins
		// ship their own separate Tailwind build with generic, unprefixed
		// utility classes (`.flex`, `.grid`, `.p-6`, …) — loading QuizPress's
		// global CSS into this admin page let its reset/utilities collide with
		// and override this app's own layout (broke the 3-column editor
		// grid). The widget renders a little plainer without it; that's the
		// trade.
		if ( class_exists( '\\QuizPress\\Assets' ) ) {
			( new \QuizPress\Assets() )->frontend_scripts();
			wp_enqueue_script( 'quizpress-frontend-scripts' );
		}

		wp_enqueue_script(
			self::BACKEND_SCRIPT_HANDLE,
			self::build_uri() . sprintf( 'backend.%s.js', TRUEPLAYER_VERSION ),
			$deps['dependencies'],
			$deps['version'],
			true
		);

		wp_localize_script( self::BACKEND_SCRIPT_HANDLE, self::GLOBAL_OBJECT, $this->get_backend_scripts_data() );
		wp_set_script_translations( self::BACKEND_SCRIPT_HANDLE, 'trueplayer', TRUEPLAYER_ROOT_DIR_PATH . 'languages/' );
	}

	/**
	 * Whether the current admin hook belongs to one of this plugin's own
	 * screens. Tight-matched to the slugs `menu.php` registers, so a hook that
	 * only happens to contain the plugin slug (another plugin's page, or an
	 * edit screen for a post whose title has `trueplayer` in it) does not
	 * trigger an admin-wide bundle load.
	 */
	private static function is_app_screen( string $hook ): bool {
		$slug  = TRUEPLAYER_PLUGIN_SLUG;
		$pages = [
			'toplevel_page_' . $slug,
			$slug . '_page_' . $slug . '-videos',
			$slug . '_page_' . $slug . '-analytics',
			$slug . '_page_' . $slug . '-presets',
			$slug . '_page_' . $slug . '-settings',
		];
		foreach ( $pages as $p ) {
			if ( $hook === $p || 0 === strpos( $hook, $p ) ) {
				return true;
			}
		}
		return false;
	}

	/**
	 * CSS-only suppression of admin notices on TruePlayer app pages. Keeps the
	 * notices in the DOM (dismiss-state, screen readers, other plugins' flows
	 * keep working) but hides them inside the React layout.
	 */
	private static function notice_suppression_css(): string {
		return '
			#wpbody-content > .notice,
			#wpbody-content > .updated,
			#wpbody-content > .update-nag,
			#wpbody-content > .error,
			.trueplayer-app ~ .notice { display: none !important; }
		';
	}

	private function load_asset_deps( string $entry ): array {
		$file = self::build_dir() . sprintf( '%s.%s.asset.php', $entry, TRUEPLAYER_VERSION );
		if ( ! file_exists( $file ) ) {
			return [
				'dependencies' => [],
				'version'      => TRUEPLAYER_VERSION,
			];
		}
		$deps = include $file;
		return is_array( $deps ) ? $deps : [
			'dependencies' => [],
			'version'      => TRUEPLAYER_VERSION,
		];
	}

	/**
	 * Public because the block editor's live preview renders the real frontend
	 * player and needs the same runtime state the front end gets — site-wide
	 * player defaults above all, which are layered on the client, so a preview
	 * without them would disagree with the page it is previewing.
	 */
	public function get_frontend_scripts_data(): array {
		$data                     = $this->get_common_scripts_data();
		$sources                  = \TruePlayer\Helper::get_settings_section( 'sources' );
		$data['youtube_nocookie'] = ! empty( $sources['youtubeNoCookie'] );

		$ga                        = \TruePlayer\Helper::get_settings_section( 'integrations' )['ga'] ?? [];
		$data['ga_enabled']        = ! empty( $ga['enabled'] );
		$data['ga_measurement_id'] = isset( $ga['measurementId'] ) ? (string) $ga['measurementId'] : '';

		return apply_filters(
			'trueplayer/assets/frontend_scripts_data',
			$data
		);
	}

	private function get_backend_scripts_data(): array {
		return apply_filters(
			'trueplayer/assets/backend_scripts_data',
			array_merge(
				$this->get_common_scripts_data(),
				// Each addon contributes its own state through this same filter,
				// so core doesn't enumerate features it doesn't own. The registry
				// is what the Settings → Addons screen lists.
				[
					'addons_registry' => \TruePlayer\Addons::registry(),
					// The address email-capture notifications fall back to, shown as
					// the placeholder on that setting so the default is visible
					// rather than merely described.
					'admin_email'     => (string) get_option( 'admin_email' ),
					// The site-wide "default player look" choice — admin only.
					//
					// applyPreset (admin/utils/preset.js) falls back to the preset
					// ids so the editor preview mirrors what Helper::apply_preset
					// will really render. It already read
					// `TruePlayerGlobal.settings.general` — but nothing ever sent
					// that key, so the fallback was dead and the preview showed no
					// preset for every item relying on the site default, which is
					// exactly the case a newly created item is in.
					//
					// Only these four keys are published, not the whole `general`
					// section: pinning the shape here means a future setting added
					// beside them cannot start leaking into the page by accident.
					'settings'        => [
						'general' => self::default_look_settings(),
					],
				]
			)
		);
	}

	private function get_common_scripts_data(): array {
		global $trueplayer_addons;

		return [
			'nonce'                 => wp_create_nonce( 'wp_rest' ),
			'trueplayer_nonce'      => wp_create_nonce( 'trueplayer_nonce' ),
			'rest_url'              => rest_url(),
			'namespace'             => TRUEPLAYER_PLUGIN_SLUG . '/v1/',
			'plugin_root_url'       => TRUEPLAYER_PLUGIN_ROOT_URI,
			'ajax_url'              => admin_url( 'admin-ajax.php' ),
			'site_url'              => site_url(),
			'admin_url'             => admin_url(),
			'is_login'              => (bool) is_user_logged_in(),
			'user_id'               => get_current_user_id(),
			'is_admin'              => (bool) current_user_can( 'manage_options' ),
			'addons'                => $trueplayer_addons,
			// The site's own name/mark when white-label is on, so the React
			// admin matches the WP menu instead of always saying "TruePlayer".
			'brand'                 => [
				'name' => \TruePlayer\Helper::brand_name(),
				'logo' => \TruePlayer\Helper::brand_logo(),
			],
			// The site-wide watch-verification policy. The per-video gating tab
			// seeds from this so opening it can't silently overwrite the site
			// setting with a hardcoded default (see Helper::enforcement_defaults).
			'enforcement'           => \TruePlayer\Helper::enforcement_defaults(),
			// Site-wide player customization defaults. Per-video config is
			// layered over this on the client (resolveCustomize). Audio keeps
			// its own appearance blob — the two players share almost no
			// appearance vocabulary — while controls, behavior and the shared
			// brand keys still come from `player_defaults` for both.
			'player_defaults'       => self::player_defaults(),
			'player_defaults_audio' => self::player_defaults_audio(),
		];
	}

	/**
	 * The global player customization defaults, stored in the settings option
	 * under `customize`. Empty by default (client falls back to built-ins).
	 */
	public static function player_defaults(): array {
		return self::settings_blob( 'customize' );
	}

	/**
	 * The site-wide AUDIO player defaults (Settings → General → Audio), stored
	 * separately under `customizeAudio`.
	 *
	 * Its own key rather than a branch inside `customize` because the two
	 * players share almost no appearance vocabulary: a skin and an aspect ratio
	 * are treatments of a picture, and an audio bar has no picture. The client
	 * layers the shared keys from `customize` and then this blob on top — see
	 * resolveCustomize() in dev_trueplayer/player/customize.js.
	 *
	 * Empty on an install that has never set an audio default, which is exactly
	 * the pre-1.4 behaviour.
	 */
	public static function player_defaults_audio(): array {
		return self::settings_blob( 'customizeAudio' );
	}

	/**
	 * The site-wide "default player look" choice, per media type.
	 *
	 * Two pairs: the preset id that wins if set, and the starting-point template
	 * key that applies otherwise. Audio has its own of each because a video
	 * preset's skin and aspect ratio mean nothing for a bar — the same split
	 * Helper::apply_preset enforces.
	 *
	 * The template keys are markers, not render inputs: the template's values
	 * are already baked into `customize` / `customizeAudio` when it is chosen.
	 * They are published so the admin can NAME the active look — in the Settings
	 * picker and in the create dialog — rather than only apply it silently.
	 */
	public static function default_look_settings(): array {
		$general = self::settings_blob( 'general' );
		return [
			'defaultPreset'        => (int) ( $general['defaultPreset'] ?? 0 ),
			'defaultAudioPreset'   => (int) ( $general['defaultAudioPreset'] ?? 0 ),
			'defaultTemplate'      => (string) ( $general['defaultTemplate'] ?? '' ),
			'defaultAudioTemplate' => (string) ( $general['defaultAudioTemplate'] ?? '' ),
		];
	}

	/** One top-level settings key, decoded, guaranteed to be an array. */
	private static function settings_blob( string $key ): array {
		$settings = \TruePlayer\Helper::get_settings();
		return ( ! empty( $settings[ $key ] ) && is_array( $settings[ $key ] ) ) ? $settings[ $key ] : [];
	}

	/**
	 * Hand our bundles every JS translation of the plugin.
	 *
	 * Core looks for one JSON file named after the built script, while Loco and
	 * the language packs split JSON by the source file each string came from
	 * (`dev_trueplayer/…`), which the browser never loads. So those files are
	 * merged here. Later folders win: shipped, language pack, then Loco's own.
	 *
	 * @param string|false|null $translations Short-circuit value.
	 * @param string|false      $file         File core was about to read.
	 * @param string            $handle       Script handle.
	 * @param string            $domain       Text domain.
	 * @return string|false|null
	 */
	public static function load_script_translations( $translations, $file, $handle, $domain ) {
		$handles = [ self::FRONTEND_SCRIPT_HANDLE, self::BACKEND_SCRIPT_HANDLE, Block::SCRIPT_HANDLE ];
		if ( 'trueplayer' !== $domain || ! in_array( $handle, $handles, true ) ) {
			return $translations;
		}

		static $cache = [];
		$locale = determine_locale();

		if ( ! array_key_exists( $locale, $cache ) ) {
			/**
			 * Text domains whose JS translations belong in these bundles. An
			 * add-on compiled into them registers its own domain here.
			 */
			$domains  = (array) apply_filters( 'trueplayer/i18n/script_domains', [ 'trueplayer' ] );
			$folders  = [ TRUEPLAYER_ROOT_DIR_PATH . 'languages', WP_LANG_DIR . '/plugins', WP_LANG_DIR . '/loco/plugins' ];
			$messages = [];

			foreach ( $folders as $folder ) {
				foreach ( $domains as $name ) {
					$files = glob( $folder . '/' . $name . '-' . $locale . '-*.json' );
					foreach ( $files ? $files : [] as $path ) {
						$json = wp_json_file_decode( $path, [ 'associative' => true ] );
						$data = $json['locale_data'][ $name ] ?? $json['locale_data']['messages'] ?? null;
						if ( is_array( $data ) ) {
							$messages = array_replace( $messages, $data );
						}
					}
				}
			}

			$cache[ $locale ] = $messages ? wp_json_encode( [ 'locale_data' => [ 'trueplayer' => $messages ] ] ) : null;
		}

		return $cache[ $locale ] ?? $translations;
	}
}
