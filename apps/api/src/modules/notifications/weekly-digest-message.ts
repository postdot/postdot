import { weeklyDigestPayloadHasData, type WeeklyDigestPayload } from '@postdot/core'

import {
    digestTextFor,
    weeklyDigestIntlLocale,
    weeklyDigestLocale,
    weeklyDigestNumberingSystem,
    type WeeklyDigestPlural,
    type WeeklyDigestText,
} from './catalogs/digest'

/**
 * The digest's words, rendered once per recipient and channel shape.
 *
 * Email gets a structured model its template lays out with HTML and a plain-text alternative;
 * ntfy, Telegram and mobile push get one compact text that fits their limits. Dates and numbers
 * are written in the reader's own calendar and digits, in the reader's own language (#487).
 */

export interface WeeklyDigestEmailSection {
    readonly title: string
    readonly lines: readonly string[]
}

export interface WeeklyDigestEmailModel {
    readonly heading: string
    readonly range: string
    readonly empty: string | null
    readonly sections: readonly WeeklyDigestEmailSection[]
    readonly action: string
    readonly footer: string
}

export interface WeeklyDigestRenderedMessage {
    readonly title: string
    /** The compact text the short channels send. */
    readonly body: string
    readonly email: WeeklyDigestEmailModel
}

/** Limits that keep the compact text inside Telegram, ntfy and the 900-byte push body. */
const compactChannelLimit = 4
const compactBestLimit = 1
const emailChannelLimit = 8
const compactBodyLimit = 700

interface Formatting {
    number(value: number): string
    date(instant: number): string
    plural(value: number, forms: WeeklyDigestPlural): string
}

function formatting(locale: string | null, timeZone: string): Formatting {
    const key = weeklyDigestIntlLocale(weeklyDigestLocale(locale))
    const numberingSystem = weeklyDigestNumberingSystem(weeklyDigestLocale(locale))
    const numbers = new Intl.NumberFormat(key, { numberingSystem })
    const dates = new Intl.DateTimeFormat(key, {
        day: 'numeric',
        month: 'short',
        numberingSystem,
        timeZone,
    })
    const plurals = new Intl.PluralRules(key)
    return {
        number: value => numbers.format(value),
        date: instant => dates.format(instant),
        plural(value, forms) {
            const category = plurals.select(value)
            const catalogue: Readonly<Record<string, string | undefined>> = { ...forms }
            const template = catalogue[category]
            return (template ?? forms.other).replaceAll('{count}', numbers.format(value))
        },
    }
}

function fill(template: string, values: Readonly<Record<string, string>>): string {
    let result = template
    for (const [key, value] of Object.entries(values)) result = result.replaceAll(`{${key}}`, value)
    return result
}

export function weeklyDigestMessage(input: {
    readonly payload: WeeklyDigestPayload
    readonly locale: string | null
}): WeeklyDigestRenderedMessage {
    const text = digestTextFor(input.locale)
    const payload = input.payload
    const format = formatting(input.locale, payload.timeZone)
    const empty = weeklyDigestPayloadHasData(payload) ? null : text.empty

    const sections: WeeklyDigestEmailSection[] = []
    if (empty === null) {
        const published = publishedSection(text, format, payload)
        if (published.length > 0) sections.push({ title: text.publishedLabel, lines: published })
        sections.push({ title: text.waitingLabel, lines: waitingSection(text, format, payload) })
        sections.push({ title: text.nextLabel, lines: nextSection(text, format, payload) })
        sections.push({ title: text.bestLabel, lines: bestSection(text, format, payload) })
    }

    return {
        title: fill(text.projectTitle, { project: payload.projectName }),
        body: compactBody(text, format, payload, empty),
        email: {
            heading: fill(text.projectTitle, { project: payload.projectName }),
            range: fill(text.dateRange, {
                from: format.date(payload.week.from),
                to: format.date(payload.week.to - 1),
            }),
            empty,
            sections,
            action: text.action,
            footer: text.footer,
        },
    }
}

function publishedSection(
    text: WeeklyDigestText,
    format: Formatting,
    payload: WeeklyDigestPayload
): string[] {
    if (payload.published.total === 0) return []
    const lines = [format.plural(payload.published.total, text.publishedTotal)]
    for (const channel of payload.published.channels.slice(0, emailChannelLimit)) {
        lines.push(
            fill(text.publishedChannel, {
                channel: channel.channelName,
                count: format.number(channel.count),
            })
        )
    }
    return lines
}

function waitingSection(
    text: WeeklyDigestText,
    format: Formatting,
    payload: WeeklyDigestPayload
): string[] {
    const lines: string[] = []
    if (payload.waiting.failed > 0)
        lines.push(format.plural(payload.waiting.failed, text.waitingFailed))
    if (payload.waiting.ambiguous > 0)
        lines.push(format.plural(payload.waiting.ambiguous, text.waitingAmbiguous))
    if (payload.waiting.manualDue > 0)
        lines.push(format.plural(payload.waiting.manualDue, text.waitingManual))
    return lines.length === 0 ? [text.waitingNone] : lines
}

function nextSection(
    text: WeeklyDigestText,
    format: Formatting,
    payload: WeeklyDigestPayload
): string[] {
    const lines: string[] = []
    if (payload.planned.scheduled > 0)
        lines.push(format.plural(payload.planned.scheduled, text.nextScheduled))
    if (payload.planned.toConfirm > 0)
        lines.push(format.plural(payload.planned.toConfirm, text.nextToConfirm))
    return lines.length === 0 ? [text.nextNone] : lines
}

function bestSection(
    text: WeeklyDigestText,
    format: Formatting,
    payload: WeeklyDigestPayload
): string[] {
    if (payload.topPosts.length === 0) return [text.bestNone]
    return payload.topPosts.map(post =>
        fill(text.bestLine, {
            title: post.title,
            metric: format.plural(post.value, text.metrics[post.label]),
        })
    )
}

/**
 * One compact text for ntfy, Telegram and mobile push: the week's shape in as few lines as the
 * reader needs, capped so a long channel list cannot overflow a push body.
 */
function compactBody(
    text: WeeklyDigestText,
    format: Formatting,
    payload: WeeklyDigestPayload,
    empty: string | null
): string {
    if (empty !== null) return empty
    const lines: string[] = []
    /* A quiet publishing week is said once, not drawn as a zero line. */
    if (payload.published.total > 0) {
        lines.push(
            `${text.publishedLabel}${text.labelSeparator}${format.plural(payload.published.total, text.publishedTotal)}`
        )
        for (const channel of payload.published.channels.slice(0, compactChannelLimit)) {
            lines.push(
                fill(text.publishedChannel, {
                    channel: channel.channelName,
                    count: format.number(channel.count),
                })
            )
        }
    }
    lines.push(text.waitingLabel, ...waitingSection(text, format, payload))
    lines.push(text.nextLabel, ...nextSection(text, format, payload))
    for (const post of payload.topPosts.slice(0, compactBestLimit)) {
        lines.push(
            fill(text.bestLine, {
                title: post.title,
                metric: format.plural(post.value, text.metrics[post.label]),
            })
        )
    }
    const body = lines.join('\n')
    return body.length <= compactBodyLimit ? body : `${body.slice(0, compactBodyLimit - 1)}…`
}
