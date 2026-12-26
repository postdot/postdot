import { expect, test } from 'bun:test'

import { eraseSteps, typedChange } from './typed-text'

test('tells a page what the keyboard changed, and nothing else', () => {
    expect(typedChange('hel', 'hell')).toEqual({ erase: 0, write: 'l' })
    expect(typedChange('hell', 'hel')).toEqual({ erase: 1, write: '' })
    // A correction replaces the end of the word.
    expect(typedChange('I recieve', 'I receive ')).toEqual({ erase: 4, write: 'eive ' })
    // A keyboard that composes rewrites what it had written.
    expect(typedChange('に', '日')).toEqual({ erase: 1, write: '日' })
    expect(typedChange('same', 'same')).toEqual({ erase: 0, write: '' })
})

test('erases an emoji in one step, as a page does, and an accent on its own', () => {
    expect(eraseSteps('a👩‍👩‍👧b')).toEqual(['a', '👩‍👩‍👧', 'b'])
    expect(eraseSteps('👍🏽❤️')).toEqual(['👍🏽', '❤️'])
    expect(eraseSteps('🇫🇷🇯🇵')).toEqual(['🇫🇷', '🇯🇵'])
    expect(eraseSteps('ที่')).toEqual(['ท', 'ี', '่'])
    expect(typedChange('ok 👍🏽', 'ok ')).toEqual({ erase: 1, write: '' })
})
