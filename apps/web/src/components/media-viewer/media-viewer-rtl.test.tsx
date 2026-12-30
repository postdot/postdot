import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { TooltipProvider } from '@postdot/ui/components/tooltip'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { MediaViewerNavigation } from './media-viewer'
import { mediaViewerArrowKeys, useMediaViewerKeyboard } from './use-media-viewer-keyboard'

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

test('media viewer flips previous/next shortcuts, edge placement, and arrow icons in RTL', async () => {
    document.documentElement.dir = 'rtl'
    const offsets: number[] = []

    await act(async () => {
        root.render(
            <TooltipProvider>
                <MediaViewerNavigation
                    arrowKeys={mediaViewerArrowKeys(true)}
                    onNavigate={offset => offsets.push(offset)}
                />
            </TooltipProvider>
        )
    })

    const previous = container.querySelector<HTMLButtonElement>(
        '[data-media-viewer-previous="true"]'
    )!
    const next = container.querySelector<HTMLButtonElement>('[data-media-viewer-next="true"]')!
    expect(previous).not.toBeNull()
    expect(next).not.toBeNull()

    // In RTL, ArrowRight goes to previous and ArrowLeft goes to next, matching keyboard behavior.
    expect(previous.getAttribute('aria-keyshortcuts')).toBe('ArrowRight')
    expect(next.getAttribute('aria-keyshortcuts')).toBe('ArrowLeft')

    // Edge containers use logical start/end so previous sits on the right edge in RTL.
    expect(previous.parentElement?.className).toContain('start-3')
    expect(next.parentElement?.className).toContain('end-3')

    // Chevron icons mirror in RTL so they point outward toward the direction they move.
    expect(previous.querySelector('svg')?.getAttribute('class')).toContain('rtl:-scale-x-100')
    expect(next.querySelector('svg')?.getAttribute('class')).toContain('rtl:-scale-x-100')

    await act(async () => {
        previous.click()
        next.click()
    })
    expect(offsets).toEqual([-1, 1])
})

test('media viewer keyboard handler maps ArrowLeft to next and ArrowRight to previous in RTL', async () => {
    document.documentElement.dir = 'rtl'
    const calls: string[] = []

    function Harness() {
        useMediaViewerKeyboard(true, {
            onNext: () => calls.push('next'),
            onPrevious: () => calls.push('previous'),
        })
        return <div />
    }

    await act(async () => {
        root.render(<Harness />)
    })

    await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    })
    expect(calls).toEqual(['next', 'previous'])
})
