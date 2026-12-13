import { afterAll, afterEach, beforeAll, beforeEach, expect, spyOn, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act, Suspense, useState, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { LanguageProvider } from '@/lib/i18n'
import { lazyPane } from '@/lib/lazy-pane'
import * as m from '@/paraglide/messages.js'

import { PaneErrorBoundary } from './pane-error-boundary'

// The pane boundary only runs in a browser: React's server renderer rethrows instead of
// rendering a class boundary fallback, so these tests mount the real component.
beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    GlobalRegistrator.unregister()
    // Bun shares one process across test files; leave no React act flag behind.
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

let paneFails = true
let paneRenders = 0
let mounted: { readonly container: HTMLElement; readonly root: Root } | null = null

beforeEach(() => {
    paneFails = true
    paneRenders = 0
})

afterEach(async () => {
    if (mounted === null) return
    const { container, root } = mounted
    await act(async () => root.unmount())
    container.remove()
    mounted = null
})

function Pane(): ReactNode {
    return <p>Conversation ready</p>
}

function RecoveringPane(): ReactNode {
    if (paneFails) throw new Error('Cannot read properties of undefined')
    paneRenders += 1
    return <Pane />
}

/** An ordinary render error whose message happens to read like a stale chunk. */
function ConfusingFailure(): ReactNode {
    throw new Error('The draft editor state failed to import and loading chunk data was dropped')
}

/** A pane the shell hides when the person closes it, as `DashboardShell` does. */
function CloseableHost({ onClose }: { readonly onClose: () => void }) {
    const [open, setOpen] = useState(true)
    return (
        <div>
            <Pane />
            {open ? (
                <PaneErrorBoundary
                    onClose={() => {
                        setOpen(false)
                        onClose()
                    }}>
                    <RecoveringPane />
                </PaneErrorBoundary>
            ) : (
                <p>Pane closed</p>
            )}
        </div>
    )
}

async function render(node: ReactNode) {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container, {
        // A caught pane failure is the expected state here, not test noise.
        onCaughtError() {},
        onUncaughtError() {},
        onRecoverableError() {},
    })
    mounted = { container, root }
    await show(node)
    return {
        container,
        rerender: show,
        async click(name: string) {
            await act(async () => findButton(container, name).click())
        },
    }
}

async function show(node: ReactNode) {
    if (mounted === null) throw new Error('Nothing is mounted')
    const { root } = mounted
    await act(async () => root.render(<LanguageProvider>{node}</LanguageProvider>))
}

function findButton(container: HTMLElement, name: string): HTMLButtonElement {
    const button = [...container.querySelectorAll('button')].find(
        candidate => candidate.textContent?.trim() === name
    )
    if (button === undefined) throw new Error(`No button labelled "${name}"`)
    return button
}

function alertRegion(container: HTMLElement): Element | null {
    return container.querySelector('[role="alert"]')
}

test('renders the pane content while nothing fails', async () => {
    const pane = await render(
        <PaneErrorBoundary>
            <Pane />
        </PaneErrorBoundary>
    )

    expect(alertRegion(pane.container)).toBeNull()
    expect(pane.container.textContent).toContain('Conversation ready')
})

test('a failing pane keeps its alert beside the rest of the dashboard', async () => {
    const pane = await render(
        <div>
            <section aria-label="Composer">
                <textarea aria-label="Post text" />
            </section>
            <PaneErrorBoundary onClose={() => {}}>
                <RecoveringPane />
            </PaneErrorBoundary>
        </div>
    )

    const alert = alertRegion(pane.container)
    expect(alert).not.toBeNull()
    expect(alert?.textContent).toContain(m.common_error_description())
    expect(pane.container.querySelector('textarea[aria-label="Post text"]')).not.toBeNull()
})

test('retry renders the pane again and clears the alert once it loads', async () => {
    const pane = await render(
        <PaneErrorBoundary onClose={() => {}}>
            <RecoveringPane />
        </PaneErrorBoundary>
    )
    expect(alertRegion(pane.container)).not.toBeNull()

    paneFails = false
    await pane.click(m.common_retry())

    expect(alertRegion(pane.container)).toBeNull()
    expect(pane.container.textContent).toContain('Conversation ready')
    expect(paneRenders).toBeGreaterThan(0)
})

test('a rejected lazy chunk reloads instead of remounting the cached rejection', async () => {
    const reload = spyOn(window.location, 'reload').mockImplementation(() => {})
    const MissingPane = lazyPane<{ readonly visible?: boolean }>(() =>
        Promise.reject(new Error('Failed to fetch dynamically imported module'))
    )
    try {
        const pane = await render(
            <Suspense fallback={<p>Loading…</p>}>
                <PaneErrorBoundary>
                    <MissingPane />
                </PaneErrorBoundary>
            </Suspense>
        )
        expect(alertRegion(pane.container)).not.toBeNull()

        await pane.click(m.common_retry())

        expect(reload).toHaveBeenCalledTimes(1)
        expect(alertRegion(pane.container)).not.toBeNull()
    } finally {
        reload.mockRestore()
    }
})

test('a render error that only reads like a chunk failure retries in place', async () => {
    const reload = spyOn(window.location, 'reload').mockImplementation(() => {})
    try {
        const pane = await render(
            <PaneErrorBoundary>
                <ConfusingFailure />
            </PaneErrorBoundary>
        )
        expect(alertRegion(pane.container)).not.toBeNull()

        await pane.click(m.common_retry())

        expect(reload).not.toHaveBeenCalled()
        expect(alertRegion(pane.container)).not.toBeNull()
    } finally {
        reload.mockRestore()
    }
})

test('close clears the alert and hands the pane back to the shell', async () => {
    let closed = 0
    const pane = await render(<CloseableHost onClose={() => (closed += 1)} />)
    expect(alertRegion(pane.container)).not.toBeNull()

    await pane.click(m.common_close())

    expect(closed).toBe(1)
    expect(alertRegion(pane.container)).toBeNull()
    expect(pane.container.textContent).toContain('Pane closed')
})

test('a pane without a close action offers only the recovery it can honour', async () => {
    const pane = await render(
        <PaneErrorBoundary>
            <RecoveringPane />
        </PaneErrorBoundary>
    )

    expect(findButton(pane.container, m.common_retry())).toBeDefined()
    expect(pane.container.textContent).not.toContain(m.common_close())
})

test('reopening the pane clears the failure left by the previous attempt', async () => {
    const pane = await render(
        <PaneErrorBoundary resetKey="closed">
            <RecoveringPane />
        </PaneErrorBoundary>
    )
    expect(alertRegion(pane.container)).not.toBeNull()

    paneFails = false
    await pane.rerender(
        <PaneErrorBoundary resetKey="open">
            <RecoveringPane />
        </PaneErrorBoundary>
    )

    expect(alertRegion(pane.container)).toBeNull()
    expect(pane.container.textContent).toContain('Conversation ready')
})

test('a caught pane failure reaches the error reporting channel with its component stack', async () => {
    const reported: unknown[] = []
    const listener = (event: Event) => reported.push((event as CustomEvent<unknown>).detail)
    window.addEventListener('postdot:route-error', listener)
    try {
        await render(
            <PaneErrorBoundary>
                <RecoveringPane />
            </PaneErrorBoundary>
        )
    } finally {
        window.removeEventListener('postdot:route-error', listener)
    }

    const detail = reported[0] as (Error & { readonly componentStack?: string }) | undefined
    expect(detail).toBeInstanceOf(Error)
    expect(detail?.message).toContain('Cannot read properties of undefined')
    expect(typeof detail?.componentStack).toBe('string')
})

test('separator chrome fails quietly without taking the pane layout down', async () => {
    const pane = await render(
        <div>
            <PaneErrorBoundary chrome>
                <ConfusingFailure />
            </PaneErrorBoundary>
            <Pane />
        </div>
    )

    expect(alertRegion(pane.container)).toBeNull()
    expect(pane.container.textContent).toContain('Conversation ready')
})

test('separator chrome recovers when the browser scope changes', async () => {
    const pane = await render(
        <PaneErrorBoundary chrome resetKey="project-a">
            <RecoveringPane />
        </PaneErrorBoundary>
    )
    expect(pane.container.textContent).toBe('')

    paneFails = false
    await pane.rerender(
        <PaneErrorBoundary chrome resetKey="project-b">
            <RecoveringPane />
        </PaneErrorBoundary>
    )

    expect(pane.container.textContent).toContain('Conversation ready')
})
