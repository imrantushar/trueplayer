import {
    __ as wp__,
    _x as wp_x,
    _n as wp_n,
    _nx as wp_nx,
    sprintf as wpSprintf,
} from '@wordpress/i18n';

const TEXT_DOMAIN = 'trueplayer';

/**
 * Basic translation.
 */
export const __ = (text) => (
    wp__(text, TEXT_DOMAIN)
);

/**
 * Translation with context.
 */
export const _x = (text, context) => (
    wp_x(text, context, TEXT_DOMAIN)
);

/**
 * Singular / plural translation.
 */
export const _n = (single, plural, number) => (
    wp_n(single, plural, number, TEXT_DOMAIN)
);

/**
 * Singular / plural translation with context.
 */
export const _nx = (
    single,
    plural,
    number,
    context
) => (
    wp_nx(
        single,
        plural,
        number,
        context,
        TEXT_DOMAIN
    )
);

/**
 * sprintf formatting only.
 *
 * Use when the string has already been translated.
 */
export const sprintf = (format, ...args) => (
    wpSprintf(format, ...args)
);

// Keep the msgid inside __() / _n() and format with sprintf(): `wp i18n make-pot`
// only recognises those function names, so a combined "translate + format"
// helper hides its strings from translators.
