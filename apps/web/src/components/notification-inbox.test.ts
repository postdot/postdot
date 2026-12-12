import { expect, test } from 'bun:test'

import { closePanelOnEscape } from './notification-inbox'

test('Escape closes the notifications panel', () => {
    let closed = 0
    closePanelOnEscape({ key: 'Escape' }, () => {
        closed += 1
    })
    expect(closed).toBe(1)
})

test('other keys leave the notifications panel open', () => {
    let closed = 0
    for (const key of ['Tab', 'Enter', 'a', 'ArrowDown']) {
        closePanelOnEscape({ key }, () => {
            closed += 1
        })
    }
    expect(closed).toBe(0)
})
