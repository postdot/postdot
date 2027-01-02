import { formatAssistantLocalTime } from '@postdot/core'
import type { PermissionFamily } from '@postdot/core/assistant-permissions'
import type { DotPublicationFact } from '@postdot/db'

import { plain, shorten } from './text'

/** What the server saw happen, written as facts. No model takes part. */

interface EventBase {
    /** Unique: the same event is kept once. */
    readonly id: string
    readonly at: number
    readonly projectId: string | null
    /** What it is about; a later event about the same thing takes its place. */
    readonly subject: string
}

/** A decision of the person on what a dot asked. Publications are read from the journal instead. */
export type DotServerEvent = EventBase &
    (
        | {
              readonly type: 'card_accepted' | 'card_refused'
              /** What the card offered, in a few words: "a post for Mastodon". */
              readonly what: string
              readonly text?: string
              readonly reason?: string
          }
        | {
              /** The draft of a card they had refused is among their drafts again. */
              readonly type: 'draft_taken_back'
              readonly text?: string
              readonly publicationId: string
          }
        | {
              readonly type: 'permission_given' | 'permission_withdrawn'
              readonly family: PermissionFamily
          }
    )

const families: Record<PermissionFamily, string> = {
    write: 'write drafts',
    plan: 'plan posts',
    publish: 'publish',
    reply: 'reply in public',
    delete: 'delete',
    spend: 'spend',
}

const quoted = (text: string | null | undefined, length: number) =>
    text === null || text === undefined || text.trim() === ''
        ? ''
        : ` “${shorten(plain(text), length)}”`

export function statementOfEvent(event: DotServerEvent): string {
    switch (event.type) {
        case 'card_accepted':
            return `They accepted ${shorten(plain(event.what), 60)}:${quoted(event.text, 100)}`.replace(
                /:$/,
                ''
            )
        case 'card_refused': {
            const reason = quoted(event.reason, 120)
            return `They refused ${shorten(plain(event.what), 60)}${quoted(
                event.text,
                70
            )}${reason === '' ? ', without a reason' : `. Their reason:${reason}`}`
        }
        case 'draft_taken_back':
            return `They changed their mind and took back the draft they had refused${quoted(
                event.text,
                70
            )}: it is among their drafts, not scheduled, publication ${event.publicationId}. Schedule that one, never write it again.`
        case 'permission_given':
            return `They let you ${families[event.family]} without asking.`
        case 'permission_withdrawn':
            return `They took back the permission to ${families[event.family]} without asking.`
    }
}

export function publicationStatement(fact: DotPublicationFact, timeZone: string): string {
    const post = `the post${quoted(fact.excerpt, 100)}`
    const on = fact.channelName === null ? '' : ` on ${shorten(plain(fact.channelName), 60)}`
    switch (fact.action) {
        case 'published':
            return `Published${on}: ${post}.`
        case 'moved':
            return `Moved${on}${
                fact.scheduledAt === null
                    ? ''
                    : ` to ${formatAssistantLocalTime(fact.scheduledAt, timeZone)}`
            }: ${post}.`
        case 'replaced':
            return `Moved to another channel, no longer${on || ' there'}: ${post}.`
        case 'withdrawn':
            return `Withdrawn before it was public${on}: ${post}.`
        case 'removed':
            return `Taken down${on} after it was public: ${post}.`
    }
}
