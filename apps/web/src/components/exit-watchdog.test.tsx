import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { useExitWatchdog } from '@postdot/ui/motion'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    GlobalRegistrator.unregister()
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

const WATCHDOG_MS = 150

/**
 * A row driven only by the watchdog: `present` is the presence the row would
 * read from AnimatePresence. Holding it false past the timeout is exactly
 * what a stalled exit looks like from the row (motion 12.x can leave an
 * exiting element mounted forever, upstream #4049 and friends), so this
 * drives the net without depending on motion internals; the browser repeats
 * prove the integration.
 */
function Row({ present, label }: { readonly present: boolean; readonly label: string }) {
    const stalled = useExitWatchdog(present, WATCHDOG_MS, label)
    if (stalled) return null
    return <span data-stall-row={label}>{label}</span>
}

async function render(root: ReturnType<typeof createRoot>, element: React.ReactNode) {
    await act(async () => {
        root.render(element)
    })
}

async function wait(ms: number) {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, ms))
    })
}

describe('useExitWatchdog', () => {
    test('a present row never trips the watchdog', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        const container = document.createElement('div')
        document.body.append(container)
        const root = createRoot(container)
        try {
            await render(root, <Row present label="present" />)
            await wait(WATCHDOG_MS * 4)
            expect(container.querySelector('[data-stall-row="present"]')).not.toBeNull()
            expect(warn).not.toHaveBeenCalled()
        } finally {
            warn.mockRestore()
            await act(async () => root.unmount())
            container.remove()
        }
    })

    test('a row still mounted past the timeout renders nothing and logs outside production', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        const container = document.createElement('div')
        document.body.append(container)
        const root = createRoot(container)
        try {
            await render(root, <Row present label="leaving" />)
            await render(root, <Row present={false} label="leaving" />)
            // The exit just started: the row is still mounted.
            expect(container.querySelector('[data-stall-row="leaving"]')).not.toBeNull()
            await wait(WATCHDOG_MS * 4)
            expect(container.querySelector('[data-stall-row="leaving"]')).toBeNull()
            expect(warn).toHaveBeenCalled()
            expect(warn.mock.calls.some(call => String(call[0]).includes('exit stalled'))).toBe(
                true
            )
        } finally {
            warn.mockRestore()
            await act(async () => root.unmount())
            container.remove()
        }
    })

    test('a row that re-enters before the timeout disarms the watchdog', async () => {
        const warn = spyOn(console, 'warn').mockImplementation(() => {})
        const container = document.createElement('div')
        document.body.append(container)
        const root = createRoot(container)
        try {
            await render(root, <Row present label="returning" />)
            await render(root, <Row present={false} label="returning" />)
            await wait(WATCHDOG_MS / 2)
            await render(root, <Row present label="returning" />)
            await wait(WATCHDOG_MS * 4)
            expect(container.querySelector('[data-stall-row="returning"]')).not.toBeNull()
            expect(warn).not.toHaveBeenCalled()
        } finally {
            warn.mockRestore()
            await act(async () => root.unmount())
            container.remove()
        }
    })
})
