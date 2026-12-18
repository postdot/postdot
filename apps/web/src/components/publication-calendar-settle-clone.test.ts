import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'

import { prepareSettleClone } from './publication-calendar-settle-clone'

beforeAll(() => GlobalRegistrator.register())
afterAll(() => GlobalRegistrator.unregister())

describe('prepareSettleClone', () => {
    test('drops the flight-hiding inline opacity so the ghost stays visible', () => {
        const source = document.createElement('div')
        source.setAttribute('data-event-key', 'evt-1')
        source.setAttribute('data-event-id', 'pub-1')
        source.setAttribute('data-slot', 'event-calendar-event')
        source.style.opacity = '0'
        source.textContent = 'Tide tables'

        const clone = prepareSettleClone(source)

        expect(clone.style.opacity).toBe('')
        expect(clone.getAttribute('data-event-key')).toBeNull()
        expect(clone.getAttribute('data-event-id')).toBeNull()
        expect(clone.getAttribute('data-slot')).toBeNull()
        expect(clone.getAttribute('aria-hidden')).toBe('true')
        expect(clone.style.pointerEvents).toBe('none')
        expect(clone.style.width).toBe('100%')
        expect(clone.textContent).toBe('Tide tables')
        // The source keeps its own hiding opacity; only the clone is cleared.
        expect(source.style.opacity).toBe('0')
    })

    test('a source without the hiding opacity clones unchanged in visibility', () => {
        const source = document.createElement('div')
        source.textContent = 'Harbor ferry notes'
        const clone = prepareSettleClone(source)
        expect(clone.style.opacity).toBe('')
        expect(clone.textContent).toBe('Harbor ferry notes')
    })
})
