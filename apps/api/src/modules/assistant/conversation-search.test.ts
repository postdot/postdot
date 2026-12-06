import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context'
import { ROOT_CONVERSATION_ID, type EntryRecord } from '@earendil-works/pi-durable'
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node'
import { commitWrites } from '@earendil-works/pi-durable/testing'
import { createAssistantConversationStore, createAssistantSearchStore } from '@postdot/db'
import { openTestDatabase } from '@postdot/db/testing'

import { createAssistantRuntime } from './runtime'
import { defaultAssistantLimits } from './settings'

test('backfills legacy messages and erases their search results with history', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'postdot-search-'))
    const opened = await openTestDatabase()
    try {
        const { database } = opened
        const conversations = createAssistantConversationStore(database)
        const search = createAssistantSearchStore(database)
        await database.sql
            .statement(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('ada', 'Ada', 'ada@postdot.test', 1, 100, 100)`
            )
            .run()
        const key = { userId: 'ada', id: 'legacy' }
        const file = join(directory, 'ada.sqlite')
        const storage = await openNodeSqliteStorage(file)
        const make = (
            id: number,
            kind: string,
            model: NonNullable<EntryRecord['model']>[number]
        ): EntryRecord => ({
            id: id as EntryRecord['id'],
            conversationId: ROOT_CONVERSATION_ID,
            kind,
            model: [model],
        })
        const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
        const assistant = {
            role: 'assistant',
            api: 'openai-completions',
            provider: 'openai',
            model: 'model',
            usage: { ...usage, totalTokens: 0, cost: { ...usage, total: 0 } },
        } as const
        try {
            await commitWrites(
                storage,
                [
                    { type: 'conversation', value: { id: ROOT_CONVERSATION_ID } },
                    ...[
                        make(2, 'pi.user', {
                            role: 'user',
                            content: '[Studio context: internal]\nSpring campaign',
                            timestamp: 100,
                        }),
                        make(3, 'pi.assistant', {
                            ...assistant,
                            timestamp: 110,
                            stopReason: 'toolUse',
                            content: [
                                { type: 'text', text: 'Community schedule' },
                                { type: 'thinking', thinking: 'hidden reasoning' },
                                {
                                    type: 'toolCall',
                                    id: 'tool',
                                    name: 'lookup',
                                    arguments: { body: 'hidden arguments' },
                                },
                            ],
                        }),
                        make(4, 'pi.tool-result', {
                            role: 'toolResult',
                            toolCallId: 'tool',
                            toolName: 'lookup',
                            isError: false,
                            content: [{ type: 'text', text: 'hidden tool output' }],
                            timestamp: 120,
                        }),
                        make(5, 'pi.compaction', {
                            role: 'user',
                            content: 'hidden summary',
                            timestamp: 130,
                        }),
                        make(6, 'pi.assistant', {
                            ...assistant,
                            content: [{ type: 'text', text: 'hidden provider error' }],
                            stopReason: 'error',
                            timestamp: 140,
                        }),
                    ].map(value => ({ type: 'entry' as const, value })),
                ],
                BACKGROUND_CONTEXT
            )
        } finally {
            await storage.close(BACKGROUND_CONTEXT)
        }
        const runtime = createAssistantRuntime({
            settings: {
                current: () => ({
                    defaultConnectionId: 'test',
                    defaultModel: 'model',
                    limits: defaultAssistantLimits,
                    connections: [],
                }),
            },
            conversations,
            search,
            directory,
            origin: 'http://localhost',
            dispatch: async () => new Response(null, { status: 404 }),
            credentials: {
                ensure: async () => 'fixture-key',
                stored: async () => null,
                invalidate: async () => {},
                remove: async () => {},
                inactiveSince: async () => [],
            },
        })
        try {
            const finished = Promise.withResolvers<void>()
            runtime.watchWorkspace(
                key.userId,
                () => finished.resolve(),
                new AbortController().signal,
                () => {}
            )
            await finished.promise
            expect(await search.search(key.userId, 'campaign')).toMatchObject([
                { id: key.id, messageId: '2', snippet: 'Spring campaign' },
            ])
            expect(await search.search(key.userId, 'schedule')).toMatchObject([
                { id: key.id, messageId: '3', snippet: 'Community schedule' },
            ])
            expect(await search.search(key.userId, 'hidden')).toEqual([])
            expect(await search.search(key.userId, 'internal')).toEqual([])
            await runtime.forget(key.userId)
            expect(await search.search(key.userId, 'campaign')).toEqual([])
        } finally {
            await runtime.close()
        }
    } finally {
        await opened.close()
        await rm(directory, { recursive: true, force: true })
    }
})
