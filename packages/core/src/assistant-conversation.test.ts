import { expect, test } from 'bun:test'

import {
    applyFrame,
    applyStreamFrame,
    assistantDailyLimit,
    assistantFailureKind,
    assistantModelUnavailable,
    assistantProjectChanges,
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
        { text: 'Check schedule first.', hasReasoning: true, reasoningDurationMs: 6_000 }
    )
    expect(streamingWithReasoning).toEqual([
        { entry: { id: '1', role: 'user', text: 'Audit posts' } },
        {
            kind: 'reasoning',
            id: 'live:reasoning',
            reasoning: 'Check schedule first.',
            reasoningDurationMs: 6_000,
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
            reasoningDurationMs: 14_000,
            toolCalls: [{ id: 'c1', name: 'list_publications', arguments: {} }],
        },
        { id: '2', role: 'tool', text: '[]', toolCallId: 'c1' },
        {
            id: '3',
            role: 'assistant',
            text: 'No publications are scheduled.',
            reasoning: 'The list is empty.',
            reasoningDurationMs: 6_000,
        },
    ]

    expect(assistantTranscriptRows(entries)).toEqual([
        {
            kind: 'reasoning',
            id: '1:reasoning',
            reasoning: 'Need to inspect scheduled publications.',
            reasoningDurationMs: 14_000,
        },
        { call: { id: 'c1', name: 'list_publications', arguments: {} }, count: 1, status: 'done' },
        {
            kind: 'reasoning',
            id: '3:reasoning',
            reasoning: 'The list is empty.',
            reasoningDurationMs: 6_000,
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

test('a reconnect that replays older history pages keeps the conversation without duplicating text', () => {
    const user: EntryView = { id: '1', role: 'user', text: 'List my projects' }
    const call: EntryView = {
        id: '2',
        role: 'assistant',
        text: '',
        reasoning: 'Plan: check projects first.',
        reasoningDurationMs: 2_000,
        toolCalls: [{ id: 'c1', name: 'list_projects', arguments: {} }],
    }
    const result: EntryView = { id: '3', role: 'tool', text: '[]', toolCallId: 'c1' }
    const followUp: EntryView = { id: '4', role: 'user', text: 'And the channels?' }
    let stream = applyStreamFrame(
        { id: 'conv', state: emptyState },
        'conv',
        {
            entries: [user, call, result, followUp],
            running: true,
            partial: { reset: true, append: 'You have one' },
            activity: { phase: 'answering', startedAt: 1_000 },
            serverNow: 5_000,
        },
        true,
        4_000
    )

    // The connection drops; the new stream replays two older history pages, then the live frame.
    stream = applyStreamFrame(stream, 'conv', { entries: [user, call] }, true, 6_000)
    expect(stream.state.entries.map(entry => entry.id)).toEqual(['1', '2'])
    expect(stream.state.partial).toBe('You have one')
    expect(stream.state.running).toBe(true)
    expect(stream.state.clockOffsetMs).toBe(1_000)

    stream = applyStreamFrame(stream, 'conv', { entries: [result, followUp] }, false, 6_100)
    stream = applyStreamFrame(
        stream,
        'conv',
        {
            running: true,
            partial: { reset: true, append: 'You have one project.' },
            reasoningPartial: { reset: true, append: '' },
            activity: { phase: 'answering', startedAt: 1_000 },
            serverNow: 6_700,
        },
        false,
        6_200
    )
    expect(stream.state.entries.map(entry => entry.id)).toEqual(['1', '2', '3', '4'])
    expect(stream.state.partial).toBe('You have one project.')
    expect(stream.state.clockOffsetMs).toBe(500)
    expect(assistantTranscriptRows(stream.state.entries).filter(row => 'kind' in row)).toHaveLength(
        1
    )

    // A reconnect that lands on another conversation never keeps the previous one.
    const other = applyStreamFrame(stream, 'other', { entries: [user] }, true, 7_000)
    expect(other.state.entries.map(entry => entry.id)).toEqual(['1'])
    expect(other.state.partial).toBe('')
})

test('a conversation says where it moves to another project', () => {
    const said = (id: string, projectId?: string) =>
        ({ id, role: 'user', text: id, ...(projectId ? { projectId } : {}) }) as const
    const entries = [said('1', 'a'), said('2'), said('3', 'a'), said('4', 'b'), said('5', 'b')]
    expect([...assistantProjectChanges(entries, 'b').before]).toEqual([['4', 'b']])
    expect(assistantProjectChanges(entries, 'b').next).toBeUndefined()
    // The next message would act elsewhere than the last one did.
    expect(assistantProjectChanges(entries, 'a').next).toBe('a')
    expect(assistantProjectChanges(entries, null).next).toBeUndefined()
    // A conversation that has not started has nowhere to move from.
    expect(assistantProjectChanges([], 'a')).toEqual({ before: new Map() })
})

test('a call written wrong then right is one quiet step; a refused action still shows', () => {
    const call = (id: string, name: string) =>
        ({ id, role: 'assistant', text: '', toolCalls: [{ id, name, arguments: {} }] }) as const
    const result = (toolCallId: string, text: string, isError = true) =>
        ({ id: `${toolCallId}-result`, role: 'tool', text, toolCallId, isError }) as const
    const rows = assistantTranscriptRows([
        call('x', 'propose_versions'),
        result('x', 'Not done: Too close: write it anew.'),
        call('y', 'propose_versions'),
        result('y', 'Done', false),
        call('a', 'edit_design'),
        result('a', '<harness>\nValidation failed\n</harness>'),
        call('b', 'edit_design'),
        result('b', 'Done', false),
        call('c', 'create_draft'),
        result('c', 'Not done: the channel is archived.'),
        call('d', 'create_draft'),
        result('d', 'Done', false),
        call('e', 'edit_design'),
        result('e', '<harness>\nValidation failed\n</harness>'),
    ])
    expect(
        rows.map(row => ('call' in row ? row.status : 'entry' in row && row.entry.text))
    ).toEqual(['done', 'done', 'failed', 'Not done: the channel is archived.', 'done', 'failed'])
})

test('tells a daily limit from a refusal that passes', () => {
    const daily = 'model_error: 429: {"message":"Rate limit exceeded: free-models-per-day. "}'
    const passing = 'model_error: 429: {"message":"Temporarily rate-limited upstream"}'
    expect([daily, passing].map(assistantDailyLimit)).toEqual([true, false])
    expect(assistantModelUnavailable(passing)).toBe(true)
    expect([daily, passing].map(assistantFailureKind)).toEqual(['daily', 'temporary'])
    expect(assistantFailureKind('model_error: Mistral API error (429): Daily limit exceeded')).toBe(
        'daily'
    )
    expect(assistantFailureKind('model_error: meta API error (404): Model removed')).toBe('missing')
    expect(
        assistantFailureKind(
            'model_error: 429: {"type":"FreeUsageLimitError","message":"Free models work in OpenCode"}'
        )
    ).toBe('free')
    expect(assistantFailureKind('model_error: 400 Your balance is empty')).toBe('balance')
    // A provider can fail after streaming has begun. Only its message survives then.
    expect(assistantFailureKind('model_error: Daily limit exceeded')).toBe('daily')
    expect(assistantFailureKind('model_error: You exceeded your current quota')).toBe('balance')
    expect(assistantFailureKind('model_error: 429: {"code":"insufficient_quota"}')).toBe('balance')
    expect(assistantFailureKind('model_error: 429: Too many requests per minute')).toBe('temporary')
    expect(assistantFailureKind('model_error: 403 permission_error')).toBe('access')
    expect(assistantFailureKind('model_error: 401')).toBe('key')
    expect(assistantFailureKind('model_error: Request timed out.')).toBe('timeout')
    const gone = 'model_error: Connection error.: ECONNREFUSED: Unable to connect.'
    expect(assistantFailureKind(gone)).toBe('unreachable')
    expect(assistantModelUnavailable(gone)).toBe(true)
    expect(assistantFailureKind('model_length')).toBe('length')
})

test('reused tool IDs keep each answer’s own result during streaming and replay', () => {
    const call = (id: string): EntryView => ({
        id,
        role: 'assistant',
        text: '',
        toolCalls: [{ id: '0', name: 'create_draft', arguments: {} }],
    })
    const entries: EntryView[] = [
        call('1'),
        { id: '2', role: 'tool', toolCallId: '0', text: 'Not done', isError: true },
        { id: '3', role: 'user', text: 'Try again' },
    ]
    const steps = (rows: ReturnType<typeof assistantTranscriptRows>) =>
        rows.flatMap(row => ('call' in row ? [row.status] : []))
    const live = [{ id: '0', name: 'create_draft', status: 'running' }] as const
    expect(steps(assistantTranscriptRows(entries, live))).toEqual(['failed', 'running'])
    entries.push(call('4'))
    expect(steps(assistantTranscriptRows(entries, live))).toEqual(['failed', 'running'])
    entries.push({ id: '5', role: 'tool', toolCallId: '0', text: 'Saved' })
    expect(steps(assistantTranscriptRows(entries))).toEqual(['failed', 'done'])
})

test('a permission is said once for a request, however many times it served', () => {
    const note = {
        kind: 'used',
        family: 'plan',
        project: { id: 'p1', name: 'Bakery' },
    } as const
    const step = (id: string): EntryView[] => [
        {
            id: `${id}0`,
            role: 'assistant',
            text: '',
            toolCalls: [{ id: `c${id}`, name: 'schedule_publications', arguments: {} }],
        },
        { id: `${id}1`, role: 'tool', text: 'Done', toolCallId: `c${id}`, permission: note },
    ]
    const ask = (id: string): EntryView => ({ id, role: 'user', text: 'Plan it' })
    const rows = assistantTranscriptRows([
        ask('1'),
        ...step('2'),
        ...step('3'),
        ask('4'),
        ...step('5'),
    ])
    expect(
        rows.map(row => ('kind' in row ? row.kind : 'entry' in row ? row.entry.role : 'step'))
    ).toEqual(['user', 'step', 'permission', 'step', 'user', 'step', 'permission'])
})
