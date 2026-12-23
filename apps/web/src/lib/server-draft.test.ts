import { expect, test } from 'bun:test'

import { mergeServerDraft } from './server-draft'

test('what a person entered survives new server data, and the rest follows it', () => {
    const before = { cadence: 'monthly', paused: false, variants: ['a'] }
    // Saved with a weekly cadence; "paused" was switched on before the answer came back.
    const current = { cadence: 'weekly', paused: true, variants: ['a'] }
    const after = { cadence: 'weekly', paused: false, variants: ['a', 'b'] }
    expect(mergeServerDraft(before, current, after)).toEqual({
        cadence: 'weekly',
        paused: true,
        variants: ['a', 'b'],
    })
    expect(mergeServerDraft(before, before, after)).toEqual(after)
})
