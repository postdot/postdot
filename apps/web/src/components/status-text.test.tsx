import { afterAll, beforeAll, describe, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { useMotionFeaturesReady } from '@postdot/ui/motion'
import type { ReactNode } from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'

import { LanguageProvider } from '@/lib/i18n'

import { PublicationStatus, publicationStateLabel } from './dashboard-publication-parts'
import { statusWordRollMotion } from './status-text'
import { StatusWordRoll } from './status-word-roll'

function render(element: ReactNode) {
    return renderToStaticMarkup(<LanguageProvider>{element}</LanguageProvider>)
}

/** Every key whose name starts with scale, at any depth of the contract. */
function scaleKeys(value: unknown): string[] {
    if (value === null || typeof value !== 'object') return []
    return Object.entries(value).flatMap(([key, nested]) => [
        ...(key.startsWith('scale') ? [key] : []),
        ...scaleKeys(nested),
    ])
}

describe('statusWordRollMotion', () => {
    test('the word travels vertically on spring crisp, with no scale anywhere', () => {
        const roll = statusWordRollMotion(false)
        expect(roll.initial).toEqual({ y: '100%', opacity: 0 })
        expect(roll.exit.y).toBe('-100%')
        expect(roll.transition).toMatchObject({
            type: 'spring',
            stiffness: 500,
            damping: 40,
            mass: 1,
        })
        expect(scaleKeys(roll)).toEqual([])
    })

    test('reduced motion collapses to an instant swap with no travel', () => {
        const roll = statusWordRollMotion(true)
        expect(roll.initial).toBe(false)
        expect(roll.exit.y).toBe(0)
        expect(roll.exit.transition.duration).toBe(0.01)
        expect(roll.transition).toEqual({ duration: 0.01 })
        expect(scaleKeys(roll)).toEqual([])
    })
})

describe('StatusWordRoll', () => {
    test('renders the word in a clipped slot that carries the tone', () => {
        const html = render(<StatusWordRoll word="Scheduled" tone="progress" variant="chip" />)
        expect(html).toContain('Scheduled')
        expect(html).toContain('data-status-tone="progress"')
        expect(html).toContain('overflow-hidden')
    })
})

describe('PublicationStatus', () => {
    test('the roll is opt-in and lazy: the static mark never carries the runtime', () => {
        const label = publicationStateLabel('scheduled')
        // Server markup renders the Suspense fallback, which is the plain mark:
        // the rolling component only exists in the async chunk.
        const rolled = render(<PublicationStatus state="scheduled" variant="chip" roll />)
        expect(rolled).toContain(label)
        expect(rolled).not.toContain('overflow-hidden')
        const plain = render(<PublicationStatus state="scheduled" variant="chip" />)
        expect(plain).toContain(label)
        expect(plain).not.toContain('overflow-hidden')
    })
})

// The exit surface is a client behavior: presence flips the moment AnimatePresence
// keeps a removed child for its exit, so the DOM test drives a real word change.
// The word change must happen only after the async domMax features are ready:
// StatusWordRoll mounts no AnimatePresence until useMotionFeaturesReady() flips,
// because a word mounted inside AnimatePresence before the features register
// holds no presence child and is evicted in the same commit as the swap. The
// probe below waits on that same hook. Registration precedes the gate by
// construction: LazyMotion and the hook share one promise (prefetch.ts) and
// LazyMotion's effect subscribes first, so its registration callback runs
// before the hook flips ready.
// requestAnimationFrame is frozen so no exit animation can complete mid-test and
// the leaving word is always observed mid-exit. The complement — the leaving word
// is actually unmounted once its exit completes — cannot be asserted in this
// environment: bun exposes no requestAnimationFrame and no window when motion-dom
// loads, so the frame loop never runs here and no exit ever completes. That
// assertion lives in the browser specs (queue-bulk-actions and web-122-home-states
// count rows and links across view switches, which is exactly what a stranded
// exiting element breaks).
beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    window.requestAnimationFrame = () => 0
})

afterAll(() => {
    GlobalRegistrator.unregister()
    // Bun shares one process across test files; leave no React act flag behind.
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

const probe = { featuresReady: false }

/** Mirrors the gate inside StatusWordRoll so the test waits on the component's own signal. */
function FeaturesReadyProbe() {
    probe.featuresReady = useMotionFeaturesReady()
    return null
}

/** Read through a call so control-flow narrowing sees the declared boolean, not the last assigned literal. */
function probeFeaturesReady(): boolean {
    return probe.featuresReady
}

describe('StatusWordRoll exit surface', () => {
    test('the word sliding out leaves every query and interaction surface at once', async () => {
        probe.featuresReady = false
        const container = document.createElement('div')
        document.body.append(container)
        const root = createRoot(container)
        try {
            await act(async () => {
                root.render(
                    <>
                        <StatusWordRoll word="Scheduled" tone="progress" />
                        <FeaturesReadyProbe />
                    </>
                )
            })
            // A cold LazyMotion swaps immediately. Wait until the gate inside
            // StatusWordRoll has opened (the probe reads the same hook), so
            // the leaving word was mounted post-features inside
            // AnimatePresence and this change exercises the animated path.
            // Each round yields a macrotask inside act(): an empty act drains
            // microtasks only, while the feature chunk load needs event-loop
            // turns — a bounded microtask spin exhausts itself before the
            // import resolves on a busy runner. The bun test timeout bounds
            // the wait; the condition, not a tick count, ends it.
            while (!probeFeaturesReady()) {
                await act(async () => {
                    await new Promise<void>(resolve => setTimeout(resolve, 0))
                })
            }
            expect(probeFeaturesReady()).toBe(true)
            await act(async () => {
                root.render(<StatusWordRoll word="Published" tone="positive" />)
            })
            const words = [...container.querySelectorAll('span')]
            const leaving = words.find(span => span.textContent === 'Scheduled')
            const arriving = words.find(span => span.textContent === 'Published')
            // The old word is still mounted mid-exit, already out of every surface.
            expect(leaving).toBeDefined()
            expect(leaving?.getAttribute('aria-hidden')).toBe('true')
            expect(leaving?.hasAttribute('inert')).toBe(true)
            // The arriving word keeps its natural surface.
            expect(arriving).toBeDefined()
            expect(arriving?.getAttribute('aria-hidden')).toBeNull()
            expect(arriving?.hasAttribute('inert')).toBe(false)
        } finally {
            await act(async () => root.unmount())
            container.remove()
        }
    })
})
