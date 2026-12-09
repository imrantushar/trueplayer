<?php

namespace TruePlayer;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

/**
 * Playlists — group several videos and render them as a grid or a sidebar
 * (main player + list). CPT `tp_playlist` holds the config JSON:
 *   { title, layout:'sidebar'|'grid', videos:[ids], autoplayNext, showTitles }
 *
 * `[trueplayer_playlist id="N"]` renders a mount node; the frontend Playlist
 * component reads the inline member payloads (each video's stripped config).
 */
class Playlist {

	const POST_TYPE = 'tp_playlist';
	const TAG       = 'trueplayer_playlist';

	public static function init() {
		$self = new self();
		add_action( 'init', [ $self, 'register_cpt' ] );
		add_shortcode( self::TAG, [ $self, 'render' ] );
	}

	public function register_cpt() {
		register_post_type(
			self::POST_TYPE,
			[
				'label'               => __( 'Playlists', 'trueplayer' ),
				'public'              => false,
				'show_ui'             => false,
				'show_in_menu'        => false,
				'show_in_rest'        => false,
				'supports'            => [ 'title' ],
				'exclude_from_search' => true,
			]
		);
		register_post_meta(
			self::POST_TYPE,
			'_trueplayer_playlist',
			[
				'type'          => 'string',
				'single'        => true,
				'show_in_rest'  => false,
				'auth_callback' => function () {
					return current_user_can( 'edit_posts' );
				},
			]
		);
	}

	public static function get_config( $playlist_id ) {
		$raw = get_post_meta( (int) $playlist_id, '_trueplayer_playlist', true );
		$cfg = is_string( $raw ) && '' !== $raw ? json_decode( $raw, true ) : ( is_array( $raw ) ? $raw : [] );
		return is_array( $cfg ) ? $cfg : [];
	}

	/**
	 * Build the client payload for one video (id, title, poster, stripped config).
	 */
	public static function video_payload( $video_id ) {
		$video_id = (int) $video_id;
		if ( get_post_type( $video_id ) !== TRUEPLAYER_VIDEO_POST_TYPE ) {
			return null;
		}
		// Playlist members do not route through Shortcode::resolved_config(), so
		// the media type is resolved here for the same reason it is there: the
		// preset merge and the per-item facade both branch on it.
		$config = Media::normalize_config( Helper::get_video_config( $video_id ) );
		$config = Helper::with_derived_poster( Helper::apply_preset( $config ) );

		/**
		 * The free clamp, in the same position the shortcode puts it.
		 *
		 * It was missing here, and this payload is JSON printed into the page —
		 * so on a free install every member of a playlist arrived ungated: a
		 * premium skin or audio layout rendered, pro-only `protection` and
		 * `timedContent` shipped, and a premium source kept its real URL.
		 * enforce_pro_limits() reduces that source to `[ type, locked ]`
		 * precisely so the media location never reaches the page, and the
		 * playlist route was handing it over anyway — signed manifest included.
		 *
		 * Verified on a free install before the fix: an `hls` member came out
		 * with its full `src` in the playlist JSON.
		 */
		$config = Helper::enforce_pro_limits( $config );
		$config = Shortcode::strip_answer_keys( $config );
		return [
			'type'    => 'video',
			'videoId' => $video_id,
			'title'   => get_the_title( $video_id ),
			'poster'  => $config['source']['poster'] ?? '',
			'config'  => $config,
		];
	}

	public function render( $atts ) {
		$atts        = shortcode_atts( [ 'id' => 0 ], $atts, self::TAG );
		$playlist_id = (int) $atts['id'];
		if ( ! $playlist_id || get_post_type( $playlist_id ) !== self::POST_TYPE ) {
			return '';
		}

		$cfg   = self::get_config( $playlist_id );
		$items = [];
		foreach ( (array) ( $cfg['videos'] ?? [] ) as $vid ) {
			$payload = self::video_payload( $vid );
			if ( $payload ) {
				$items[] = $payload;
			}
		}

		/**
		 * Lets an addon place its own items among the videos, in the order the
		 * author gave them (see trueplayer-pro's text and file lessons).
		 */
		$items = (array) apply_filters( 'trueplayer/playlist/items', $items, $playlist_id, $cfg );

		/**
		 * Non-video items attached to this playlist, appended after every
		 * video rather than interleaved with it: an item's own `position`
		 * (e.g. trueplayer-pro's assignments addon) only orders it against
		 * other items of its kind today, not against a video's place in
		 * `videos` — those are different scales, so merging them by position
		 * would not mean what it looks like it means. Each entry needs at
		 * least `type` (not `'video'`) and `title`; everything else is
		 * specific to that type and read by the frontend component that
		 * renders it (see TruePlayer's AssignmentPanel for `type: 'assignment'`).
		 */
		$items = array_merge( $items, (array) apply_filters( 'trueplayer/playlist/extra_items', [], $playlist_id ) );

		if ( empty( $items ) ) {
			return '';
		}

		wp_enqueue_style( Assets::FRONTEND_STYLE_HANDLE );
		wp_enqueue_script( Assets::FRONTEND_SCRIPT_HANDLE );

		$data = [
			'title'        => $cfg['title'] ?? get_the_title( $playlist_id ),
			'layout'       => in_array( $cfg['layout'] ?? 'sidebar', [ 'sidebar', 'grid' ], true ) ? $cfg['layout'] : 'sidebar',
			'autoplayNext' => ! empty( $cfg['autoplayNext'] ),
			'showTitles'   => ! isset( $cfg['showTitles'] ) || ! empty( $cfg['showTitles'] ),
			'items'        => $items,
		];

		/**
		 * Lets an addon add to what the player reads: a course sets its `kind` and sections.
		 */
		$data = (array) apply_filters( 'trueplayer/playlist/data', $data, $playlist_id, $cfg );

		return sprintf(
			'<div class="trueplayer-playlist" data-trueplayer-playlist><script type="application/json" class="trueplayer-playlist-config">%s</script></div>',
			wp_json_encode( $data )
		);
	}
}
