// cspell:ignore bdi
import { describe, expect, it } from 'bun:test'

import type { SendMailOptions } from 'nodemailer'

import { createEmailChannelAdapter } from './channels/email-adapter'
import {
    personalNotificationActionLabel,
    personalNotificationText,
    type ProjectedNotificationKind,
} from './messages'

const url = 'https://postdot.example.test/dashboard/projects/p1/publications/pub1'

/**
 * A personal alert is written in its reader's language from the first word to the button and
 * the footer. These are the languages where a stray English string is most visible, because
 * the rest of the mail runs right to left.
 */
const locales = ['ar', 'fa', 'ur'] as const

const kinds: readonly ProjectedNotificationKind[] = [
    'approval_waiting',
    'publication_failed',
    'manual_due',
    'client_review_decided',
]

/** The words a reader sees: tags, comments, entities and links carry no reading. */
function visibleText(markup: string): string {
    return markup
        .replaceAll(/<!--[\s\S]*?-->/g, ' ')
        .replaceAll(/<[^>]+>/g, ' ')
        .replaceAll(/&[a-zA-Z#0-9]+;/g, ' ')
        .replaceAll(/https?:\/\/\S+/g, ' ')
}

async function renderAlert(input: {
    readonly locale: (typeof locales)[number]
    readonly kind: ProjectedNotificationKind
}): Promise<{ html: string; text: string }> {
    const sent: SendMailOptions[] = []
    const adapter = createEmailChannelAdapter({
        id: 'email',
        getSmtp: () => ({
            host: 'smtp.example.test',
            port: 25,
            secure: false,
            from: 'alerts@example.test',
        }),
        transport: {
            async sendMail(message: SendMailOptions) {
                sent.push(message)
                return { accepted: ['reader@example.test'] }
            },
        },
    })
    const copy = personalNotificationText({
        locale: input.locale,
        kind: input.kind,
        postTitle: 'صباح المرفأ',
        channelName: 'بلوسكاي',
        reviewer: 'كاميل رو',
        decision: input.kind === 'client_review_decided' ? 'changes_requested' : null,
    })
    const outcome = await adapter.send({
        configuration: {},
        secret: null,
        message: {
            title: copy.title,
            body: copy.body,
            bodySegments: copy.segments,
            actionLabel: personalNotificationActionLabel(input.locale),
            url,
            severity: 'warning',
            kind: input.kind,
            eventId: 'event-1',
            lang: input.locale,
            dir: 'rtl',
        },
        resolveEmail: async () => 'reader@example.test',
        http: {
            async postText() {
                throw new Error('the e-mail channel does not use HTTP')
            },
            async postJson() {
                throw new Error('the e-mail channel does not use HTTP')
            },
        },
    })
    expect(outcome).toEqual({ type: 'published' })
    const message = sent[0]
    if (message === undefined) throw new Error('the e-mail channel sent nothing')
    return { html: String(message.html), text: String(message.text) }
}

describe('personal alert e-mail', () => {
    for (const locale of locales) {
        for (const kind of kinds) {
            it(`writes the whole ${kind} alert in ${locale}, button and footer included`, async () => {
                const rendered = await renderAlert({ locale, kind })
                const label = personalNotificationActionLabel(locale)

                expect(rendered.html).toContain(label)
                expect(rendered.text).toContain(label)

                // The brand is the one word a reader sees in Latin letters.
                for (const body of [rendered.html, rendered.text]) {
                    const words = visibleText(body).match(/[A-Za-z][A-Za-z'-]*/g) ?? []
                    expect(words.filter(word => word !== 'Postdot')).toEqual([])
                }
            })
        }
    }

    it('isolates the reader’s own words from the right-to-left sentence around them', async () => {
        const rendered = await renderAlert({
            locale: 'ar',
            kind: 'client_review_decided',
        })

        expect(rendered.html).toContain('<bdi>كاميل رو</bdi>')
        expect(rendered.html).toContain('<bdi>صباح المرفأ</bdi>')
    })
})
