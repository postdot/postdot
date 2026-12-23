import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { requireNonBlank } from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from './client'

/**
 * Links that let a person connect an account to one channel without a Postdot session.
 *
 * The token in the address is the whole capability, so it lives fifteen minutes, only its digest
 * is stored, and it opens nothing but the connection of its own channel. The browser that started
 * the connection is the only one that can finish it.
 */

export const channelConnectionLinkTtlMs = 15 * 60 * 1000
const secretPattern = /^[A-Za-z0-9_-]{43}$/

export interface ChannelConnectionLink {
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    readonly channelId: string
    readonly channelName: string
    readonly providerId: string
    /** What the provider's start needs beyond the channel, such as a server address. */
    readonly input: Readonly<Record<string, unknown>>
    readonly createdByUserId: string
    readonly createdByName: string
    /** How the last try ended; null before the first one. */
    readonly lastOutcome: string | null
    readonly connectedAt: number | null
    readonly expiresAt: number
    readonly createdAt: number
}

interface Row extends Omit<ChannelConnectionLink, 'input'> {
    readonly inputJson: string
}

export function connectionLinkDigest(secret: string): string {
    return createHash('sha256').update(secret, 'utf8').digest('hex')
}

export function createConnectionLinkSecret(): string {
    return randomBytes(32).toString('base64url')
}

const select = `
    select links.id,
           links.project_id as projectId,
           projects.name as projectName,
           links.channel_id as channelId,
           channels.name as channelName,
           links.provider_id as providerId,
           links.input_json as inputJson,
           links.created_by_user_id as createdByUserId,
           users.name as createdByName,
           links.last_outcome as lastOutcome,
           links.connected_at as connectedAt,
           links.expires_at as expiresAt,
           links.created_at as createdAt
    from channel_connection_links as links
    inner join projects on projects.id = links.project_id
    inner join project_channel_contexts as channels
        on channels.project_id = links.project_id and channels.id = links.channel_id
    inner join "user" as users on users.id = links.created_by_user_id
    left join apikey as api_keys on api_keys.id = links.api_key_id
`
/** A link asked for with a key stops with it. */
const usable = `(links.api_key_id is null
        or (api_keys.enabled = 1 and (api_keys.expires_at is null or api_keys.expires_at > ?2)))`

function toLink(row: Row | null): ChannelConnectionLink | null {
    if (row === null) return null
    const { inputJson, ...link } = row
    return { ...link, input: JSON.parse(inputJson) as Record<string, unknown> }
}

export function createChannelConnectionLinkStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number } = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const byId = sql.statement<Row, [string]>(`${select} where links.id = ?1`)
    const byToken = sql.statement<Row, [string, number]>(
        `${select} where links.token_digest = ?1 and ${usable}`
    )
    const openById = sql.statement<Row, [string, number]>(
        `${select} where links.id = ?1 and ${usable}
            and links.connected_at is null and links.expires_at > ?2`
    )
    const byBrowser = sql.statement<Row, [string, number, string]>(
        `${select} where links.id = ?1 and ${usable} and links.browser_digest = ?3`
    )
    const byCallback = sql.statement<Row, [string, number, string, Uint8Array]>(
        `${select}
         inner join oauth_authorization_attempts as attempts on attempts.id = links.attempt_id
         where links.id = ?1 and ${usable} and links.browser_digest = ?3
           and attempts.state_digest = ?4
           and links.connected_at is null and links.expires_at > ?2`
    )
    const knownKey = sql.statement<{ id: string }, [string]>('select id from apikey where id = ?1')
    const removeExpired = sql.statement<void, [number]>(
        'delete from channel_connection_links where expires_at < ?1'
    )
    const insert = sql.statement<
        void,
        [string, string, string, string, string, string, string | null, string, number, number]
    >(`
        insert into channel_connection_links (
            id, project_id, channel_id, provider_id, input_json, created_by_user_id, api_key_id,
            token_digest, expires_at, created_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
    `)
    const bind = sql.statement<void, [string, string]>(`
        update channel_connection_links
        set browser_digest = ?2, attempt_id = null, last_outcome = null
        where id = ?1 and connected_at is null
    `)
    const attachAttempt = sql.statement<void, [string]>(`
        update channel_connection_links
        set attempt_id = (
            select attempts.id from oauth_authorization_attempts as attempts
            where attempts.project_id = channel_connection_links.project_id
              and attempts.channel_id = channel_connection_links.channel_id
              and attempts.provider_id = channel_connection_links.provider_id
              and attempts.status = 'pending'
            order by attempts.created_at desc, attempts.id desc
            limit 1
        )
        where id = ?1 and connected_at is null
    `)
    const settle = sql.statement<void, [string, string, number | null]>(`
        update channel_connection_links
        set last_outcome = ?2, connected_at = ?3
        where id = ?1 and connected_at is null
    `)
    const create = defineTransaction(
        database,
        async (input: {
            readonly projectId: string
            readonly channelId: string
            readonly providerId: string
            readonly input: Readonly<Record<string, unknown>>
            readonly createdByUserId: string
            readonly apiKeyId?: string
        }) => {
            const at = now()
            // A day of history is enough to read how a link ended.
            await removeExpired.run(at - 24 * 60 * 60 * 1000)
            const id = randomUUID()
            const token = createConnectionLinkSecret()
            // An agent signed in with OAuth has no row there; its link still ends in minutes.
            const key = input.apiKeyId === undefined ? null : await knownKey.get(input.apiKeyId)
            await insert.run(
                id,
                input.projectId,
                input.channelId,
                requireNonBlank(input.providerId, 'providerId'),
                JSON.stringify(input.input),
                input.createdByUserId,
                key?.id ?? null,
                connectionLinkDigest(token),
                at + channelConnectionLinkTtlMs,
                at
            )
            return { link: toLink(await byId.get(id))!, token }
        }
    )

    return {
        create: (input: Parameters<typeof create.immediate>[0]) => create.immediate(input),
        /** One link of a channel, however it ended, for whoever asked for it. */
        async get(projectId: string, channelId: string, id: string) {
            const link = toLink(await byId.get(id))
            return link?.projectId === projectId && link.channelId === channelId ? link : null
        },
        async findByToken(token: string) {
            if (!secretPattern.test(token)) return null
            return toLink(await byToken.get(connectionLinkDigest(token), now()))
        },
        /** Still waiting for its account. */
        async findOpen(id: string) {
            return toLink(await openById.get(id, now()))
        },
        async findForBrowser(id: string, browserSecret: string) {
            if (!secretPattern.test(browserSecret)) return null
            return toLink(await byBrowser.get(id, now(), connectionLinkDigest(browserSecret)))
        },
        /** The link whose own connection the provider is answering, in the browser that began it. */
        async findForCallback(id: string, browserSecret: string, stateDigest: Uint8Array) {
            if (!secretPattern.test(browserSecret)) return null
            return toLink(
                await byCallback.get(id, now(), connectionLinkDigest(browserSecret), stateDigest)
            )
        },
        async bindBrowser(id: string, browserSecret: string) {
            await bind.run(id, connectionLinkDigest(browserSecret))
        },
        /** Remembers which authorization the link began, so no other one can finish through it. */
        async rememberAttempt(id: string) {
            await attachAttempt.run(id)
        },
        async settle(id: string, outcome: string) {
            await settle.run(id, outcome, outcome === 'connected' ? now() : null)
        },
    }
}

export type ChannelConnectionLinkStore = ReturnType<typeof createChannelConnectionLinkStore>
