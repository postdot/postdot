import { expect, test } from 'bun:test'

import { renderToStaticMarkup } from 'react-dom/server'

import type { api } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { NotificationEventsGrid, TestOutcomeLine } from './personal-notifications-page'

type Settings = Awaited<ReturnType<typeof api.getPersonalNotificationSettings>>
type ChannelSettings = Settings['channels'][number]

const channel = (
    id: string,
    configured: boolean,
    configuration: Record<string, string> = {}
): ChannelSettings => ({
    channel: id,
    configured,
    configuration,
    secretSet: configured,
    lastDeliveryState: null,
})

const eventKinds = [
    'approval_waiting',
    'publication_failed',
    'manual_due',
    'client_review_decided',
    'post_comment_mention',
    'connection_needs_attention',
    'post_assigned',
    'weekly_digest',
] as const

function settings(channels: readonly ChannelSettings[], digestEnabled = false): Settings {
    return {
        channels: [...channels],
        preferences: eventKinds.flatMap(eventKind =>
            channels.map(item => ({
                eventKind,
                channel: item.channel,
                enabled: digestEnabled && eventKind === 'weekly_digest',
            }))
        ),
        email: { address: 'avery@example.test', verified: true, available: true },
        language: 'en',
        digest: {
            schedule: { weekday: 1, hour: 9, timeZone: 'Europe/Paris' },
            chosen: true,
            nextRunAt: Date.UTC(2026, 11, 21, 8),
        },
    }
}

function render(value: Settings) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <NotificationEventsGrid settings={value} onChanged={() => undefined} />
        </LanguageProvider>
    )
}

/** The names the table offers a switch for. The page draws a wide and a narrow layout, so the
 * distinct set is the answer a person sees in one of them. */
function switchLabels(html: string) {
    return new Set(
        [...html.matchAll(/role="switch"[^>]*aria-label="([^"]+)"/g)].map(match => match[1]!)
    )
}

/**
 * The digest is one event among the others, and it is the only one that needs a time: once it is
 * on, the day, the hour and the member's own zone appear under the table, with the next run named
 * in the same shape every other instant in Studio uses (ADR-103 §7).
 */
test('the weekly digest is one more event, off until it is turned on', () => {
    const off = render(
        settings([channel('email', true), channel('ntfy', true, { topic: 'alerts' })])
    )
    expect(off).toContain(m.personal_notifications_digest_label())
    expect(off).not.toContain(m.personal_notifications_digest_next({ when: 'x' }).split('x')[0]!)

    const on = render(settings([channel('email', true)], true))
    expect(on).toContain(m.personal_notifications_digest_day())
    expect(on).toContain(m.personal_notifications_digest_hour())
    expect(on).toContain(m.personal_notifications_digest_zone())
    // The next run is named by the one instant formatter, not by a shape of its own.
    expect(on).toContain(
        m.personal_notifications_digest_next({
            when: formatDateTime(Date.UTC(2026, 11, 21, 8), 'Europe/Paris', 'en'),
        })
    )
    expect(on).toContain(m.personal_notifications_digest_title())
    expect(on).toContain(m.personal_notifications_digest_description())
})

/**
 * QA2A-14, QA2B-14: a channel that is not set up used to render a disabled grey switch in every
 * event row, and its explanation was suppressed by an inverted tooltip, so the table offered
 * nine identical dead marks. What a person can act on is the only thing switchable, and the
 * table says nothing extra about the others: their own rows already name them.
 */
test('a channel that is not set up offers nothing to switch and is not summarized again', () => {
    const html = render(
        settings([
            channel('email', false),
            channel('ntfy', false),
            channel('telegram', true, { chatId: '42' }),
        ])
    )
    const labels = [...switchLabels(html)]

    expect(labels).toHaveLength(eventKinds.length)
    expect(labels.every(label => label.includes(m.personal_notifications_channel_telegram()))).toBe(
        true
    )
    // The retired notice: it repeated the `Not set up` rows above the table.
    expect(html).not.toContain(m.personal_notifications_events_empty())
    expect(html).not.toContain(m.personal_notifications_not_set_up_label())
})

test('a set up channel keeps a working switch for every event that can alert', () => {
    const html = render(
        settings([
            channel('email', false),
            channel('ntfy', true, { serverUrl: 'https://ntfy.sh', topic: 'alerts' }),
        ])
    )
    const offered = /<span[^>]*role="switch"[^>]*>/.exec(html)?.[0] ?? ''

    expect(switchLabels(html).size).toBe(eventKinds.length)
    // The dead-dot regression: the control offered here is live, so it takes focus and answers.
    expect(offered).toContain('tabindex="0"')
    expect(offered).not.toContain('aria-disabled="true"')
    expect(html).not.toContain(m.personal_notifications_events_empty())
})

/**
 * The empty state used to be a boxed notice listing every channel that was not set up, under a
 * heading with no events below it: chrome repeating the rows. With nothing set up, one plain
 * muted sentence says how to get a table, and it carries no icon or container of its own.
 */
test('nothing set up is one plain muted line, not a boxed notice', () => {
    const html = render(
        settings([channel('email', false), channel('ntfy', false), channel('telegram', false)])
    )

    expect(switchLabels(html).size).toBe(0)
    expect(html).toContain(m.personal_notifications_events_empty())
    expect(html).not.toContain('<svg')
    expect(html).toContain('text-muted-foreground')
    expect(html).not.toContain('role="status"')
})

test('nothing is explained away when every channel is set up', () => {
    const html = render(
        settings([
            channel('email', true),
            channel('ntfy', true, { serverUrl: 'https://ntfy.sh', topic: 'alerts' }),
        ])
    )

    expect(switchLabels(html).size).toBe(eventKinds.length * 2)
    expect(html).not.toContain('Not set up yet')
})

function result(outcome: Parameters<typeof TestOutcomeLine>[0]['outcome']) {
    return renderToStaticMarkup(
        <LanguageProvider>
            <TestOutcomeLine outcome={outcome} />
        </LanguageProvider>
    )
}

/**
 * QA2A-16: "Test sent." in quiet grey, next to a row still reading "Not set up", proved nothing.
 * A sent test now names where it went, what to do if nothing arrived, and what is still unsaved.
 */
test('a sent test says where it went and what to do if nothing arrived', () => {
    const html = result({ kind: 'sent', target: 'ntfy.sh / alerts', stored: false })

    expect(html).toContain(
        m.personal_notifications_test_proven_message({ where: 'ntfy.sh / alerts' })
    )
    expect(html).toContain(m.personal_notifications_test_next_hint())
    expect(html).toContain(m.personal_notifications_test_unsaved())
    expect(result({ kind: 'sent', target: 'ntfy.sh / alerts', stored: true })).not.toContain(
        m.personal_notifications_test_unsaved()
    )
})

test('a refused test reads as a sentence, with the server report only behind its disclosure', () => {
    const html = result({
        kind: 'refused',
        message: m.personal_notifications_test_failed(),
        detail: 'Test failed for ntfy. Custom HTTP endpoint is outside the policy',
    })

    expect(html).toContain(m.personal_notifications_test_failed())
    expect(html).toContain(m.api_error_details_summary())
    expect(html).toContain('role="alert"')
})
