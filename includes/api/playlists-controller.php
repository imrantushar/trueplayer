<?php

namespace TruePlayer\API;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

use WP_REST_Controller;
use WP_REST_Server;
use TruePlayer\Playlist;
use TruePlayer\Helper;

/**
 * Admin CRUD for playlists (tp_playlist). Config stored as the
 * `_trueplayer_playlist` JSON meta. Admin-only.
 */
class PlaylistsController extends WP_REST_Controller {

	public function __construct() {
		$this->namespace = TRUEPLAYER_PLUGIN_SLUG . '/v1';
		$this->rest_base = 'playlists';
	}

	public function register_routes() {
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base,
			[
				[ 'methods' => WP_REST_Server::READABLE, 'callback' => [ $this, 'index' ], 'permission_callback' => [ $this, 'admin' ] ],
				[ 'methods' => WP_REST_Server::CREATABLE, 'callback' => [ $this, 'create' ], 'permission_callback' => [ $this, 'admin' ] ],
			]
		);
		register_rest_route(
			$this->namespace,
			'/' . $this->rest_base . '/(?P<id>\d+)',
			[
				[ 'methods' => WP_REST_Server::READABLE, 'callback' => [ $this, 'show' ], 'permission_callback' => [ $this, 'admin' ] ],
				[ 'methods' => WP_REST_Server::EDITABLE, 'callback' => [ $this, 'update' ], 'permission_callback' => [ $this, 'admin' ] ],
				[ 'methods' => WP_REST_Server::DELETABLE, 'callback' => [ $this, 'destroy' ], 'permission_callback' => [ $this, 'admin' ] ],
			]
		);
	}

	public function admin() {
		return current_user_can( 'manage_options' );
	}

	public function index() {
		$posts = get_posts( [ 'post_type' => Playlist::POST_TYPE, 'post_status' => [ 'publish', 'draft' ], 'posts_per_page' => 500, 'orderby' => 'date', 'order' => 'DESC' ] );
		return rest_ensure_response( array_map( [ $this, 'to_item' ], $posts ) );
	}

	public function show( $request ) {
		$id = (int) $request['id'];
		if ( get_post_type( $id ) !== Playlist::POST_TYPE ) {
			return new \WP_Error( 'not_found', 'Not found', [ 'status' => 404 ] );
		}
		return rest_ensure_response( $this->to_item( get_post( $id ) ) );
	}

	public function create( $request ) {
		$body = $request->get_json_params();
		$id   = wp_insert_post( [ 'post_type' => Playlist::POST_TYPE, 'post_status' => 'publish', 'post_title' => sanitize_text_field( $body['title'] ?? __( 'Untitled playlist', 'trueplayer' ) ) ] );
		if ( is_wp_error( $id ) ) {
			return $id;
		}
		Helper::update_json_meta( $id, '_trueplayer_playlist', $this->sanitize( $body['config'] ?? [] ) );
		return rest_ensure_response( $this->to_item( get_post( $id ) ) );
	}

	public function update( $request ) {
		$id = (int) $request['id'];
		if ( get_post_type( $id ) !== Playlist::POST_TYPE ) {
			return new \WP_Error( 'not_found', 'Not found', [ 'status' => 404 ] );
		}
		$body = $request->get_json_params();
		if ( isset( $body['title'] ) ) {
			wp_update_post( [ 'ID' => $id, 'post_title' => sanitize_text_field( $body['title'] ) ] );
		}
		if ( array_key_exists( 'config', $body ) ) {
			Helper::update_json_meta( $id, '_trueplayer_playlist', $this->sanitize( $body['config'] ) );
		}
		return rest_ensure_response( $this->to_item( get_post( $id ) ) );
	}

	public function destroy( $request ) {
		$id = (int) $request['id'];
		if ( get_post_type( $id ) !== Playlist::POST_TYPE ) {
			return new \WP_Error( 'not_found', 'Not found', [ 'status' => 404 ] );
		}
		wp_delete_post( $id, true );
		return rest_ensure_response( [ 'deleted' => true ] );
	}

	private function sanitize( $config ) {
		$config = is_array( $config ) ? $config : [];
		$layout = $config['layout'] ?? 'sidebar';
		$videos = array_values( array_filter( array_map( 'absint', (array) ( $config['videos'] ?? [] ) ) ) );
		$out    = [
			'title'        => sanitize_text_field( $config['title'] ?? '' ),
			'layout'       => in_array( $layout, [ 'sidebar', 'grid' ], true ) ? $layout : 'sidebar',
			'videos'       => $videos,
			'autoplayNext' => ! empty( $config['autoplayNext'] ),
			'showTitles'   => ! isset( $config['showTitles'] ) || ! empty( $config['showTitles'] ),
		];
		$lessons = $this->sanitize_lessons( $config['lessons'] ?? [] );
		$refs    = array_column( $lessons, 'ref' );
		if ( $lessons ) {
			$out['lessons'] = $lessons;
			$out['order']   = $this->sanitize_order( $config['order'] ?? [], $videos, $refs );
		}
		if ( isset( $config['dripIntervalDays'] ) ) {
			$out['dripIntervalDays'] = max( 0, (float) $config['dripIntervalDays'] );
		}
		if ( isset( $config['sections'] ) ) {
			$out['sections'] = [];
			foreach ( array_filter( (array) $config['sections'], 'is_array' ) as $section ) {
				$clean = [
					'id'       => sanitize_key( $section['id'] ?? '' ),
					'title'    => sanitize_text_field( $section['title'] ?? '' ),
					'videoIds' => array_values( array_intersect( array_map( 'absint', (array) ( $section['videoIds'] ?? [] ) ), $videos ) ),
				];
				if ( $lessons ) {
					$clean['lessonRefs'] = array_values( array_intersect( array_map( 'strval', (array) ( $section['lessonRefs'] ?? [] ) ), $refs ) );
				}
				$out['sections'][] = $clean;
			}
		}
		return $out;
	}

	/**
	 * Text and file lessons. `videos` stays the list of videos; these sit
	 * beside it, and `order` says how the two are interleaved.
	 */
	private function sanitize_lessons( $lessons ) {
		$out = [];
		foreach ( array_filter( (array) $lessons, 'is_array' ) as $lesson ) {
			$ref  = substr( sanitize_key( $lesson['ref'] ?? '' ), 0, 64 );
			$kind = $lesson['kind'] ?? '';
			if ( '' === $ref || isset( $out[ $ref ] ) || ! in_array( $kind, [ 'text', 'file' ], true ) ) {
				continue;
			}
			$title = sanitize_text_field( $lesson['title'] ?? '' );
			$clean = [ 'ref' => $ref, 'kind' => $kind ];
			if ( 'text' === $kind ) {
				$clean['title'] = '' !== $title ? $title : __( 'Untitled lesson', 'trueplayer' );
				$clean['body']  = wp_kses_post( (string) ( $lesson['body'] ?? '' ) );
			} else {
				$file = (string) ( $lesson['fileId'] ?? '' );
				if ( ! wp_is_uuid( $file ) ) {
					continue; // Nothing was uploaded for it.
				}
				$name              = sanitize_text_field( $lesson['filename'] ?? '' );
				$clean['title']    = '' !== $title ? $title : $name;
				$clean['fileId']   = $file;
				$clean['filename'] = $name;
				$clean['size']     = absint( $lesson['size'] ?? 0 );
			}
			$drip = (array) ( $lesson['drip'] ?? [] );
			$mode = $drip['mode'] ?? 'none';
			if ( in_array( $mode, [ 'by_date', 'after_enroll', 'sequential', 'after_previous', 'by_section' ], true ) ) {
				$clean['drip'] = [
					'mode' => $mode,
					'days' => absint( $drip['days'] ?? 0 ),
					'date' => sanitize_text_field( $drip['date'] ?? '' ),
				];
			}
			$out[ $ref ] = $clean;
		}
		return array_values( $out );
	}

	/** Video ids (numbers) and lesson refs (strings), each exactly once. */
	private function sanitize_order( $order, array $videos, array $refs ) {
		$out = [];
		foreach ( (array) $order as $key ) {
			if ( is_int( $key ) && in_array( $key, $videos, true ) ) {
				$out[ 'v' . $key ] = $key;
			} elseif ( is_string( $key ) && in_array( $key, $refs, true ) ) {
				$out[ 'l' . $key ] = $key;
			}
		}
		foreach ( $videos as $id ) {
			$out += [ 'v' . $id => $id ];
		}
		foreach ( $refs as $ref ) {
			$out += [ 'l' . $ref => $ref ];
		}
		return array_values( $out );
	}

	private function to_item( $post ) {
		$raw = get_post_meta( $post->ID, '_trueplayer_playlist', true );
		$cfg = is_string( $raw ) && '' !== $raw ? json_decode( $raw, true ) : [];
		$item = [
			'id'        => $post->ID,
			'title'     => $post->post_title,
			'shortcode' => sprintf( '[trueplayer_playlist id="%d"]', $post->ID ),
			'config'    => is_array( $cfg ) ? $cfg : [],
			'modified'  => $post->post_modified_gmt,
		];
		/** Filters one playlist as the admin list and editor see it. */
		return (array) apply_filters( 'trueplayer/playlist/admin_item', $item, $post->ID );
	}
}
