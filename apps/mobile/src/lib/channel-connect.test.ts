import { describe, expect, test } from 'bun:test'

import { createPostdotClient } from '@postdot/client'

import {
    accountKind,
    addChannel,
    asksFor,
    connectHttp,
    connectionValues,
    fieldWord,
    httpConnection,
    type ConnectionField,
} from './channel-connect'
import { RulesRefusedError } from './channel-rules'

const field = (name: string, extra: Partial<ConnectionField> = {}): ConnectionField => ({
    name,
    required: true,
    secret: false,
    kind: 'text',
    ...extra,
})

describe('what somebody types to connect a channel', () => {
    test('waits for everything the network requires, and leaves the rest out', () => {
        const fields = [field('siteUrl'), field('categoryId', { required: false, kind: 'number' })]
        expect(connectionValues(fields, { siteUrl: '  ' })).toBeNull()
        expect(connectionValues(fields, { siteUrl: ' https://a.test ' })).toEqual({
            siteUrl: 'https://a.test',
        })
        expect(connectionValues(fields, { siteUrl: 'https://a.test', categoryId: '12' })).toEqual({
            siteUrl: 'https://a.test',
            categoryId: 12,
        })
        expect(connectionValues(fields, { siteUrl: 'https://a.test', categoryId: 'x' })).toBeNull()
    })

    test('takes several addresses, one per line or separated by commas', () => {
        expect(
            connectionValues([field('relays', { kind: 'list' })], {
                relays: 'wss://one.test, wss://two.test\nwss://three.test',
            })
        ).toEqual({ relays: ['wss://one.test', 'wss://two.test', 'wss://three.test'] })
    })

    test('asks for a required field of a newer server, and not for an unknown optional one', () => {
        expect(fieldWord('telegram', 'botToken')).not.toBeNull()
        expect(asksFor('telegram', field('newThing'))).toBe(true)
        expect(asksFor('tiktok', field('expiresInSeconds', { required: false }))).toBe(false)
    })
})

/** A server that answers once, and keeps what it was sent. */
function serverSaying(status: number, answer: unknown) {
    const sent: { path: string; body: unknown }[] = []
    const client = createPostdotClient('https://postdot.test', {
        fetcher: (async (input: RequestInfo | URL, init?: RequestInit) => {
            sent.push({
                path: new URL(String(input)).pathname,
                body: JSON.parse(String(init?.body)),
            })
            return Response.json(answer, { status })
        }) as typeof fetch,
    })
    return { client, sent }
}

describe('a channel with rules of its own', () => {
    test('says what was refused in the rules, not only that something was', async () => {
        const { client } = serverSaying(400, {
            error: {
                code: 'invalid_channel_profile',
                message: 'Channel profile definition is invalid',
                issues: [{ path: '/contentSchema', code: 'schema.dialect_required' }],
                issueCount: 3,
            },
        })
        const failure = await addChannel(client, 'p1', {
            name: 'Press list',
            profile: { id: 'custom-manual' },
            byHand: false,
        }).catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(RulesRefusedError)
        expect(failure).toMatchObject({ codes: ['schema.dialect_required'], count: 3 })
    })

    test('goes on to its account once made, though the answer does not say what it is on', async () => {
        const made = { id: 'c1', profileId: 'custom-webhook', executionMode: 'automatic' }
        const { client } = serverSaying(201, { channel: made })
        const add = (profile: string | Record<string, unknown>, byHand = false) =>
            addChannel(client, 'p1', { name: 'Hook', profile, byHand }).then(accountKind)
        expect(await add({ execution: { kind: 'declarative_http' } })).toEqual({ kind: 'http' })
        expect(await add({ execution: { kind: 'manual' } })).toBeNull()
        expect(await add('mastodon', true)).toBeNull()
    })

    test('connects to what its rules publish to, never to the name of the copy', () => {
        const channel = (execution: { kind: string; contractId?: string }) =>
            ({ executionMode: 'automatic', profileId: 'custom-mastodon', execution }) as const
        expect(accountKind(channel({ kind: 'built_in', contractId: 'mastodon' }))).toEqual({
            kind: 'network',
            network: 'mastodon',
        })
        expect(accountKind(channel({ kind: 'declarative_http' }))).toEqual({ kind: 'http' })
        expect(accountKind(channel({ kind: 'manual' }))).toBeNull()
        expect(
            accountKind({
                ...channel({ kind: 'built_in', contractId: 'mastodon' }),
                executionMode: 'manual',
            })
        ).toBeNull()
    })
})

describe('an endpoint of somebody’s own', () => {
    const typed = {
        endpointUrl: ' https://hooks.example.test/in ',
        kind: 'header',
        headerName: ' X-Key ',
        externalAccountName: ' ',
        secret: ` ${'s'.repeat(31)}`,
    } as const

    test('waits for its address, its header and a secret long enough', () => {
        expect(
            httpConnection({ ...typed, endpointUrl: ' ', headerName: '', secret: 'short' })
        ).toEqual({ missing: { endpointUrl: true, headerName: true, secret: true } })
        // A header is only asked for where one is used.
        expect(httpConnection({ ...typed, kind: 'bearer', headerName: '' })).toMatchObject({
            connection: { authentication: { kind: 'bearer' } },
        })
    })

    test('is sent to the server as it takes it, with the secret untouched', async () => {
        const { client, sent } = serverSaying(200, { connection: {} })
        const answer = httpConnection(typed)
        if (!('connection' in answer)) throw new Error('nothing is missing')
        await connectHttp(client, 'p1', 'c1', answer.connection)
        expect(sent).toEqual([
            {
                path: '/api/projects/p1/channels/c1/publisher/custom-http/connect',
                body: {
                    endpointUrl: 'https://hooks.example.test/in',
                    authentication: { kind: 'header', headerName: 'X-Key' },
                    externalAccountName: null,
                    secret: ` ${'s'.repeat(31)}`,
                },
            },
        ])
    })
})
