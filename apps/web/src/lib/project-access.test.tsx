import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import { useQuery } from '@tanstack/react-query'
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'

import { ApiError } from './api-error'
import { useProjectAccess } from './project-access'
import { ProjectRealtimeProvider, projectQueryKeys } from './project-realtime'

/**
 * The editor 404 storm: a project sub-resource answering 404 while the
 * membership read still confirms the same role must verify once and stop.
 * Refetching every project read or restarting realtime after that check
 * reconnects the stream, which invalidates the editor reads, which refuse
 * again and loop forever. The fake event source opens on every (re)connect,
 * exactly like the production stream does after a restart.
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
const realEventSource = globalThis.EventSource
let membershipCalls = 0
let membershipStatus = 200
let eventSourceBehavior: 'open' | 'error' = 'open'

class FakeEventSource {
    private readonly listeners = new Map<string, Set<(event: MessageEvent<string>) => void>>()

    constructor(readonly url: string) {}

    addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
        const listeners = this.listeners.get(type) ?? new Set()
        listeners.add(listener)
        this.listeners.set(type, listeners)
        if (type === eventSourceBehavior) {
            queueMicrotask(() => {
                if (this.listeners.get(type)?.has(listener))
                    listener(new MessageEvent(type, { data: '' }))
            })
        }
    }

    close(): void {
        this.listeners.clear()
    }
}

function stubFetchAndEventSource() {
    globalThis.EventSource = FakeEventSource as unknown as typeof EventSource
    globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input)
        if (url.includes('/membership')) {
            membershipCalls++
            const body =
                membershipStatus === 200
                    ? {
                          membership: {
                              userId: 'user-1',
                              role: 'owner',
                              state: 'active',
                              joinedAt: 1,
                          },
                      }
                    : { error: { code: 'not_found', message: 'Project membership not found' } }
            return new Response(JSON.stringify(body), {
                status: membershipStatus,
                headers: { 'content-type': 'application/json' },
            })
        }
        throw new Error(`Unexpected fetch ${url}`)
    }) as typeof fetch
}

let root: Root | null = null
let container: HTMLDivElement | null = null

afterEach(async () => {
    if (root !== null) {
        const mounted = root
        root = null
        await act(async () => mounted.unmount())
    }
    container?.remove()
    container = null
    globalThis.fetch = realFetch
    globalThis.EventSource = realEventSource
    membershipCalls = 0
    membershipStatus = 200
    eventSourceBehavior = 'open'
})

function QuietProbe({
    projectId,
    initialRole = 'owner',
}: {
    projectId: string
    initialRole?: 'owner' | 'editor'
}) {
    const access = useProjectAccess(projectId, initialRole)
    return <span data-status={access.status}>{access.status}</span>
}

function Probe({
    projectId,
    initialRole = 'owner',
}: {
    projectId: string
    initialRole?: 'owner' | 'editor'
}) {
    const access = useProjectAccess(projectId, initialRole)
    const failing = useQuery({
        queryKey: [
            ...projectQueryKeys.publicationEditor(projectId, 'publication-1'),
            'missing-sub-resource',
        ],
        queryFn: async () => {
            throw new ApiError(404, 'not_found', 'gone')
        },
        retry: false,
    })
    return (
        <div>
            <span data-status={access.status}>{access.status}</span>
            <span data-failing={failing.isError ? 'error' : 'ok'}>
                {failing.isError ? 'error' : 'ok'}
            </span>
        </div>
    )
}

async function renderProbe(element: ReactNode, projectId: string) {
    container = document.createElement('div')
    document.body.append(container)
    root = createRoot(container)
    await act(async () => {
        root!.render(
            <ProjectRealtimeProvider projectId={projectId}>{element}</ProjectRealtimeProvider>
        )
    })
}

async function settle() {
    for (let attempt = 0; attempt < 20; attempt++) {
        await act(async () => {
            await Promise.resolve()
        })
    }
}

describe('project access verification loop', () => {
    test('a project 404 with unchanged membership verifies at most once', async () => {
        stubFetchAndEventSource()
        await renderProbe(<Probe projectId="project-1" />, 'project-1')
        await settle()
        expect(container!.querySelector('[data-status]')?.textContent).toBe('confirmed')
        expect(container!.querySelector('[data-failing]')?.textContent).toBe('error')
        expect(membershipCalls).toBe(1)
    })

    test('a role change still reconciles, restarts, then settles', async () => {
        stubFetchAndEventSource()
        await renderProbe(<Probe initialRole="editor" projectId="project-1" />, 'project-1')
        await settle()
        expect(container!.querySelector('[data-status]')?.textContent).toBe('confirmed')
        // One reconciling verification for the role change, then one
        // restore-only verification for the refusal its restart refetch
        // surfaces. Never a third: the loop is broken.
        expect(membershipCalls).toBe(2)
    })

    test('a genuine membership refusal still denies access', async () => {
        stubFetchAndEventSource()
        membershipStatus = 404
        await renderProbe(<Probe projectId="project-1" />, 'project-1')
        await settle()
        expect(container!.querySelector('[data-status]')?.textContent).toBe('denied')
        expect(membershipCalls).toBe(1)
    })

    test('a refused SSE handshake before first open verifies membership and denies access', async () => {
        stubFetchAndEventSource()
        eventSourceBehavior = 'error'
        membershipStatus = 404
        await renderProbe(<QuietProbe projectId="project-1" />, 'project-1')
        await settle()
        expect(container!.querySelector('[data-status]')?.textContent).toBe('denied')
        expect(membershipCalls).toBe(1)
    })
})
