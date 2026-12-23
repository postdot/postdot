import { expect, test } from 'bun:test'

import { postTitleAfter } from './post-title'

const text = (headline?: string) => ({ media: [], ...(headline ? { headline } : {}) })

test('a name chosen apart from the headline is kept', () => {
    expect(postTitleAfter('Internal name', text('Old'), text('New'))).toBe('Internal name')
})

test('a post named without a headline takes the one it is given, and keeps its name otherwise', () => {
    expect(postTitleAfter('Idea', text(), text('Final title'))).toBe('Final title')
    expect(postTitleAfter('Idea', text(), text())).toBe('Idea')
})
