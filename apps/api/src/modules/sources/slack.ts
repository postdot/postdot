// cspell:words mpim
import type { ProjectSourceLimits } from '@postdot/core'
import type { ProjectServiceStore } from '@postdot/db'

import {
    createAccess,
    serviceNetwork,
    ServiceError,
    type Json,
    type Grant,
    type ServiceOptions,
} from './service'
import { SourceHttpError } from './source-http'

const scopes = ['channels:read', 'channels:history', 'groups:read', 'groups:history']
export const slackCreateUrl =
    'https://api.slack.com/apps?new_app=1&manifest_json=' +
    encodeURIComponent(
        JSON.stringify({
            display_information: { name: 'Postdot Reader' },
            features: { bot_user: { display_name: 'Postdot Reader', always_online: false } },
            oauth_config: { scopes: { bot: scopes } },
            settings: { token_rotation_enabled: false },
        })
    )
export const channelPattern = '^[CG][A-Z0-9]{1,39}$'

function channelOf(row: Json) {
    if (
        !row ||
        row.is_im ||
        row.is_mpim ||
        row.is_member === false ||
        typeof row.id !== 'string' ||
        !new RegExp(channelPattern).test(row.id) ||
        typeof row.name !== 'string'
    )
        return null
    return { id: row.id, name: row.name, private: row.is_private === true }
}
function next(data: Json) {
    const cursor = (data.response_metadata as Json | undefined)?.next_cursor
    return typeof cursor === 'string' && cursor ? cursor : null
}
function plain(text: string) {
    return text
        .replaceAll(/<@[^>]+>/gu, 'someone')
        .replaceAll(/<#[^>|]+(?:\|([^>]*))?>/gu, (_, name: string) =>
            name ? '#' + name : 'a channel'
        )
        .replaceAll(/<![^>]+>/gu, 'everyone')
        .replaceAll(/<mailto:[^>]+>/giu, 'email')
        .replaceAll(/<(https?:\/\/[^>|]+)(?:\|([^>]*))?>/gu, (_, url: string, label: string) =>
            label ? label + ' (' + url + ')' : url
        )
        .replaceAll('&lt;', '<')
        .replaceAll('&gt;', '>')
        .replaceAll('&amp;', '&')
        .replaceAll(/\b[\w.+-]+@[\w.-]+\.[a-z]+\b/giu, 'email')
        .replaceAll(/(?<!\S)([*_`~])([^*_\n`~]+)\1(?!\w)/gu, '$2')
        .trim()
}

export function createSlackService(store: ProjectServiceStore, options: ServiceOptions = {}) {
    const { now, request, json } = serviceNetwork(options)
    const unsupported = (): never => {
        throw new ServiceError('unsupported')
    }
    const access = createAccess(store, 'slack', now, unsupported, unsupported)
    const waits = new Map<string, number>()
    async function call(
        token: string,
        method:
            | 'auth.test'
            | 'auth.revoke'
            | 'users.conversations'
            | 'conversations.info'
            | 'conversations.history'
            | 'conversations.replies',
        params: Record<string, string> = {},
        signal?: AbortSignal
    ) {
        const key = Bun.hash(token).toString() + method
        if ((waits.get(key) ?? 0) > now()) throw new ServiceError('unavailable')
        const response = await request('https://slack.com/api/' + method, {
            method: 'POST',
            headers: {
                authorization: 'Bearer ' + token,
                'content-type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams(params).toString(),
            signal: signal ?? null,
        })
        if (response.status === 429) {
            for (const [id, until] of waits) if (until <= now()) waits.delete(id)
            waits.set(key, now() + 1000 * (Number(response.headers.get('retry-after')) || 60))
        }
        if (response.status === 401) throw new ServiceError('invalid_token')
        if (!response.ok) throw new ServiceError('unavailable')
        const data = await json(response)
        if (data?.ok !== true) {
            if (
                ['invalid_auth', 'token_revoked', 'token_expired', 'account_inactive'].includes(
                    String(data?.error)
                )
            )
                throw new ServiceError('invalid_token')
            if (
                ['not_in_channel', 'channel_not_found', 'is_archived'].includes(String(data?.error))
            )
                throw new ServiceError('not_found')
            throw new ServiceError('unavailable')
        }
        if (JSON.stringify(data).includes(token)) throw new ServiceError('unavailable')
        const rights = response.headers
            .get('x-oauth-scopes')
            ?.split(',')
            .map(s => s.trim())
            .filter(Boolean)
        if (method !== 'auth.revoke' && rights?.some(s => !scopes.includes(s)))
            throw new ServiceError('excess_permissions')
        if (method === 'auth.test' && (!rights || scopes.some(s => !rights.includes(s))))
            throw new ServiceError('invalid_token')
        return data
    }
    async function info(token: string, channel: string, signal?: AbortSignal) {
        const row = (await call(token, 'conversations.info', { channel }, signal)).channel as Json
        const item = channelOf(row)
        if (!item || item.id !== channel || row.is_member !== true)
            throw new ServiceError('not_found')
        return item
    }
    return {
        list: access.list,
        async token(
            project: string,
            user: string,
            token: string,
            allowed: () => Promise<boolean>,
            connectionId?: string
        ) {
            if (!/^xoxb-[A-Za-z0-9-]{10,500}$/u.test(token)) throw new ServiceError('invalid_token')
            const data = await call(token, 'auth.test')
            if (!data.bot_id || typeof data.team !== 'string' || !data.team)
                throw new ServiceError('invalid_token')
            return access.connect(
                project,
                user,
                token,
                data.team,
                null,
                allowed,
                connectionId,
                null,
                null,
                { rights: scopes.join(',') }
            )
        },
        channels(project: string, id: string, cursor = '') {
            return access.use(project, id, async token => {
                const data = await call(token, 'users.conversations', {
                    types: 'public_channel,private_channel',
                    exclude_archived: 'true',
                    limit: '200',
                    cursor,
                })
                if (!Array.isArray(data.channels)) throw new ServiceError('unavailable')
                return {
                    channels: (data.channels as Json[])
                        .map(channelOf)
                        .filter(item => item !== null),
                    nextCursor: next(data),
                }
            })
        },
        attach(project: string, id: string, channel: string) {
            return access.use(project, id, async token => {
                const item = await info(token, channel)
                const team = (await call(token, 'auth.test')).team_id
                if (typeof team !== 'string' || !/^T[A-Z0-9]+$/u.test(team))
                    throw new ServiceError('unavailable')
                return {
                    title: '#' + item.name,
                    address: 'https://app.slack.com/client/' + team + '/' + item.id,
                }
            })
        },
        async remove(project: string, id: string) {
            const token = await store.locked(project, 'slack', id, async record => {
                if (!record.row?.account) throw new ServiceError('not_found')
                let secret: string | undefined
                try {
                    secret = (JSON.parse(await record.read()) as Grant).access
                } catch {
                    /* Local erasure still works. */
                }
                await record.remove()
                return secret
            })
            return {
                removed: true,
                revokedAtSlack: token
                    ? await call(token, 'auth.revoke').then(
                          data => data.revoked === true,
                          () => false
                      )
                    : false,
            }
        },
        async read(
            project: string,
            id: string,
            address: string,
            limits: ProjectSourceLimits,
            newId: () => string,
            signal: AbortSignal
        ) {
            try {
                return await access.use(project, id, async token => {
                    const [, , workspace, channel = ''] = new URL(address).pathname.split('/')
                    if (
                        !channel ||
                        (await call(token, 'auth.test', {}, signal)).team_id !== workspace
                    )
                        throw new ServiceError('not_found')
                    await info(token, channel, signal)
                    const latest = now() / 1000
                    const oldest = latest - 90 * 86400
                    const messages = new Map<string, string>()
                    const threads = new Map<string, number>()
                    let partial = false
                    let budget = 40
                    async function pages(ts?: string) {
                        const seen = new Set<string>()
                        let cursor = ''
                        do {
                            // Reserve room for recent threads even in busy channels.
                            if ((!ts && threads.size && budget <= 20) || budget-- <= 0) {
                                partial = true
                                return
                            }
                            const data = await call(
                                token,
                                ts ? 'conversations.replies' : 'conversations.history',
                                {
                                    channel,
                                    oldest: String(oldest),
                                    latest: String(latest),
                                    limit: '100',
                                    cursor,
                                    ...(ts ? { ts } : {}),
                                },
                                signal
                            )
                            if (!Array.isArray(data.messages)) throw new ServiceError('unavailable')
                            for (const m of data.messages as Json[]) {
                                if (
                                    typeof m.ts !== 'string' ||
                                    !(Number(m.ts) >= oldest && Number(m.ts) <= latest)
                                )
                                    continue
                                if (
                                    !ts &&
                                    Number(m.reply_count) > 0 &&
                                    (!m.thread_ts || m.thread_ts === m.ts)
                                )
                                    threads.set(m.ts, Number(m.latest_reply) || Number(m.ts))
                                if (
                                    m.type !== 'message' ||
                                    m.bot_id ||
                                    m.bot_profile ||
                                    !m.user ||
                                    (m.subtype && m.subtype !== 'thread_broadcast') ||
                                    typeof m.text !== 'string'
                                )
                                    continue
                                const body = plain(m.text)
                                if (body && !body.includes(token)) messages.set(m.ts, body)
                            }
                            cursor = next(data) ?? ''
                            if (seen.has(cursor) || (!cursor && data.has_more)) {
                                partial = true
                                return
                            }
                            seen.add(cursor)
                        } while (cursor)
                    }
                    try {
                        await pages()
                        for (const [ts] of [...threads].sort((a, b) => b[1] - a[1])) {
                            if (budget <= 0) {
                                partial = true
                                break
                            }
                            await pages(ts)
                        }
                    } catch (error) {
                        if (
                            !messages.size ||
                            !(error instanceof ServiceError) ||
                            error.code !== 'unavailable'
                        )
                            throw error
                        partial = true
                    }
                    if (!messages.size)
                        throw new SourceHttpError(
                            partial ? 'unavailable' : 'empty',
                            'No readable Slack messages.'
                        )
                    const days = new Map<string, string>()
                    let remaining = limits.maxCharsPerSource
                    for (const [ts, body] of [...messages].sort(
                        (a, b) => Number(b[0]) - Number(a[0])
                    )) {
                        const day = new Date(Number(ts) * 1000).toISOString().slice(0, 10)
                        const previous = days.get(day) ?? ''
                        if (
                            !remaining ||
                            (!previous && days.size >= limits.maxDocumentsPerSource)
                        ) {
                            partial = true
                            break
                        }
                        const line = (previous ? '\n' : '') + body
                        const text = line.slice(
                            0,
                            Math.min(remaining, limits.maxCharsPerDocument - previous.length)
                        )
                        if (text.length < line.length) partial = true
                        remaining -= text.length
                        days.set(day, previous + text)
                    }
                    return {
                        partial,
                        documents: [...days].map(([day, body]) => ({
                            id: newId(),
                            path: day,
                            title: day,
                            address,
                            body,
                        })),
                    }
                })
            } catch (error) {
                if (
                    error instanceof SourceHttpError ||
                    (error instanceof ServiceError && error.code === 'reconnect')
                )
                    throw error
                if (error instanceof ServiceError && error.code === 'not_found')
                    throw new SourceHttpError('not_found', 'This channel is no longer shared.')
                throw new SourceHttpError('unavailable', 'Slack could not be reached.')
            }
        },
    }
}
export type SlackService = ReturnType<typeof createSlackService>
