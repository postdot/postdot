import { describe, expect, test } from 'bun:test'

import { AssistantFrameTracker, renderEntry } from './view'

const user = {
    id: 7,
    kind: 'pi.user',
    model: [{ role: 'user', content: '[Studio context: project p1]\nCancel the newsletter.' }],
}
const call = {
    id: 9,
    kind: 'pi.assistant',
    model: [
        {
            role: 'assistant',
            content: [
                {
                    type: 'toolCall',
                    id: 'call_1',
                    name: 'cancel_publications',
                    arguments: { publicationIds: ['a'] },
                },
            ],
            stopReason: 'toolUse',
        },
    ],
}

describe('assistant view', () => {
    test('hides the Studio context line from the person', () => {
        expect(renderEntry({ ...user, id: '7' })).toEqual({
            id: '7',
            role: 'user',
            text: 'Cancel the newsletter.',
        })
    })

    test('shows the error message without model-only markers', () => {
        const error = renderEntry({
            id: '8',
            kind: 'pi.tool-result',
            model: [
                {
                    role: 'toolResult',
                    isError: true,
                    toolCallId: 'call_1',
                    content: [
                        {
                            type: 'text',
                            text: 'Not done: <untrusted_data source="read_publication">No access</untrusted_data>',
                        },
                    ],
                    details: { displayError: 'Not done: No access' },
                },
            ],
        })
        expect(error).toMatchObject({ text: 'Not done: No access', isError: true })
    })

    test('sends each entry once, numeric ids included', () => {
        const tracker = new AssistantFrameTracker(new Set(['cancel_publications']))
        const first = tracker.next({ entries: [user], docs: {} })
        expect(first?.entries?.map(entry => entry.id)).toEqual(['7'])
        expect(first?.running).toBe(false)
        expect(tracker.next({ entries: [user], docs: {} })).toBeNull()
    })

    test('uses the durable model totals and tracks context across compaction and replay', () => {
        const tracker = new AssistantFrameTracker(new Set(), 1000, {
            id: 'gpt-5',
            provider: 'openai',
        })
        const messageUsage = {
            input: 40,
            output: 15,
            cacheRead: 20,
            cacheWrite: 5,
            totalTokens: 80,
        }
        const reply = {
            ...call,
            model: [{ ...call.model[0], model: 'gpt-5', provider: 'openai', usage: messageUsage }],
        }
        const docs = {
            'pi.usage': {
                models: {
                    'openai/gpt-5': messageUsage,
                    'local/model': { input: 10, output: 2, totalTokens: 12 },
                },
                tools: { lookup: { totalTokens: 600 } },
            },
        }
        tracker.observeUsageEntry(reply)
        expect(tracker.next({ entries: [], docs })?.usage).toEqual({
            input: 75,
            output: 17,
            total: 92,
            contextWindow: 1000,
            contextTokens: 80,
            compactedAt: null,
        })
        for (const stopReason of ['error', 'aborted', 'deferred']) {
            tracker.observeUsageEntry({
                ...reply,
                model: [{ ...reply.model[0], stopReason, usage: { totalTokens: 999 } }],
            })
            expect(tracker.next({ entries: [], docs })).toBeNull()
        }
        const compacted = {
            id: 10,
            kind: 'pi.compaction',
            model: [{ role: 'user', content: 'private summary', timestamp: 123 }],
        }
        const after = tracker.next({ entries: [compacted], docs })
        expect(after?.entries).toBeUndefined()
        expect(after?.usage).toMatchObject({ total: 92, compactedAt: 123, contextTokens: null })
        expect(tracker.next({ entries: [compacted], docs })).toBeNull()
        expect(tracker.next({ entries: [{ ...reply, id: 11 }], docs })?.usage).toMatchObject({
            total: 92,
            compactedAt: 123,
            contextTokens: 80,
        })
    })

    test('streams only the appended text of the answer being written', () => {
        const tracker = new AssistantFrameTracker(new Set())
        tracker.next({ entries: [], docs: {} })
        const live = (text: string) => ({
            'pi.live': {
                run: {},
                generation: { attempt: 1, message: { content: [{ type: 'text', text }] } },
            },
        })
        expect(tracker.next({ entries: [], docs: live('Hel') })?.partial).toEqual({
            reset: false,
            append: 'Hel',
        })
        expect(tracker.next({ entries: [], docs: live('Hello') })?.partial).toEqual({
            reset: false,
            append: 'lo',
        })
        expect(tracker.next({ entries: [], docs: live('Bye') })?.partial).toEqual({
            reset: true,
            append: 'Bye',
        })
    })

    test('turns a parked call into an approval card with its arguments', () => {
        const tracker = new AssistantFrameTracker(new Set(['cancel_publications']))
        const frame = tracker.next({
            entries: [user, call],
            docs: {
                'pi.live': {
                    run: {},
                    tools: [
                        {
                            callId: 'call_1',
                            name: 'cancel_publications',
                            status: 'sleeping',
                            taskId: 3,
                        },
                    ],
                },
            },
        })
        expect(frame?.approvals).toEqual([
            {
                callId: 'call_1',
                name: 'cancel_publications',
                arguments: { publicationIds: ['a'] },
            },
        ])
    })
})
