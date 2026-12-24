import { expect, test } from 'bun:test'

import { identityColors } from './identity-color'

test('an identity keeps its colours, and two rarely share them', () => {
    const [from, to] = identityColors('project-1')
    expect(identityColors('project-1')).toEqual([from, to])
    expect(from).toMatch(/^#[0-9a-f]{6}$/u)
    expect(to).not.toBe(from)
    const many = new Set(Array.from({ length: 20 }, (_, index) => identityColors(`p${index}`)[0]))
    expect(many.size).toBeGreaterThan(15)
})
