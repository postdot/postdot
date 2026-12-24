import { expect, test } from 'bun:test'

import { readInline, readMarkdown } from './markdown'

test('reads what the assistant writes', () => {
    const blocks = readMarkdown(
        [
            '## This week',
            'Two posts **leave** on [Monday](/planning).',
            '',
            '- One',
            '  1. Inside',
            '> Quoted',
            '```',
            'a * b',
            '```',
            '| Day | Posts |',
            '| --- | ---: |',
            '| Mon | 2 |',
        ].join('\n')
    )
    expect(blocks.map(({ kind }) => kind)).toEqual([
        'heading',
        'paragraph',
        'item',
        'item',
        'quote',
        'code',
        'table',
    ])
    expect(blocks[1]).toEqual({
        kind: 'paragraph',
        content: [
            { kind: 'text', text: 'Two posts ' },
            { kind: 'strong', text: 'leave' },
            { kind: 'text', text: ' on ' },
            { kind: 'link', text: 'Monday', href: '/planning' },
            { kind: 'text', text: '.' },
        ],
    })
    expect(blocks[3]).toMatchObject({ depth: 1, mark: '1' })
    expect(blocks[5]).toEqual({ kind: 'code', text: 'a * b' })
})

test('leaves ordinary text and a block still being written alone', () => {
    expect(readInline('2 * 3 * 4 and snake_case_name')).toEqual([
        { kind: 'text', text: '2 * 3 * 4 and snake_case_name' },
    ])
    expect(readMarkdown('```\nlet a')).toEqual([{ kind: 'code', text: 'let a' }])
    expect(readMarkdown('')).toEqual([])
})
