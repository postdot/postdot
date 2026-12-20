import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'

import { ComposerAssistProposalCard } from '@/components/composer-assist'
import { composerAssistInlineAcceptRefused } from '@/lib/composer-assist-guards'
import { LanguageProvider } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { InlineComposerAssist } from './composer-assist-inline'
import { GenerateAltTextButton } from './generate-alt-text-button'

/**
 * The Phase 2A surfaces: the inline spark on a thread reply / first-comment field and
 * the alt-text spark beside an image's alt field. Both hide unless writing help is
 * available, and the inline accept refuses once the text moved since the proposal.
 */

beforeAll(() => {
    GlobalRegistrator.register()
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
})

afterAll(() => {
    GlobalRegistrator.unregister()
    Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT')
})

const realFetch = globalThis.fetch
let proposalBodies: unknown[] = []

function stubFetch(options: { readonly available?: boolean; readonly proposedText?: string }) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const reply = (body: unknown, status = 200) =>
            new Response(JSON.stringify(body), {
                status,
                headers: { 'content-type': 'application/json' },
            })
        if (url.includes('/api/assistant/composer-assist/status')) {
            return options.available === false
                ? reply({ available: false, optedOut: false, usage: {} })
                : reply({ available: true, optedOut: false, usage: {} })
        }
        if (url.includes('/api/assistant/composer-assist/alt-text')) {
            return reply({ assetId: 'asset-1', proposedText: options.proposedText ?? 'alt text' })
        }
        if (url.includes('/api/assistant/composer-assist')) {
            const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
            proposalBodies.push(body)
            return reply({
                kind: 'single',
                action: body.action,
                scope: { kind: 'shared' },
                field: 'body',
                originalText: body.text,
                proposedText: options.proposedText ?? 'better text',
                warnings: [],
                ...(body.instruction ? { instruction: body.instruction } : {}),
            })
        }
        return reply({}, 404)
    }) as typeof fetch
}

beforeEach(() => {
    proposalBodies = []
})

afterEach(() => {
    globalThis.fetch = realFetch
    document.body.innerHTML = ''
})

function frame(element: ReactNode) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    return (
        <QueryClientProvider client={client}>
            <LanguageProvider>{element}</LanguageProvider>
        </QueryClientProvider>
    )
}

let mounted: { readonly container: HTMLElement; readonly root: Root } | null = null

async function mount(element: ReactNode) {
    const container = document.createElement('div')
    document.body.append(container)
    const root = createRoot(container)
    mounted = { container, root }
    await act(async () => {
        root.render(frame(element))
    })
    return container
}

async function flush() {
    await act(async () => {
        await new Promise(resolve => setTimeout(resolve, 0))
    })
}

async function rerender(element: ReactNode) {
    if (mounted === null) throw new Error('not mounted')
    await act(async () => {
        mounted!.root.render(frame(element))
    })
}

async function unmount() {
    if (mounted === null) return
    await act(async () => {
        mounted!.root.unmount()
    })
    mounted = null
}

function buttonByText(text: string): HTMLButtonElement {
    const found = [...document.querySelectorAll('button')].find(
        button => button.textContent?.trim() === text
    )
    if (!(found instanceof HTMLButtonElement)) throw new Error(`no button ${text}`)
    return found
}

describe('proposal card custom echo', () => {
    test('shows the instruction the proposal followed', () => {
        const html = renderToStaticMarkup(
            <LanguageProvider>
                <ComposerAssistProposalCard
                    proposal={{
                        kind: 'single',
                        action: 'custom',
                        scope: { kind: 'shared' },
                        field: 'body',
                        originalText: 'hello there',
                        proposedText: 'hi there',
                        warnings: [],
                        instruction: 'make it punchier',
                    }}
                    pending={false}
                    error={null}
                    onAccept={() => undefined}
                    onRetry={() => undefined}
                    onDismiss={() => undefined}
                />
            </LanguageProvider>
        )
        expect(html).toContain('Your instruction: make it punchier')
    })
})

describe('inline composer assist', () => {
    test('hides the spark when writing help is unavailable', async () => {
        stubFetch({ available: false })
        const container = await mount(
            <InlineComposerAssist
                projectId="project-1"
                text="hello there"
                disabled={false}
                onAccept={() => undefined}
            />
        )
        await flush()
        expect(
            container.querySelector(`button[aria-label="${m.composer_assist_spark_label()}"]`)
        ).toBeNull()
        await unmount()
    })

    test('shows the spark on writable text and hides it on empty or disabled fields', async () => {
        stubFetch({})
        const container = await mount(
            <InlineComposerAssist
                projectId="project-1"
                text="hello there"
                disabled={false}
                onAccept={() => undefined}
            />
        )
        await flush()
        expect(
            container.querySelector(`button[aria-label="${m.composer_assist_spark_label()}"]`)
        ).not.toBeNull()
        await rerender(
            <InlineComposerAssist
                projectId="project-1"
                text=""
                disabled={false}
                onAccept={() => undefined}
            />
        )
        await flush()
        expect(
            container.querySelector(`button[aria-label="${m.composer_assist_spark_label()}"]`)
        ).toBeNull()
        await rerender(
            <InlineComposerAssist
                projectId="project-1"
                text="hello there"
                disabled
                onAccept={() => undefined}
            />
        )
        await flush()
        expect(
            container.querySelector(`button[aria-label="${m.composer_assist_spark_label()}"]`)
        ).toBeNull()
        await unmount()
    })
})

describe('inline accept guard', () => {
    const base = {
        snapshotText: 'hello there',
        currentText: 'hello there',
        proposalOriginalText: 'hello there',
        optedOut: false,
        writable: true,
    }

    test('accepts only while the text, the proposal and the opt-out still match', () => {
        expect(composerAssistInlineAcceptRefused(base)).toBe(false)
        expect(
            composerAssistInlineAcceptRefused({ ...base, currentText: 'hello there, edited' })
        ).toBe(true)
        expect(
            composerAssistInlineAcceptRefused({ ...base, proposalOriginalText: 'other text' })
        ).toBe(true)
        expect(composerAssistInlineAcceptRefused({ ...base, optedOut: true })).toBe(true)
        expect(composerAssistInlineAcceptRefused({ ...base, writable: false })).toBe(true)
    })
})

describe('generate alt text button', () => {
    test('fills the alt field with the proposal for review', async () => {
        stubFetch({ proposedText: 'A red kite over a field' })
        const generated: string[] = []
        await mount(
            <GenerateAltTextButton
                projectId="project-1"
                assetId="asset-1"
                filename="kite.jpg"
                onGenerated={text => generated.push(text)}
            />
        )
        await flush()
        await act(async () => {
            buttonByText(m.composer_assist_generate_alt_text()).click()
        })
        await flush()
        expect(generated).toEqual(['A red kite over a field'])
        await unmount()
    })

    test('hides when writing help is unavailable', async () => {
        stubFetch({ available: false })
        const container = await mount(
            <GenerateAltTextButton
                projectId="project-1"
                assetId="asset-1"
                onGenerated={() => undefined}
            />
        )
        await flush()
        expect(container.textContent).not.toContain(m.composer_assist_generate_alt_text())
        await unmount()
    })
})
