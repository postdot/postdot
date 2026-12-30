import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { Calendar, calendarLocales } from '@postdot/ui/components/calendar'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    void GlobalRegistrator.unregister()
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

let container: HTMLDivElement
let root: Root

beforeEach(() => {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
})

afterEach(async () => {
    document.documentElement.dir = ''
    await act(async () => {
        root.unmount()
    })
    container.remove()
})

test('calendar inherits RTL document direction so arrow keys move in visual RTL order', async () => {
    document.documentElement.dir = 'rtl'

    await act(async () => {
        root.render(
            <Calendar
                mode="single"
                locale={calendarLocales.ar}
                month={new Date(2026, 4, 15)}
                selected={new Date(2026, 4, 15)}
            />
        )
    })

    const calendarRoot = container.querySelector<HTMLElement>('[data-slot="calendar"]')
    expect(calendarRoot?.getAttribute('dir')).toBe('rtl')

    const day15 = container.querySelector<HTMLButtonElement>('button[data-day="2026-05-15"]')!
    expect(day15).not.toBeNull()
    await act(async () => {
        day15.focus()
    })
    await act(async () => {
        day15.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    })

    // In RTL, ArrowLeft advances visually to the next day (May 16).
    const focused = document.activeElement as HTMLElement | null
    expect(focused?.getAttribute('data-day')).toBe('2026-05-16')
})
