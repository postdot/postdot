import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import type { MediaReference } from '@/lib/api'
import type { LanguageProvider as LanguageProviderType } from '@/lib/i18n'

import type { MediaViewer as MediaViewerType } from './media-viewer'
import type { useMediaViewerKeyboard as useMediaViewerKeyboardType } from './use-media-viewer-keyboard'

let LanguageProvider: typeof LanguageProviderType
let MediaViewer: typeof MediaViewerType
let useMediaViewerKeyboard: typeof useMediaViewerKeyboardType

beforeAll(async () => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    ;({ LanguageProvider } = await import('@/lib/i18n'))
    ;({ MediaViewer } = await import('./media-viewer'))
    ;({ useMediaViewerKeyboard } = await import('./use-media-viewer-keyboard'))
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

function makeAsset(id: string): MediaReference {
    return {
        asset: {
            id,
            projectId: 'proj_1',
            originalFilename: `${id}.png`,
            mimeType: 'image/png',
            byteSize: 1024,
            status: 'ready',
            altText: null,
            createdAt: 1,
            updatedAt: 1,
            deletedAt: null,
            mediaFamily: 'image',
        },
        representations: [
            {
                id: `rep_${id}`,
                assetId: id,
                kind: 'original',
                mimeType: 'image/png',
                byteSize: 1024,
                width: 800,
                height: 600,
                durationMs: null,
                pageCount: null,
                isAnimated: false,
                status: 'ready',
                createdAt: 1,
                family: 'image',
                url: `/media/${id}.png`,
            },
        ],
    } as unknown as MediaReference
}

test('media viewer flips previous/next shortcuts, edge placement, and arrow icons in RTL', async () => {
    const first = makeAsset('first')
    const second = makeAsset('second')
    const seen: string[] = []

    await act(async () => {
        root.render(
            <LanguageProvider>
                <MediaViewer
                    open
                    asset={first}
                    assets={[first, second]}
                    onAssetChange={next => seen.push(next.asset.id)}
                    onOpenChange={() => {}}
                />
            </LanguageProvider>
        )
    })
    document.documentElement.dir = 'rtl'
    await act(async () => {
        root.render(
            <LanguageProvider>
                <MediaViewer
                    open
                    asset={first}
                    assets={[first, second]}
                    onAssetChange={next => seen.push(next.asset.id)}
                    onOpenChange={() => {}}
                />
            </LanguageProvider>
        )
    })

    const previous = document.querySelector<HTMLButtonElement>(
        '[data-media-viewer-previous="true"]'
    )!
    const next = document.querySelector<HTMLButtonElement>('[data-media-viewer-next="true"]')!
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
