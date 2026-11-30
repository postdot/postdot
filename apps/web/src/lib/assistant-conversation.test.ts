import { expect, test } from 'bun:test'

import {
    applyFrame,
    assistantTranscriptRows,
    emptyState,
    isAssistantWorking,
    type EntryView,
} from './assistant-conversation'

test('groups consecutive identical tool calls without dropping distinct outcomes', () => {
    const entries: EntryView[] = [
        {
            id: '1',
            role: 'assistant',
            text: '',
            toolCalls: [{ id: 'c1', name: 'list_publications', arguments: {} }],
        },
        { id: '2', role: 'tool', text: '[]', toolCallId: 'c1' },
        {
            id: '3',
            role: 'assistant',
            text: '',
            toolCalls: [
                { id: 'c2', name: 'list_publications', arguments: {} },
                { id: 'c3', name: 'list_publications', arguments: {} },
            ],
        },
        { id: '4', role: 'tool', text: '[]', toolCallId: 'c2' },
        { id: '5', role: 'tool', text: '[]', toolCallId: 'c3' },
        {
            id: '6',
            role: 'assistant',
            text: '',
            toolCalls: [{ id: 'c4', name: 'show_publications', arguments: {} }],
        },
        {
            id: '7',
            role: 'assistant',
            text: '',
            toolCalls: [{ id: 'c5', name: 'list_publications', arguments: {} }],
        },
        { id: '8', role: 'tool', text: 'Failed to load', toolCallId: 'c5', isError: true },
        {
            id: '9',
            role: 'assistant',
            text: '',
            toolCalls: [{ id: 'c6', name: 'list_publications', arguments: {} }],
        },
        { id: '10', role: 'tool', text: '[]', toolCallId: 'c6' },
        { id: '11', role: 'assistant', text: 'Found three drafts.' },
    ]

    const rows = assistantTranscriptRows(entries)
    expect(rows).toEqual([
        {
            call: { id: 'c1', name: 'list_publications', arguments: {} },
            count: 4,
            status: 'failed',
        },
        { entry: entries[7]! },
        { call: { id: 'c6', name: 'list_publications', arguments: {} }, count: 1, status: 'done' },
        { entry: entries[10]! },
    ])
})

test('merges live running tool calls with grouped steps and deduplicates committed calls', () => {
    const entries: EntryView[] = [
        {
            id: '1',
            role: 'assistant',
            text: '',
            toolCalls: [
                { id: 'c1', name: 'list_publications', arguments: {} },
                { id: 'c2', name: 'list_publications', arguments: {} },
            ],
        },
        { id: '2', role: 'tool', text: '[]', toolCallId: 'c1' },
    ]

    const rows = assistantTranscriptRows(entries, [
        { id: 'c1', name: 'list_publications', status: 'done' },
        { id: 'c2', name: 'list_publications', status: 'running' },
        { id: 'c3', name: 'list_publications', status: 'pending' },
        { id: 'c4', name: 'show_publications', status: 'running' },
    ])

    expect(rows).toEqual([
        {
            call: { id: 'c1', name: 'list_publications', arguments: {} },
            count: 3,
            status: 'running',
        },
    ])

    const streamingWithReasoning = assistantTranscriptRows(
        [{ id: '1', role: 'user', text: 'Audit posts' }],
        [{ id: 'c1', name: 'list_publications', status: 'running' }],
        { text: 'Check schedule first.', hasReasoning: true, durationMs: 6_000 }
    )
    expect(streamingWithReasoning).toEqual([
        { entry: { id: '1', role: 'user', text: 'Audit posts' } },
        {
            kind: 'reasoning',
            id: 'live:reasoning',
            reasoning: 'Check schedule first.',
            durationMs: 6_000,
        },
        {
            call: { id: 'c1', name: 'list_publications', arguments: {} },
            count: 1,
            status: 'running',
        },
    ])
})

test('emits reasoning rows before tool calls and answers even when text is empty', () => {
    const entries: EntryView[] = [
        {
            id: '1',
            role: 'assistant',
            text: '',
            reasoning: 'Need to inspect scheduled publications.',
            durationMs: 14_000,
            toolCalls: [{ id: 'c1', name: 'list_publications', arguments: {} }],
        },
        { id: '2', role: 'tool', text: '[]', toolCallId: 'c1' },
        {
            id: '3',
            role: 'assistant',
            text: 'No publications are scheduled.',
            reasoning: 'The list is empty.',
            durationMs: 6_000,
        },
    ]

    expect(assistantTranscriptRows(entries)).toEqual([
        {
            kind: 'reasoning',
            id: '1:reasoning',
            reasoning: 'Need to inspect scheduled publications.',
            durationMs: 14_000,
        },
        { call: { id: 'c1', name: 'list_publications', arguments: {} }, count: 1, status: 'done' },
        {
            kind: 'reasoning',
            id: '3:reasoning',
            reasoning: 'The list is empty.',
            durationMs: 6_000,
        },
        { entry: entries[2]! },
    ])
})

test('applies reasoning deltas and aligns working status with approval waits', () => {
    const started = applyFrame(emptyState, {
        running: true,
        activity: { phase: 'reasoning', startedAt: 1_000, hasReasoning: true },
        reasoningPartial: { reset: false, append: 'First ' },
    })
    expect(isAssistantWorking(started)).toBe(true)

    const delta = applyFrame(started, {
        reasoningPartial: { reset: false, append: 'thought.' },
    })
    expect(delta.reasoningPartial).toBe('First thought.')

    const waiting = applyFrame(delta, {
        activity: { phase: 'approval', startedAt: 2_000 },
        approvals: [{ callId: 'a1', name: 'schedule_publications', arguments: {} }],
    })
    expect(waiting.running).toBe(true)
    expect(isAssistantWorking(waiting)).toBe(false)

    const finished = applyFrame(waiting, { running: false })
    expect(finished.activity).toBeNull()
    expect(isAssistantWorking(finished)).toBe(false)
    expect(isAssistantWorking(finished, true)).toBe(true)
})
