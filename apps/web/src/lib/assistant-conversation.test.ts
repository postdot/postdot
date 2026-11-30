import { expect, test } from 'bun:test'

import { assistantTranscriptRows, type EntryView } from './assistant-conversation'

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
        { call: { id: 'c1', name: 'list_publications', arguments: {} }, count: 4 },
        { entry: entries[7]! },
        { call: { id: 'c6', name: 'list_publications', arguments: {} }, count: 1 },
        { entry: entries[10]! },
    ])
})
