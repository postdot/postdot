import { describe, expect, test } from 'bun:test'

import {
    createAssistantConnectionsStore,
    createAssistantComposerStore,
    createInstallationAssistantSettingsStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import {
    ComposerAssistOffError,
    ComposerAssistOptedOutError,
    createComposerAssistService,
    type ComposerAssistModelCall,
} from './composer-assist'
import { createAssistantSettingsService } from './settings'

function testCipher() {
    return createSecretCipher({
        domain: 'postdot.installation-assistant',
        keyId: 'test-v1',
        key: new Uint8Array(32).fill(5),
    })
}

async function openService(options: {
    readonly withModel?: boolean
    readonly complete?: (call: ComposerAssistModelCall) => Promise<string>
    readonly switchOn?: boolean
}) {
    const { database } = await openTestDatabase()
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('ada', 'Ada', 'ada@postdot.local', 0, 1, 1),
                    ('grace', 'Grace', 'grace@postdot.local', 0, 1, 1)`
        )
        .run()
    const cipher = testCipher()
    const connectionsStore = createAssistantConnectionsStore(database, cipher)
    const legacyStore = createInstallationAssistantSettingsStore(database, cipher)
    const settings = await createAssistantSettingsService({
        connectionsStore,
        legacyStore,
        ...(options.withModel === false
            ? {}
            : {
                  initial: {
                      provider: 'openai-compatible',
                      baseUrl: 'http://localhost:11434/v1',
                      model: 'fixture-model',
                      apiKey: 'fixture-key',
                  },
              }),
    })
    const store = createAssistantComposerStore(database, { now: () => 1000 })
    if (options.switchOn === true) await store.writeEnabled(true)
    const calls: ComposerAssistModelCall[] = []
    const service = createComposerAssistService({
        settings,
        store,
        complete:
            options.complete ??
            (async call => {
                calls.push(call)
                return 'proposed text'
            }),
    })
    return { database, store, service, calls }
}

const request = {
    action: 'improve',
    projectId: 'project-1',
    scope: { kind: 'shared' },
    field: 'body',
    text: 'hello world',
} as const

describe('composer assist service', () => {
    test('refuses when no model is configured', async () => {
        const { database, service } = await openService({ withModel: false, switchOn: true })
        try {
            await expect(service.propose('ada', request)).rejects.toBeInstanceOf(
                ComposerAssistOffError
            )
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('refuses when the installation switch is off, without calling the model', async () => {
        const { database, service, calls } = await openService({ switchOn: false })
        try {
            await expect(service.propose('ada', request)).rejects.toBeInstanceOf(
                ComposerAssistOffError
            )
            expect(calls).toHaveLength(0)
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('refuses when the person opted out, without calling the model', async () => {
        const { database, store, service, calls } = await openService({ switchOn: true })
        try {
            await store.writeOptOut('ada', true)
            await expect(service.propose('ada', request)).rejects.toBeInstanceOf(
                ComposerAssistOptedOutError
            )
            expect(calls).toHaveLength(0)
            // Another person is unaffected.
            const proposal = await service.propose('grace', request)
            expect(proposal.kind).toBe('single')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('returns a proposal with warnings and counts the usage', async () => {
        const { database, service, store, calls } = await openService({
            switchOn: true,
            complete: async call => {
                calls.push(call)
                return 'see https://example.com/b now'
            },
        })
        try {
            const proposal = await service.propose('ada', {
                ...request,
                text: 'see https://example.com/a now',
                channels: [{ targetId: 't1', channelId: 'c1', channelName: 'X', maxLength: 5 }],
            })
            expect(proposal).toMatchObject({
                kind: 'single',
                action: 'improve',
                originalText: 'see https://example.com/a now',
                proposedText: 'see https://example.com/b now',
            })
            if (proposal.kind !== 'single') throw new Error('expected a single proposal')
            expect(proposal.warnings.map(warning => warning.code).toSorted()).toEqual([
                'links-changed',
                'over-limit',
            ])
            expect(await store.readUsage()).toEqual({ improve: 1 })
            // The model only ever sees the text inside the request, through the closed provider layer.
            expect(calls).toHaveLength(1)
            expect(calls[0]!.config.model).toBe('fixture-model')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('a selection targets only the selected range', async () => {
        const { database, service, calls } = await openService({ switchOn: true })
        try {
            const proposal = await service.propose('ada', {
                ...request,
                text: 'hello brave world',
                selection: { start: 6, end: 11 },
            })
            expect(proposal).toMatchObject({ kind: 'single', originalText: 'brave' })
            expect(calls[0]!.text).toBe('brave')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('adapt-channel proposes one version per channel, each named in its own prompt', async () => {
        const { database, service, calls } = await openService({
            switchOn: true,
            complete: async call => {
                calls.push(call)
                return `adapted ${calls.length}`
            },
        })
        try {
            const proposal = await service.propose('ada', {
                ...request,
                action: 'adapt-channel',
                channels: [
                    { targetId: 't1', channelId: 'c1', channelName: 'Newsletter', maxLength: 500 },
                    { targetId: 't2', channelId: 'c2', channelName: 'X', maxLength: 280 },
                ],
            })
            if (proposal.kind !== 'adapt') throw new Error('expected an adapt proposal')
            expect(proposal.versions.map(version => version.channelName)).toEqual([
                'Newsletter',
                'X',
            ])
            expect(proposal.versions.map(version => version.proposedText)).toEqual([
                'adapted 1',
                'adapted 2',
            ])
            expect(calls).toHaveLength(2)
            expect(calls[0]!.systemPrompt).toContain('Newsletter')
            expect(calls[1]!.systemPrompt).toContain('X')
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('status reports availability, the opt-out and the usage counters', async () => {
        const { database, store, service } = await openService({ switchOn: true })
        try {
            const before = await service.status('ada')
            expect(before).toMatchObject({ available: true, optedOut: false, usage: {} })
            await service.propose('ada', request)
            await store.writeOptOut('ada', true)
            const after = await service.status('ada')
            expect(after).toMatchObject({
                available: true,
                optedOut: true,
                usage: { improve: 1 },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    test('status reports unavailable when the switch is off', async () => {
        const { database, service } = await openService({ switchOn: false })
        try {
            expect(await service.status('ada')).toMatchObject({ available: false })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
