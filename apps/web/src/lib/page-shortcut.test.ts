import { expect, test } from 'bun:test'

import { createPageShortcutGuard } from './page-shortcut'

const key = (letter: string, timeStamp: number, over: Partial<KeyboardEvent> = {}) =>
    ({ key: letter, timeStamp, target: null, ...over }) as KeyboardEvent

test('a letter alone is a shortcut, a letter inside a word is text', () => {
    const isShortcut = createPageShortcutGuard()
    expect(isShortcut(key('i', 5_000), 'i')).toBe(true)
    // "reveali": the field froze after "reveal" and the page now receives the rest.
    expect(isShortcut(key('l', 9_000), 'i')).toBe(false)
    expect(isShortcut(key('i', 9_080), 'i')).toBe(false)
    expect(isShortcut(key('i', 12_000), 'i')).toBe(true)
})

test('modified and composed keys never count', () => {
    for (const over of [
        { ctrlKey: true },
        { metaKey: true },
        { shiftKey: true },
        { isComposing: true },
    ])
        expect(createPageShortcutGuard()(key('i', 5_000, over), 'i')).toBe(false)
})
