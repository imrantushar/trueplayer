<?php

namespace TruePlayer\Services;

if ( ! defined( 'ABSPATH' ) ) {
	exit;
}

use TruePlayer\Subject;
use TruePlayer\Helper;
use TruePlayer\Events;

/**
 * Server-side source of truth for "did this viewer actually watch it".
 *
 * Coverage is stored as a set of non-overlapping [start,end] whole-second
 * ranges. The client sends deltas; the server merges, clamps to the video
 * duration, applies an anti-cheat allowance (you can't gain more coverage than
 * wall-clock time * a small factor), and recomputes watched_seconds/percent.
 */
class ProgressService {

	/** Max coverage seconds acceptable per second of real elapsed time. */
	const MAX_RATE = 3;
	/** Absolute slack added to the per-heartbeat allowance. */
	const SLACK = 3;
	/** A longer silence than this was not spent playing: video cannot buffer that far. */
	const LONGEST_GAP = 300;
	/** How often the player reports: what is allowed after such a silence. */
	const REPORT_EVERY = 10;

	public static function table() {
		global $wpdb;
		return $wpdb->prefix . TRUEPLAYER_DB_PREFIX . '_progress';
	}

	public static function engagement_table() {
		global $wpdb;
		return $wpdb->prefix . TRUEPLAYER_DB_PREFIX . '_engagement';
	}

	public static function daily_table() {
		global $wpdb;
		return $wpdb->prefix . TRUEPLAYER_DB_PREFIX . '_daily';
	}

	/** Distinct 0..99 buckets covered by a set of [start,end] ranges. */
	public static function buckets_from_ranges( array $ranges, $duration ) {
		$duration = (int) $duration;
		if ( $duration <= 0 ) {
			return [];
		}
		$buckets = [];
		foreach ( self::merge_ranges( $ranges ) as $r ) {
			for ( $s = (int) $r[0]; $s < (int) $r[1]; $s++ ) {
				$buckets[ min( 99, (int) floor( $s / $duration * 100 ) ) ] = true;
			}
		}
		return array_keys( $buckets );
	}

	/** Atomic per-bucket increments for retention (reached) + replay (plays). */
	public static function bump_engagement( $video_id, array $new_buckets, array $play_tally ) {
		global $wpdb;
		$table   = self::engagement_table();
		$buckets = array_unique( array_merge( $new_buckets, array_keys( $play_tally ) ) );
		foreach ( $buckets as $b ) {
			$b       = (int) $b;
			$plays   = (int) ( $play_tally[ $b ] ?? 0 );
			$reached = in_array( $b, $new_buckets, false ) ? 1 : 0;
			// INSERT ... ON DUPLICATE KEY UPDATE — atomic accumulation.
			$wpdb->query(
				$wpdb->prepare(
					"INSERT INTO {$table} (video_id, bucket, plays, reached) VALUES (%d, %d, %d, %d)
					 ON DUPLICATE KEY UPDATE plays = plays + %d, reached = reached + %d",
					$video_id,
					$b,
					$plays,
					$reached,
					$plays,
					$reached
				)
			);
		}
	}

	public static function bump_daily( $video_id, $day, $views, $completions, $watch_seconds ) {
		global $wpdb;
		$table = self::daily_table();
		$wpdb->query(
			$wpdb->prepare(
				"INSERT INTO {$table} (video_id, day, views, completions, watch_seconds) VALUES (%d, %s, %d, %d, %d)
				 ON DUPLICATE KEY UPDATE views = views + %d, completions = completions + %d, watch_seconds = watch_seconds + %d",
				$video_id,
				$day,
				$views,
				$completions,
				$watch_seconds,
				$views,
				$completions,
				$watch_seconds
			)
		);
	}

	/** Coarse device class from the user-agent for the device split chart. */
	public static function detect_device() {
		$ua = isset( $_SERVER['HTTP_USER_AGENT'] ) ? sanitize_text_field( wp_unslash( $_SERVER['HTTP_USER_AGENT'] ) ) : '';
		if ( preg_match( '/iPad|Tablet|PlayBook|Silk|(Android(?!.*Mobile))/i', $ua ) ) {
			return 'tablet';
		}
		if ( preg_match( '/Mobile|iPhone|Android.*Mobile|Windows Phone|iPod/i', $ua ) ) {
			return 'mobile';
		}
		return 'desktop';
	}

	public static function get_row( $video_id, Subject $subject ) {
		global $wpdb;
		$row = $wpdb->get_row(
			$wpdb->prepare(
				'SELECT * FROM ' . self::table() . ' WHERE video_id = %d AND subject_type = %s AND subject_id = %s',
				$video_id,
				$subject->type,
				$subject->id
			),
			ARRAY_A
		);
		return $row ?: null;
	}

	/**
	 * Read-only state used by the gate endpoint.
	 */
	public static function state( $video_id, Subject $subject ) {
		$row     = self::get_row( $video_id, $subject );
		$gating  = self::gating_config( $video_id );
		$percent = $row ? (float) $row['percent'] : 0.0;
		$viewed  = $percent >= (float) $gating['completionThreshold'];

		$status     = $row['status'] ?? 'in_progress';
		$never_lock = 'never_lock' === ( $gating['onFail'] ?? '' );
		// Someone locked out under the old policy must be released when the site
		// switches to "never lock" — their coverage was wiped when they were
		// locked, so the re-watch route that would normally free them is the one
		// thing they can no longer complete. Read-side only: the row heals itself
		// on the next progress write rather than making a gate check write.
		$locked     = 'locked' === $status && ! $never_lock;
		$attempts   = (int) ( $row['attempts'] ?? 0 );

		return [
			'status'        => $never_lock && 'locked' === $status ? 'in_progress' : $status,
			'locked'        => $locked,
			'canPlay'       => true, // Locked videos remain watchable for re-watch.
			'completed'     => (bool) ( $row['completed'] ?? false ),
			'viewed'        => $viewed,
			'percent'       => $percent,
			'resumeAt'      => (int) ( $row['last_position'] ?? 0 ),
			// null when the policy never locks — see GradingService for why.
			'attemptsLeft'  => $never_lock ? null : max( 0, (int) $gating['maxAttempts'] - $attempts ),
			'requireRewatch' => $locked, // must reach threshold again to earn a retry
			'threshold'     => (float) $gating['completionThreshold'],
		];
	}

	private static function opened_key( $video_id, Subject $subject ): string {
		return 'tp_open_' . md5( $video_id . '|' . $subject->type . '|' . $subject->id );
	}

	/** The player has just loaded this video for this viewer. */
	public static function mark_opened( $video_id, Subject $subject ) {
		set_transient( self::opened_key( $video_id, $subject ), time(), DAY_IN_SECONDS );
	}

	/**
	 * How long a report can be covering, by this server's clock: the time since
	 * the viewer's last report, or since the player loaded before the first one.
	 * A late or bunched report gets all the time that really passed, up to
	 * LONGEST_GAP. Beyond that the viewer was away, and one report's worth is
	 * allowed — or yesterday's visit would pay for a whole video today.
	 */
	public static function seconds_since_seen( $video_id, Subject $subject ): int {
		$row  = self::get_row( $video_id, $subject );
		$seen = ! empty( $row['last_seen'] ) ? (int) strtotime( $row['last_seen'] . ' UTC' ) : 0;
		if ( ! $seen ) {
			$seen = (int) get_transient( self::opened_key( $video_id, $subject ) );
		}
		$gap = $seen ? time() - $seen : 0;
		// Never 0: record() reads that as "no limit".
		return $gap > self::LONGEST_GAP ? self::REPORT_EVERY : max( 1, $gap );
	}

	/**
	 * Record a heartbeat delta. Returns the fresh state.
	 */
	public static function record( $video_id, Subject $subject, array $ranges, $duration, $media_time, $real_elapsed, array $plays = [], $session_start = false ) {
		global $wpdb;

		// Watch-verification + tracking is a pro feature — never write without it.
		if ( ! \TruePlayer\Pro::active() ) {
			return self::state( $video_id, $subject );
		}

		// Guest tracking can be disabled site-wide (privacy) — then guests play
		// freely but nothing is stored for them.
		$enf = Helper::get_settings_section( 'enforcement' );
		if ( 'guest' === $subject->type && array_key_exists( 'trackGuests', $enf ) && ! $enf['trackGuests'] ) {
			return self::state( $video_id, $subject );
		}

		$duration   = max( 0, (int) $duration );
		// The browser could call a long video one second long and have "watched"
		// all of it. Where the length is known here, hold the report to it.
		$length = self::known_length( $video_id );
		if ( $length > 0 ) {
			// A second either way: players and file headers round differently.
			$duration = min( max( $duration, $length - 1 ), $length + 1 );
		}
		$media_time = max( 0, (int) $media_time );
		$row        = self::get_row( $video_id, $subject );
		$gating     = self::gating_config( $video_id );

		$existing = $row && $row['watched_ranges'] ? json_decode( $row['watched_ranges'], true ) : [];
		if ( ! is_array( $existing ) ) {
			$existing = [];
		}

		$before_seconds = self::coverage_seconds( $existing );

		// Clamp incoming ranges to [0, duration] and normalize.
		$incoming = self::clamp_ranges( $ranges, $duration );

		// Anti-cheat: cap the NEW coverage this call can add. Normal playback
		// adds ~real_elapsed seconds; a skip-to-build-fake-coverage adds a lot
		// at once and gets trimmed.
		$merged      = self::merge_ranges( array_merge( $existing, $incoming ) );
		$added       = self::coverage_seconds( $merged ) - $before_seconds;
		$allowance   = ( $real_elapsed > 0 ) ? ( (int) $real_elapsed * self::MAX_RATE + self::SLACK ) : PHP_INT_MAX;
		if ( $added > $allowance ) {
			// Re-accept incoming ranges greedily up to the allowance.
			$incoming = self::trim_to_allowance( $existing, $incoming, $before_seconds, $allowance );
			$merged   = self::merge_ranges( array_merge( $existing, $incoming ) );
		}

		$watched_seconds = self::coverage_seconds( $merged );
		$percent         = $duration > 0 ? min( 100, round( $watched_seconds / $duration * 100, 2 ) ) : 0;
		$threshold       = (float) $gating['completionThreshold'];
		$viewed          = $percent >= $threshold;

		$prev_status   = $row['status'] ?? 'in_progress';
		$prev_percent  = $row ? (float) $row['percent'] : 0.0;
		$prev_viewed   = $prev_percent >= $threshold;
		$has_final     = self::has_final_quiz( $gating );
		$new_status    = $prev_status;
		$new_completed = (bool) ( $row['completed'] ?? false );
		$attempts      = (int) ( $row['attempts'] ?? 0 );

		// Retry-after-rewatch: a locked viewer who re-reaches the threshold
		// earns a fresh attempt (attempts reset, unlocked).
		//
		// Under `never_lock` the release is unconditional: nothing should be
		// locked under that policy, so a row left over from the previous one is
		// healed on the first heartbeat rather than waiting for a re-watch the
		// viewer can no longer complete (their coverage was wiped on lock).
		$unlocked = false;
		if ( 'locked' === $prev_status && ( $viewed || 'never_lock' === ( $gating['onFail'] ?? '' ) ) ) {
			$new_status = 'in_progress';
			$attempts   = 0;
			$unlocked   = true;
		} elseif ( 'locked' === $prev_status && $attempts > 0 && $percent > 0 ) {
			// The re-watch has STARTED but not yet reached the threshold, and the
			// fresh attempts have to be granted now rather than at the end.
			//
			// Checkpoint quizzes are graded on the way through — a checkpoint
			// sitting before the completion threshold would otherwise be judged
			// against the exhausted count and re-lock the viewer on their first
			// mistake, with no way out: the unlock needs coverage they cannot
			// reach without first passing the checkpoint that keeps locking them.
			// The lock wiped coverage to 0, so any percent above it means real
			// re-watching has happened.
			//
			// The status stays `locked` until the threshold is genuinely met, so
			// this grants attempts without granting completion.
			$attempts = 0;
		}

		// Watch-verification completion: when there is no final quiz, reaching
		// the threshold completes the video outright.
		if ( 'locked' !== $new_status && $viewed && ! $has_final ) {
			$new_status    = 'completed';
			$new_completed = true;
		}

		/* ---------- analytics: engagement / heat / daily / sessions ---------- */

		$prev_completed = (bool) ( $row['completed'] ?? false );
		$now_mysql      = current_time( 'mysql', true );
		$today          = current_time( 'Y-m-d' );

		// Newly-covered buckets (retention): buckets covered after this merge
		// that weren't covered before → each is a distinct viewer first-reach.
		$before_buckets = self::buckets_from_ranges( $existing, $duration );
		$after_buckets  = self::buckets_from_ranges( $merged, $duration );
		$new_buckets    = array_diff( $after_buckets, $before_buckets );

		// Sanitize the incoming play tally (bucket => count).
		$play_tally = [];
		foreach ( $plays as $b => $c ) {
			$b = (int) $b;
			$c = (int) $c;
			if ( $b >= 0 && $b < 100 && $c > 0 ) {
				$play_tally[ $b ] = min( $c, 3600 ); // clamp absurd values
			}
		}
		$played_seconds = array_sum( $play_tally );

		// Per-viewer heat (replay counts per bucket) merged into the JSON blob.
		$heat = ( $row && ! empty( $row['heat'] ) ) ? json_decode( $row['heat'], true ) : [];
		if ( ! is_array( $heat ) ) {
			$heat = [];
		}
		foreach ( $play_tally as $b => $c ) {
			$heat[ $b ] = ( $heat[ $b ] ?? 0 ) + $c;
		}

		$sessions    = (int) ( $row['sessions'] ?? 0 ) + ( $session_start ? 1 : 0 );
		$completions = (int) ( $row['completions'] ?? 0 ) + ( ( $new_completed && ! $prev_completed ) ? 1 : 0 );

		self::upsert(
			$video_id,
			$subject,
			[
				'watched_ranges'  => wp_json_encode( $merged ),
				'watched_seconds' => $watched_seconds,
				'duration'        => $duration,
				'percent'         => $percent,
				'completed'       => $new_completed ? 1 : 0,
				'last_position'   => $media_time,
				'status'          => $new_status,
				'attempts'        => $attempts,
				'sessions'        => $sessions,
				'completions'     => $completions,
				'heat'            => wp_json_encode( $heat ),
				'device'          => self::detect_device(),
				'first_seen'      => $row['first_seen'] ?? $now_mysql,
				'last_seen'       => $now_mysql,
			]
		);

		/**
		 * One progress report as it was applied. TruePlayer Cloud's shadow run listens to
		 * compare its own answer; nothing here may change what was stored.
		 */
		do_action(
			'trueplayer/progress/recorded',
			(int) $video_id,
			[
				'before' => $row,
				'input'  => [
					'ranges'       => array_values( $ranges ),
					'duration'     => $duration,
					'media_time'   => $media_time,
					'real_elapsed' => (int) $real_elapsed,
				],
				'after'  => [
					'ranges'        => $merged,
					'percent'       => $percent,
					'status'        => $new_status,
					'completed'     => $new_completed,
					'attempts'      => $attempts,
					'last_position' => $media_time,
				],
				'gating' => $gating,
			]
		);

		// Analytics collection can be turned off site-wide (Settings → Analytics)
		// — coverage tracking for gating still runs, but the aggregate
		// engagement/retention/daily tables are left untouched.
		$analytics = Helper::get_settings_section( 'analytics' );
		$collect   = ! array_key_exists( 'enabled', $analytics ) || ! empty( $analytics['enabled'] );
		if ( $collect ) {
			// Aggregate engagement: reached (retention) + plays (replay heatmap).
			self::bump_engagement( $video_id, $new_buckets, $play_tally );

			// Daily rollup: views (session starts), completions, watch seconds.
			self::bump_daily(
				$video_id,
				$today,
				$session_start ? 1 : 0,
				( $new_completed && ! $prev_completed ) ? 1 : 0,
				$played_seconds
			);
		}

		// Events.
		// A play session actually began (first heartbeat of this session that
		// carried played seconds). This is the honest trigger for `view.started`:
		// it fires per view, on real playback, rather than once-ever on mount.
		if ( $session_start ) {
			Events::emit( 'view.started', self::event_payload( $video_id, $subject, [ 'coverage_percent' => $percent ] ) );
		}
		self::maybe_emit_milestones( $video_id, $subject, $prev_percent, $percent );
		if ( $viewed && ! $prev_viewed ) {
			Events::emit( 'view.completed', self::event_payload( $video_id, $subject, [ 'coverage_percent' => $percent ] ) );
		}
		if ( $unlocked ) {
			Events::emit( 'video.unlocked', self::event_payload( $video_id, $subject, [ 'coverage_percent' => $percent ] ) );
		}

		return self::state( $video_id, $subject );
	}

	/**
	 * The video's length in seconds as the server knows it, or 0. Media Library
	 * files are read here; addons answer for what they host. Embeds from other
	 * services stay unknown.
	 */
	public static function known_length( $video_id ): int {
		$raw    = get_post_meta( $video_id, '_trueplayer_config', true );
		$config = is_string( $raw ) && '' !== $raw ? json_decode( $raw, true ) : [];
		$src    = (string) ( $config['source']['src'] ?? '' );
		$file   = '' !== $src ? attachment_url_to_postid( $src ) : 0;
		$length = $file ? (int) ( wp_get_attachment_metadata( $file )['length'] ?? 0 ) : 0;
		return (int) apply_filters( 'trueplayer/video/length', $length, (int) $video_id );
	}

	/**
	 * Whether a video ends in a quiz that has to be passed. The same test as the player's
	 * `hasQuizContent()`: a QuizPress quiz is named by id and has no questions of its own.
	 */
	public static function has_final_quiz( array $gating ): bool {
		$quiz = $gating['finalQuiz'] ?? null;
		if ( ! is_array( $quiz ) ) {
			return false;
		}
		return 'quizpress' === ( $quiz['source'] ?? '' ) ? ! empty( $quiz['quizpressId'] ) : ! empty( $quiz['questions'] );
	}

	public static function upsert( $video_id, Subject $subject, array $fields ) {
		global $wpdb;
		$row = self::get_row( $video_id, $subject );
		$now = current_time( 'mysql', true );

		if ( $row ) {
			$fields['updated_at'] = $now;
			$wpdb->update( self::table(), $fields, [ 'id' => (int) $row['id'] ] );
			return (int) $row['id'];
		}

		$fields = array_merge(
			[
				'video_id'     => $video_id,
				'subject_type' => $subject->type,
				'subject_id'   => $subject->id,
				'created_at'   => $now,
				'updated_at'   => $now,
			],
			$fields
		);
		$wpdb->insert( self::table(), $fields );
		return (int) $wpdb->insert_id;
	}

	/**
	 * This shape (and the checkpoint/question/drip shapes nested in it) is
	 * frozen in trueplayer-cloud's docs/api/wordpress-schema.md as the
	 * contract a future cloud-native course engine would need to read and
	 * write unchanged. Renaming or retyping a field here is a breaking
	 * change for that document, not just for this file's own callers.
	 */
	public static function gating_config( $video_id ) {
		$config = Helper::get_video_config( $video_id );
		$gating = isset( $config['gating'] ) && is_array( $config['gating'] ) ? $config['gating'] : [];

		// Site-wide enforcement policy provides the defaults; a video's own
		// gating config overrides any of them. The editor only persists a key
		// once the author moves it off the site value (GatingTab), so anything
		// missing here is a genuine "inherit", not an accident.
		$enf = Helper::enforcement_defaults();
		$gating = wp_parse_args(
			$gating,
			[
				'completionThreshold' => $enf['completionThreshold'],
				'antiSkip'            => $enf['antiSkip'],
				'maxAttempts'         => $enf['maxAttempts'],
				'onFail'              => $enf['onFail'],
				'checkpoints'         => [],
				'finalQuiz'           => null,
				'requireLoginForGate' => $enf['requireLogin'],
				'strict'              => $enf['strict'], // must-watch: 100% coverage, no skipping
				'availableFrom'       => '', // drip: ISO/date string; empty = always available
			]
		);

		// Must-watch-strict forces full coverage and anti-skip regardless of the
		// per-video values — a single switch for compliance-grade enforcement.
		if ( ! empty( $gating['strict'] ) ) {
			$gating['completionThreshold'] = 100;
			$gating['antiSkip']            = true;
		}
		return $gating;
	}

	/**
	 * Drip: the timestamp before which a video is not yet available, or 0 when
	 * it is always available. Filterable so LMS drip (days-after-enrollment) can
	 * compute a per-user release time.
	 */
	public static function available_from( $video_id, $subject = null ) {
		$gating = self::gating_config( $video_id );
		$ts     = ! empty( $gating['availableFrom'] ) ? (int) strtotime( (string) $gating['availableFrom'] ) : 0;
		return (int) apply_filters( 'trueplayer/drip/available_from', $ts, $video_id, $subject );
	}

	private static function maybe_emit_milestones( $video_id, Subject $subject, $prev, $now ) {
		foreach ( [ 25, 50, 75, 100 ] as $m ) {
			if ( $prev < $m && $now >= $m ) {
				Events::emit(
					'progress.milestone',
					self::event_payload( $video_id, $subject, [ 'milestone' => $m, 'coverage_percent' => $now ] )
				);
			}
		}
	}

	public static function event_payload( $video_id, Subject $subject, array $extra = [] ) {
		return array_merge(
			[
				'video_id'    => (int) $video_id,
				'video_title' => get_the_title( $video_id ),
				'subject'     => $subject->to_array(),
			],
			$extra
		);
	}

	/* ---------- range math ---------- */

	private static function clamp_ranges( array $ranges, $duration ) {
		$out = [];
		foreach ( $ranges as $r ) {
			if ( ! is_array( $r ) || count( $r ) < 2 ) {
				continue;
			}
			$s = max( 0, (int) $r[0] );
			$e = (int) $r[1];
			if ( $duration > 0 ) {
				$e = min( $e, $duration );
			}
			if ( $e > $s ) {
				$out[] = [ $s, $e ];
			}
		}
		return self::merge_ranges( $out );
	}

	public static function merge_ranges( array $ranges ) {
		if ( empty( $ranges ) ) {
			return [];
		}
		usort(
			$ranges,
			function ( $a, $b ) {
				return $a[0] <=> $b[0];
			}
		);
		$merged = [ $ranges[0] ];
		foreach ( array_slice( $ranges, 1 ) as $r ) {
			$last = &$merged[ count( $merged ) - 1 ];
			if ( $r[0] <= $last[1] ) {
				$last[1] = max( $last[1], $r[1] );
			} else {
				$merged[] = $r;
			}
			unset( $last );
		}
		return $merged;
	}

	public static function coverage_seconds( array $ranges ) {
		$total = 0;
		foreach ( self::merge_ranges( $ranges ) as $r ) {
			$total += ( $r[1] - $r[0] );
		}
		return $total;
	}

	/**
	 * Greedily accept incoming ranges (sorted) until we've added `allowance`
	 * seconds of NEW coverage over what `existing` already had.
	 */
	private static function trim_to_allowance( array $existing, array $incoming, $before_seconds, $allowance ) {
		usort(
			$incoming,
			function ( $a, $b ) {
				return $a[0] <=> $b[0];
			}
		);
		$accepted = [];
		foreach ( $incoming as $r ) {
			$test  = self::merge_ranges( array_merge( $existing, $accepted, [ $r ] ) );
			$added = self::coverage_seconds( $test ) - $before_seconds;
			if ( $added <= $allowance ) {
				$accepted[] = $r;
			}
		}
		return $accepted;
	}
}
