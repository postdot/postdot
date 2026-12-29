import { describe, expect, test } from 'bun:test'

import { AssistantFrameTracker, reasoningDisplayLimit, renderEntry } from './view'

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

    test('starts a fresh stream by replacing the text the client kept from before', () => {
        const live = (text: string, thinking: string) => ({
            'pi.live': {
                run: {},
                generation: {
                    attempt: 1,
                    message: {
                        content: [
                            { type: 'thinking', thinking },
                            { type: 'text', text },
                        ],
                    },
                },
            },
        })
        const reconnected = new AssistantFrameTracker(new Set())
        const first = reconnected.next({ entries: [], docs: live('Hello', 'Plan') })
        expect(first?.partial).toEqual({ reset: true, append: 'Hello' })
        expect(first?.reasoningPartial).toEqual({ reset: true, append: 'Plan' })
        const finished = new AssistantFrameTracker(new Set())
        const idle = finished.next({ entries: [], docs: { 'pi.live': {} } })
        expect(idle?.partial).toEqual({ reset: true, append: '' })
        expect(idle?.reasoningPartial).toEqual({ reset: true, append: '' })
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
                callId: '3:call_1',
                name: 'cancel_publications',
                arguments: { publicationIds: ['a'] },
            },
        ])
        expect(frame?.activity?.phase).toBe('approval')
    })

    test('caps committed reasoning sent to the client and marks it truncated', () => {
        const long = 'a'.repeat(reasoningDisplayLimit + 500)
        const entry = renderEntry({
            id: '15',
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [
                        { type: 'thinking', thinking: long },
                        { type: 'text', text: 'Done.' },
                    ],
                },
            ],
        })
        expect(entry?.reasoning).toHaveLength(reasoningDisplayLimit)
        expect(entry?.reasoningTruncated).toBe(true)
    })

    test('renders reasoning summaries, redacted thinking and the reasoning time on committed entries', () => {
        const reasoned = renderEntry({
            id: '12',
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [
                        { type: 'thinking', thinking: 'Check scheduled slots first.' },
                        { type: 'text', text: 'You have two scheduled posts.' },
                    ],
                    durationMs: 41_200,
                    reasoningDurationMs: 3_960,
                },
            ],
        })
        expect(reasoned).toEqual({
            id: '12',
            role: 'assistant',
            text: 'You have two scheduled posts.',
            reasoning: 'Check scheduled slots first.',
            reasoningDurationMs: 3_960,
        })

        const redacted = renderEntry({
            id: '13',
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [
                        {
                            type: 'thinking',
                            thinking: '[Reasoning redacted]',
                            thinkingSignature: 'opaque-payload',
                            redacted: true,
                        },
                        { type: 'text', text: 'Done.' },
                    ],
                    durationMs: 9_400,
                },
            ],
        })
        expect(redacted).toEqual({
            id: '13',
            role: 'assistant',
            text: 'Done.',
            reasoningRedacted: true,
        })

        const openrouterDetails = renderEntry({
            id: '14',
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [
                        {
                            type: 'thinking',
                            thinking: '',
                            thinkingSignature: JSON.stringify([
                                { type: 'reasoning.encrypted', data: 'opaque-secret' },
                                { type: 'reasoning.summary', summary: 'Reviewed channel list.' },
                            ]),
                        },
                        { type: 'text', text: 'All set.' },
                    ],
                    durationMs: 5_000,
                },
            ],
        })
        expect(openrouterDetails).toEqual({
            id: '14',
            role: 'assistant',
            text: 'All set.',
            reasoning: 'Reviewed channel list.',
        })
    })

    test('tracks thinking, reasoning deltas, live tool states and mid-run reconnects durably', () => {
        const userWithTime = {
            id: 20,
            kind: 'pi.user',
            model: [
                {
                    role: 'user',
                    content: '[Studio context: project p1]\nCheck my posts.',
                    timestamp: 100_000,
                },
            ],
        }
        const tracker = new AssistantFrameTracker(
            new Set(['cancel_publications']),
            null,
            undefined,
            () => 100_500
        )

        // 1. Submitted and waiting on provider first chunk: Thinking with user timestamp.
        const thinkingFrame = tracker.next({
            entries: [userWithTime],
            docs: {
                'pi.live': {
                    run: { taskId: 1, inputs: [1], turns: 0 },
                    generation: { attempt: 1 },
                },
            },
        })
        expect(thinkingFrame?.running).toBe(true)
        expect(thinkingFrame?.activity).toEqual({
            phase: 'thinking',
            startedAt: 100_000,
        })
        expect(thinkingFrame?.serverNow).toBe(100_500)

        // 2. Provider streams thinking_start and thinking_delta.
        const reasoningStart = tracker.next({
            entries: [userWithTime],
            docs: {
                'pi.live': {
                    run: { taskId: 1, inputs: [1], turns: 0 },
                    generation: {
                        attempt: 1,
                        message: {
                            timestamp: 100_200,
                            content: [{ type: 'thinking', thinking: 'Checking ' }],
                        },
                    },
                },
            },
        })
        expect(reasoningStart?.activity).toEqual({
            phase: 'reasoning',
            startedAt: 100_200,
            hasReasoning: true,
        })
        expect(reasoningStart?.reasoningPartial).toEqual({ reset: false, append: 'Checking ' })

        const reasoningDelta = tracker.next({
            entries: [userWithTime],
            docs: {
                'pi.live': {
                    run: { taskId: 1, inputs: [1], turns: 0 },
                    generation: {
                        attempt: 1,
                        message: {
                            timestamp: 100_200,
                            content: [{ type: 'thinking', thinking: 'Checking publications.' }],
                        },
                    },
                },
            },
        })
        expect(reasoningDelta?.reasoningPartial).toEqual({ reset: false, append: 'publications.' })
        expect(reasoningDelta?.activity).toBeUndefined()
        expect(reasoningDelta?.serverNow).toBeUndefined()

        // 3. Provider starts streaming tool call before round commits.
        const toolStream = tracker.next({
            entries: [userWithTime],
            docs: {
                'pi.live': {
                    run: { taskId: 1, inputs: [1], turns: 0 },
                    generation: {
                        attempt: 1,
                        message: {
                            timestamp: 100_200,
                            reasoningDurationMs: 2_400,
                            content: [
                                { type: 'thinking', thinking: 'Checking publications.' },
                                {
                                    type: 'toolCall',
                                    id: 'call_pub_1',
                                    name: 'list_publications',
                                    arguments: {},
                                },
                            ],
                        },
                    },
                },
            },
        })
        expect(toolStream?.activity).toEqual({
            phase: 'tools',
            startedAt: 100_200,
            hasReasoning: true,
            reasoningDurationMs: 2_400,
            tools: [{ id: 'call_pub_1', name: 'list_publications', status: 'running' }],
        })

        // 4. Tool round executes and reports done / failed tool slots.
        const toolAssistant = {
            id: 21,
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [
                        { type: 'thinking', thinking: 'Checking publications.' },
                        {
                            type: 'toolCall',
                            id: 'call_pub_1',
                            name: 'list_publications',
                            arguments: {},
                        },
                        {
                            type: 'toolCall',
                            id: 'call_pub_2',
                            name: 'list_publications',
                            arguments: {},
                        },
                    ],
                    durationMs: 12_000,
                    stopReason: 'toolUse',
                },
            ],
        }
        const toolErr = {
            id: 22,
            kind: 'pi.tool-result',
            model: [
                {
                    role: 'toolResult',
                    toolCallId: 'call_pub_1',
                    isError: true,
                    content: [{ type: 'text', text: 'Failed' }],
                    timestamp: 112_500,
                },
            ],
        }
        const roundView = {
            entries: [userWithTime, toolAssistant, toolErr],
            docs: {
                'pi.live': {
                    run: { taskId: 1, inputs: [1], turns: 1 },
                    tools: [
                        { callId: 'call_pub_1', name: 'list_publications', status: 'done' },
                        { callId: 'call_pub_2', name: 'list_publications', status: 'running' },
                    ],
                },
            },
        }
        const roundFrame = tracker.next(roundView)
        expect(roundFrame?.activity).toEqual({
            phase: 'tools',
            startedAt: 112_500,
            tools: [
                { id: 'call_pub_1', name: 'list_publications', status: 'done', isError: true },
                { id: 'call_pub_2', name: 'list_publications', status: 'running' },
            ],
        })

        // 5. Reconnecting fresh tracker mid-run derives the exact same live state from durable view.
        const reconnected = new AssistantFrameTracker(new Set(['cancel_publications']))
        const replayFrame = reconnected.next(roundView)
        expect(replayFrame?.running).toBe(true)
        expect(replayFrame?.activity).toEqual(roundFrame?.activity)

        // 6. Run ends cleanly and clears activity.
        const doneFrame = tracker.next({
            entries: [userWithTime, toolAssistant, toolErr],
            docs: { 'pi.live': {} },
        })
        expect(doneFrame?.running).toBe(false)
        expect(doneFrame?.activity).toBeNull()
        expect(
            tracker.next({
                entries: [userWithTime, toolAssistant, toolErr],
                docs: { 'pi.live': {} },
            })
        ).toBeNull()
    })

    test('keeps an incomplete answer and warns until the next question', () => {
        const tracker = new AssistantFrameTracker(new Set())
        const partial = {
            id: 1,
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [{ type: 'text', text: 'Half' }],
                    stopReason: 'length',
                },
            ],
        }
        expect(tracker.next({ entries: [partial], docs: {} })).toMatchObject({
            entries: [{ text: 'Half' }],
            failure: 'model_length',
        })
        expect(tracker.next({ entries: [user], docs: {} })?.failure).toBeNull()
    })

    test('stays answering between the final answer commit and the end of the run', () => {
        const tracker = new AssistantFrameTracker(new Set(), null, undefined, () => 500_000)
        const question = {
            id: 1,
            kind: 'pi.user',
            model: [{ role: 'user', content: 'Hello', timestamp: 100_000 }],
        }
        const answer = {
            id: 2,
            kind: 'pi.assistant',
            model: [
                {
                    role: 'assistant',
                    content: [{ type: 'text', text: 'Hi.' }],
                    stopReason: 'stop',
                    timestamp: 101_000,
                },
            ],
        }
        const settling = tracker.next({
            entries: [question, answer],
            docs: { 'pi.live': { run: { taskId: 1, inputs: [1], turns: 1 } } },
        })
        expect(settling?.activity?.phase).toBe('answering')

        const followUp = {
            id: 3,
            kind: 'pi.user',
            model: [{ role: 'user', content: 'And?', timestamp: 102_000 }],
        }
        const next = tracker.next({
            entries: [question, answer, followUp],
            docs: { 'pi.live': { run: { taskId: 1, inputs: [3], turns: 0 } } },
        })
        expect(next?.activity).toEqual({ phase: 'thinking', startedAt: 102_000 })
    })
})
