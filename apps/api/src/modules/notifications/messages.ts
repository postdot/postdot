import type { ConnectionAttentionKind, PersonalNotificationEventKind } from '@postdot/core'

import { catalogAr } from './catalogs/ar'
import { catalogDe } from './catalogs/de'
import { catalogEn } from './catalogs/en'
import { catalogEs } from './catalogs/es'
import { catalogFa } from './catalogs/fa'
import { catalogFr } from './catalogs/fr'
import { catalogHi } from './catalogs/hi'
import { catalogId } from './catalogs/id'
import { catalogIt } from './catalogs/it'
import { catalogJa } from './catalogs/ja'
import { catalogKo } from './catalogs/ko'
import { catalogNl } from './catalogs/nl'
import { catalogPl } from './catalogs/pl'
import { catalogPt } from './catalogs/pt'
import { catalogPortugalPortuguese } from './catalogs/ptPt'
import { catalogRu } from './catalogs/ru'
import { catalogTh } from './catalogs/th'
import { catalogTr } from './catalogs/tr'
import { catalogUr } from './catalogs/ur'
import { catalogVi } from './catalogs/vi'
import { catalogZh } from './catalogs/zh'

export interface KindText {
    readonly title: string
    readonly body: string
    readonly genericBody: string
}

/** A client review decision reads as the verdict the reviewer chose. */
export interface ReviewDecisionText {
    readonly approved: KindText
    readonly changesRequested: KindText
}

/** A connection alert reads as the repair it needs: a new grant, or calls that keep failing. */
export interface ConnectionAttentionText {
    readonly reconnect: KindText
    readonly failing: KindText
}

/**
 * A run of a body line. User content (a post title, a reviewer's name) is isolated so a
 * Latin word inside a right-to-left sentence keeps the sentence's order.
 */
export interface BodySegment {
    readonly text: string
    readonly isolate: boolean
}

export interface LocaleText {
    /** The personal alert's button, in the reader's language. */
    readonly actionLabel: string
    readonly approval_waiting: KindText
    readonly publication_failed: KindText
    /** A failure of its own: nothing went wrong, the time had passed. */
    readonly publication_late: KindText
    readonly manual_due: KindText
    readonly client_review_decided: ReviewDecisionText
    readonly post_comment_mention: KindText
    readonly connection_needs_attention: ConnectionAttentionText
    readonly post_assigned: KindText
    readonly test: { readonly title: string; readonly body: string }
}

const catalog: Readonly<Record<string, LocaleText>> = {
    en: catalogEn,
    de: catalogDe,
    fr: catalogFr,
    es: catalogEs,
    it: catalogIt,
    pt: catalogPt,
    'pt-pt': catalogPortugalPortuguese,
    nl: catalogNl,
    pl: catalogPl,
    ru: catalogRu,
    tr: catalogTr,
    ja: catalogJa,
    zh: catalogZh,
    ko: catalogKo,
    id: catalogId,
    vi: catalogVi,
    th: catalogTh,
    hi: catalogHi,
    ar: catalogAr,
    fa: catalogFa,
    ur: catalogUr,
}

/** Every projected event kind; the weekly digest is scheduled, so it has its own words. */
export type ProjectedNotificationKind = Exclude<PersonalNotificationEventKind, 'weekly_digest'>

/** The words of a personal alert: the whole body, and the runs it is made of. */
export interface PersonalNotificationCopy {
    readonly title: string
    readonly body: string
    readonly segments: readonly BodySegment[]
}

export function personalNotificationText(input: {
    readonly locale: string | null
    readonly kind: ProjectedNotificationKind
    readonly postTitle: string | null
    readonly channelName: string | null
    /** The reviewer's name a client decision carries. */
    readonly reviewer?: string | null
    readonly decision?: 'approved' | 'changes_requested' | null
    readonly attention?: ConnectionAttentionKind | null
    readonly late?: boolean
}): PersonalNotificationCopy {
    const text = catalog[input.locale ?? 'en'] ?? catalog.en!
    const values = {
        post: input.postTitle,
        channel: input.channelName,
        reviewer: input.reviewer ?? null,
    }
    if (input.kind === 'connection_needs_attention') {
        const attention = text.connection_needs_attention
        const kind = input.attention === 'failing' ? attention.failing : attention.reconnect
        return { title: kind.title, ...fillKindText(kind, values) }
    }
    if (input.kind === 'client_review_decided') {
        // The projection only creates this kind from a decision, so the verdict is one of two.
        const decision = text.client_review_decided
        const kind =
            input.decision === 'changes_requested' ? decision.changesRequested : decision.approved
        return { title: kind.title, ...fillKindText(kind, values) }
    }
    const kind =
        input.kind === 'publication_failed' && input.late === true
            ? text.publication_late
            : text[input.kind]
    return { title: kind.title, ...fillKindText(kind, values) }
}

/** The button of a personal alert, in the reader's language. */
export function personalNotificationActionLabel(locale: string | null): string {
    return (catalog[locale ?? 'en'] ?? catalog.en!).actionLabel
}

const placeholder = /\{(post|channel|reviewer)\}/g

/**
 * The body with its placeholders filled, or the kind's generic line when one is missing.
 * Each filled value is its own isolated run; the runs spell the body back.
 */
function fillKindText(
    kind: KindText,
    values: {
        readonly post: string | null
        readonly channel: string | null
        readonly reviewer: string | null
    }
): { readonly body: string; readonly segments: readonly BodySegment[] } {
    const filled = { post: values.post, channel: values.channel, reviewer: values.reviewer }
    const segments: BodySegment[] = []
    let cursor = 0
    for (const match of kind.body.matchAll(placeholder)) {
        const value = filled[match[1] as keyof typeof filled]
        if (value === null)
            return {
                body: kind.genericBody,
                segments: [{ text: kind.genericBody, isolate: false }],
            }
        const index = match.index ?? 0
        if (index > cursor) segments.push({ text: kind.body.slice(cursor, index), isolate: false })
        segments.push({ text: value, isolate: true })
        cursor = index + match[0].length
    }
    if (cursor < kind.body.length) {
        segments.push({ text: kind.body.slice(cursor), isolate: false })
    }
    return { body: segments.map(segment => segment.text).join(''), segments }
}

export function personalNotificationTestText(locale: string | null): {
    readonly title: string
    readonly body: string
} {
    return (catalog[locale ?? 'en'] ?? catalog.en!).test
}
