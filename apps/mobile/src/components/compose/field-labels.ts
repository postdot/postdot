import type {
    TargetEditorField,
    TargetEditorPrimitive,
    TargetFieldIssue,
    TargetPollDurationUnit,
} from '@postdot/core'

import { formatLocaleNumber } from '../../lib/dates'
import type { MobileLocale } from '../../lib/i18n'
import { languageOptions } from '../../lib/pickers'
import {
    studioKey,
    type StudioMessageKey,
    type StudioMessageParams,
} from '../../lib/studio-messages'

type Say = (key: StudioMessageKey, params?: StudioMessageParams) => string

/**
 * Localized labels keyed by JSON Pointer (never by a platform list), so built-in
 * profiles read in the person's language while custom profiles keep their own titles.
 */
const FIELD_LABEL_KEYS: Readonly<Record<string, StudioMessageKey>> = {
    '/visibility': studioKey('mastodon_field_visibility'),
    '/sensitive': studioKey('mastodon_field_sensitive'),
    '/spoilerText': studioKey('mastodon_field_content_warning'),
    '/language': studioKey('profile_field_language'),
    '/quoteUrl': studioKey('quote_target'),
    '/quoteApprovalPolicy': studioKey('quote_approval_policy'),
    '/cw': studioKey('misskey_field_cw_label'),
    '/localOnly': studioKey('misskey_field_local_only_label'),
    '/poll': studioKey('poll_title'),
    '/external': studioKey('bluesky_link_card'),
    '/external/uri': studioKey('bluesky_link_card_url'),
    '/external/title': studioKey('publication_new_post_title'),
    '/external/description': studioKey('bluesky_link_card_description'),
    '/categoryId': studioKey('youtube_video_category'),
    '/privacy': studioKey('youtube_video_visibility'),
    '/madeForKids': studioKey('youtube_video_made_for_kids'),
    '/containsSyntheticMedia': studioKey('youtube_video_synthetic'),
    '/notifySubscribers': studioKey('youtube_video_notify'),
    '/agreeToYouTubeUploadTerms': studioKey('youtube_consent_label'),
    '/privacyLevel': studioKey('tiktok_field_privacy'),
    '/disableComment': studioKey('tiktok_field_disable_comment'),
    '/disableDuet': studioKey('tiktok_field_disable_duet_label'),
    '/disableStitch': studioKey('tiktok_field_disable_stitch_label'),
    '/brandContentToggle': studioKey('tiktok_field_brand_content'),
    '/brandOrganicToggle': studioKey('tiktok_field_brand_organic_label'),
    '/isAigc': studioKey('tiktok_field_is_aigc_label'),
    '/isAiGenerated': studioKey('tiktok_field_is_aigc_label'),
    '/madeWithAi': studioKey('tiktok_field_is_aigc_label'),
    '/tags': studioKey('devto_field_tags'),
    '/description': studioKey('devto_field_description'),
    '/series': studioKey('devto_field_series'),
    '/canonical_url': studioKey('devto_field_canonical_url'),
    '/ai_disclosure_level': studioKey('devto_field_ai_disclosure'),
    '/published': studioKey('devto_field_published'),
    '/organization_id': studioKey('devto_field_organization'),
    '/custom_excerpt': studioKey('ghost_field_excerpt_label'),
    '/status': studioKey('ghost_field_status'),
    '/subtitle': studioKey('hashnode_field_subtitle_label'),
    '/original_article_url': studioKey('hashnode_field_original_url_label'),
    '/publish_status': studioKey('medium_field_publish_status_label'),
    '/notify_followers': studioKey('medium_field_notify_followers_label'),
    '/link': studioKey('pinterest_field_link'),
    '/alt_text': studioKey('pinterest_field_alt_text'),
    '/url': studioKey('reddit_field_url_label'),
    '/flairId': studioKey('reddit_field_flair_id_label'),
    '/nsfw': studioKey('reddit_field_nsfw_label'),
    '/spoiler': studioKey('reddit_field_spoiler_label'),
    '/unfurlLinks': studioKey('slack_field_unfurl_links_label'),
    '/excerpt': studioKey('wordpress_field_excerpt_label'),
}

const OPTION_LABEL_KEYS: Readonly<Record<string, Readonly<Record<string, StudioMessageKey>>>> = {
    '/visibility': {
        public: studioKey('mastodon_visibility_public'),
        unlisted: studioKey('mastodon_visibility_unlisted'),
        private: studioKey('mastodon_visibility_private'),
        direct: studioKey('mastodon_visibility_direct'),
        home: studioKey('misskey_visibility_home'),
        followers: studioKey('misskey_visibility_followers'),
    },
    '/quoteApprovalPolicy': {
        public: studioKey('quote_policy_public'),
        followers: studioKey('quote_policy_followers'),
        nobody: studioKey('quote_policy_nobody'),
    },
    '/categoryId': {
        '1': studioKey('youtube_category_film'),
        '2': studioKey('youtube_category_autos'),
        '10': studioKey('youtube_category_music'),
        '15': studioKey('youtube_category_pets'),
        '17': studioKey('youtube_category_sports'),
        '19': studioKey('youtube_category_travel'),
        '20': studioKey('youtube_category_gaming'),
        '22': studioKey('youtube_category_people'),
        '23': studioKey('youtube_category_comedy'),
        '24': studioKey('youtube_category_entertainment'),
        '25': studioKey('youtube_category_news'),
        '26': studioKey('youtube_category_howto'),
        '27': studioKey('youtube_category_education'),
        '28': studioKey('youtube_category_science'),
        '29': studioKey('youtube_category_nonprofits'),
    },
    '/privacy': {
        private: studioKey('youtube_private'),
        unlisted: studioKey('youtube_unlisted'),
        public: studioKey('youtube_public'),
    },
    '/privacyLevel': {
        PUBLIC_TO_EVERYONE: studioKey('tiktok_privacy_public_label'),
        MUTUAL_FOLLOW_FRIENDS: studioKey('tiktok_privacy_mutual_label'),
        FOLLOWER_OF_CREATOR: studioKey('tiktok_privacy_follower_label'),
        SELF_ONLY: studioKey('tiktok_privacy_self_label'),
    },
    '/ai_disclosure_level': {
        not_disclosed: studioKey('devto_ai_not_disclosed'),
        no_ai: studioKey('devto_ai_no_ai'),
        some_ai: studioKey('devto_ai_some_ai'),
        fully_autonomous: studioKey('devto_ai_fully_autonomous'),
    },
    '/status': {
        draft: studioKey('ghost_status_draft'),
        published: studioKey('ghost_status_published'),
        publish: studioKey('wordpress_status_publish'),
    },
}

const SEMANTIC_LABEL_KEYS: Readonly<Record<string, StudioMessageKey>> = {
    primary_text: studioKey('profile_field_body'),
    headline: studioKey('profile_field_headline'),
    language: studioKey('profile_field_language'),
    ordered_media: studioKey('profile_field_media'),
}

/** Localized label for a field on a built-in profile, or the schema's own title otherwise. */
export function fieldLabelFor(field: TargetEditorField, builtIn: boolean, say: Say): string {
    if (!builtIn) return field.label
    const byPath = FIELD_LABEL_KEYS[field.path]
    if (byPath !== undefined) return say(byPath)
    const bySemantic = SEMANTIC_LABEL_KEYS[field.semantic]
    if (bySemantic !== undefined) return say(bySemantic)
    return field.label
}

/** Localized label for one enum option value. */
export function enumOptionLabelFor(
    field: TargetEditorField,
    value: TargetEditorPrimitive,
    say: Say
): string {
    if (field.optionLabels?.[String(value)] !== undefined) {
        return field.optionLabels[String(value)]!
    }
    const key = OPTION_LABEL_KEYS[field.path]?.[String(value)]
    if (key !== undefined) return say(key)
    if (value === null) return say('editor_target_null')
    if (typeof value === 'boolean') {
        return value ? say('editor_target_yes') : say('editor_target_no')
    }
    return String(value)
}

/** Human-readable description and constraint summary for a field, matching Studio. */
export function fieldConstraintHint(
    field: TargetEditorField,
    locale: MobileLocale,
    say: Say
): string | undefined {
    const parts: string[] = []
    if (field.description) parts.push(field.description)
    if (
        field.maxWeightedLength === null &&
        (field.minLength !== null || field.maxLength !== null)
    ) {
        if (field.minLength !== null && field.maxLength !== null) {
            parts.push(
                say('editor_constraint_characters_range', {
                    min: formatLocaleNumber(locale, field.minLength),
                    max: formatLocaleNumber(locale, field.maxLength),
                })
            )
        } else if (field.maxLength !== null) {
            parts.push(
                say('editor_constraint_up_to_characters', {
                    count: formatLocaleNumber(locale, field.maxLength),
                })
            )
        } else if (field.minLength !== null) {
            parts.push(
                say('editor_constraint_at_least_characters', {
                    count: formatLocaleNumber(locale, field.minLength),
                })
            )
        }
    }
    if (field.kind === 'string-list') {
        if (field.minItems !== null && field.maxItems !== null) {
            parts.push(
                say('editor_constraint_values_range', {
                    min: formatLocaleNumber(locale, field.minItems),
                    max: formatLocaleNumber(locale, field.maxItems),
                })
            )
        } else if (field.maxItems !== null) {
            parts.push(
                say('editor_constraint_up_to_values', {
                    count: formatLocaleNumber(locale, field.maxItems),
                })
            )
        } else if (field.minItems !== null) {
            parts.push(
                say('editor_constraint_at_least_values', {
                    count: formatLocaleNumber(locale, field.minItems),
                })
            )
        }
    }
    if (field.kind === 'number') {
        if (field.minimum !== null && field.maximum !== null) {
            parts.push(
                say('editor_constraint_between', {
                    min: formatLocaleNumber(locale, field.minimum),
                    max: formatLocaleNumber(locale, field.maximum),
                })
            )
        } else if (field.minimum !== null) {
            parts.push(
                say('editor_constraint_at_least', {
                    count: formatLocaleNumber(locale, field.minimum),
                })
            )
        } else if (field.maximum !== null) {
            parts.push(
                say('editor_constraint_at_most', {
                    count: formatLocaleNumber(locale, field.maximum),
                })
            )
        }
        if (field.multipleOf !== null) {
            parts.push(
                say('editor_constraint_increments', {
                    count: formatLocaleNumber(locale, field.multipleOf),
                })
            )
        }
    }
    const text = parts.join(', ')
    return text.length > 0 ? text : undefined
}

/** Localized error sentence for one field validation issue. */
export function fieldErrorText(
    field: TargetEditorField,
    issue: TargetFieldIssue | undefined,
    builtIn: boolean,
    locale: MobileLocale,
    say: Say
): string | undefined {
    if (issue === undefined) return undefined
    const label = fieldLabelFor(field, builtIn, say)
    if (issue.missingRequired || issue.code === 'schema.required') {
        return say('editor_field_required', { field: label })
    }
    if (issue.code === 'schema.minLength' && field.minLength !== null) {
        return say('editor_field_min_length', {
            count: formatLocaleNumber(locale, field.minLength),
        })
    }
    if (issue.code === 'schema.maxLength' && field.maxLength !== null) {
        return say('editor_field_max_length', {
            count: formatLocaleNumber(locale, field.maxLength),
        })
    }
    if (issue.code === 'schema.minItems' && field.minItems !== null) {
        return say('editor_field_min_items', { count: field.minItems })
    }
    if (issue.code === 'schema.maxItems' && field.maxItems !== null) {
        return say('editor_field_max_items', { count: field.maxItems })
    }
    if (issue.code === 'schema.minimum' && field.minimum !== null) {
        return say('editor_field_minimum', { count: formatLocaleNumber(locale, field.minimum) })
    }
    if (issue.code === 'poll.media_conflict') return say('poll_no_media')
    if (issue.code.startsWith('poll.')) {
        if (field.pollSpec?.questionKey !== null) return say('discord_poll_invalid')
        if (field.pollSpec?.durationUnit === 'milliseconds') return say('misskey_poll_invalid')
        if (field.pollSpec?.durationRequired === false) return say('telegram_poll_invalid')
        return say('poll_invalid')
    }
    if (issue.code === 'quote.url_invalid') return say('quote_target_hint')
    return say('editor_field_invalid')
}

/**
 * The same problem said away from its field: under the message, "Check this
 * value." points at nothing, so the field's name comes first unless it is
 * already in the sentence.
 */
export function namedFieldErrorText(
    ...args: Parameters<typeof fieldErrorText>
): string | undefined {
    const [field, , builtIn, , say] = args
    const detail = fieldErrorText(...args)
    if (detail === undefined) return undefined
    const label = fieldLabelFor(field, builtIn, say)
    return detail.includes(label) ? detail : `${label}: ${detail}`
}

/** Format a poll duration in seconds, milliseconds or hours using Studio's own words. */
export function formatPollDuration(
    value: number,
    unit: TargetPollDurationUnit,
    locale: MobileLocale,
    say: Say
): string {
    if (unit === 'hours') {
        if (value === 24) return say('poll_one_day')
        if (value === 1) return say('poll_one_hour')
        if (value % 24 === 0) {
            return say('poll_days', { count: formatLocaleNumber(locale, value / 24) })
        }
        return say('poll_hours', { count: formatLocaleNumber(locale, value) })
    }
    const seconds = unit === 'milliseconds' ? Math.round(value / 1000) : value
    if (seconds === 86400) return say('poll_one_day')
    if (seconds === 3600) return say('poll_one_hour')
    if (seconds % 86400 === 0) {
        return say('poll_days', { count: formatLocaleNumber(locale, seconds / 86400) })
    }
    if (seconds % 3600 === 0) {
        return say('poll_hours', { count: formatLocaleNumber(locale, seconds / 3600) })
    }
    if (seconds % 60 === 0) {
        return say('poll_minutes', { count: formatLocaleNumber(locale, seconds / 60) })
    }
    return say('poll_seconds', { count: formatLocaleNumber(locale, seconds) })
}

const KNOWN_LANGUAGE_LABELS: ReadonlyMap<string, string> = new Map(
    languageOptions.map(option => [option.value, option.label] as const)
)

export interface ContentLanguageChoice {
    readonly tag: string
    readonly label: string
}

/** Readable native name for a BCP 47 tag, or the raw tag when unknown. */
export function contentLanguageLabel(tag: string, _uiLocale: string): string {
    return KNOWN_LANGUAGE_LABELS.get(tag) ?? tag
}

/** Content language menu choices, preserving any custom tag already on the post. */
export function contentLanguageChoices(
    uiLocale: string,
    current?: string
): readonly ContentLanguageChoice[] {
    const tags = new Set<string>(KNOWN_LANGUAGE_LABELS.keys())
    if (current && current.trim() !== '') tags.add(current.trim())
    return [...tags]
        .map(tag => ({ tag, label: contentLanguageLabel(tag, uiLocale) }))
        .sort((left, right) => left.label.localeCompare(right.label))
}
