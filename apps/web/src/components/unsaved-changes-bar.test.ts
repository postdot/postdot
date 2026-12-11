import { expect, test } from 'bun:test'

import { barError } from './unsaved-changes-bar'

function entry(error: string | null | undefined) {
    return { current: { onSave: () => {}, error } }
}

test('no section error means the bar shows no error', () => {
    expect(barError([])).toBeNull()
    expect(barError([entry(null), entry(undefined), entry('')])).toBeNull()
})

test('the first section error is the one shown at the bar', () => {
    expect(barError([entry(null), entry('First failed'), entry('Second failed')])).toBe(
        'First failed'
    )
})
