import { expect, test } from 'bun:test'

import { createSubmissionNames } from './submission-names'

test('a retry keeps its name until the content changes or the answer arrives', () => {
    let count = 0
    const names = createSubmissionNames(() => `name-${++count}`)
    expect(names.nameFor({ text: 'Hello', channels: ['a'] })).toBe('name-1')
    expect(names.nameFor({ text: 'Hello', channels: ['a'] })).toBe('name-1')
    expect(names.nameFor({ text: 'Hello again', channels: ['a'] })).toBe('name-2')
    names.done()
    expect(names.nameFor({ text: 'Hello again', channels: ['a'] })).toBe('name-3')
})
