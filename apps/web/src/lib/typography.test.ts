// cspell:ignore Samedi ouvre
import { expect, test } from 'bun:test'

import { withFixedSpaces } from './typography'

test('a line never starts with a sign that belongs to the word before', () => {
    expect(withFixedSpaces('Samedi : « on ouvre » ! 14 € ?')).toBe(
        'Samedi\u00a0: «\u00a0on ouvre\u00a0»\u00a0! 14\u00a0€\u00a0?'
    )
    expect(withFixedSpaces('Saturday: we open, a / b')).toBe('Saturday: we open, a / b')
})
