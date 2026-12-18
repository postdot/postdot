import { describe, expect, test } from 'bun:test'

import type { ReactNode } from 'react'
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
