import type { PostdotAuth } from '@postdot/auth'
import type { InstallationLabsSettingsStore } from '@postdot/db'
import { Elysia } from 'elysia'

import { requireLabsFeature } from '../labs/gate'
import { AssistantBrowserError, type AssistantBrowser } from './browser'
import { assistantUnauthorized, assistantUserId } from './session'

const hidden = { detail: { hide: true } }
const studioCommands = new Set([
    'take',
    'heartbeat',
    'release',
    'resume',
    'screenshot',
    'open',
    'click',
    'type',
    'press',
    'scroll',
    'delete',
])

export function createAssistantBrowserRoutes(options: {
    auth: PostdotAuth
    browser?: AssistantBrowser
    enabled: () => boolean
    labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    origins: readonly string[]
    requiresTwoFactorSetup: (userId: string) => Promise<boolean>
    initializeAccess: (userId: string) => Promise<void>
    /**
     * Called after a live-view action that would submit, so the runtime can
     * anchor a later recorded publication to the page it reached.
     */
    onStudioSubmit?: (
        userId: string,
        profile: string,
        pageUrl: string | null
    ) => void | Promise<void>
}) {
    return new Elysia({ name: 'postdot-assistant-browser' }).post(
        '/api/assistant/browser',
        hidden,
        async ({ request }) => {
            const userId = await assistantUserId(options.auth, request)
            if (userId === null) return assistantUnauthorized()
            if (await options.requiresTwoFactorSetup(userId)) {
                return new Response(null, { status: 403 })
            }
            const blocked = await requireLabsFeature(options.labsSettings, 'assistant-browser')
            if (blocked !== null) {
                return Response.json(blocked, {
                    status: 403,
                    headers: { 'cache-control': 'no-store' },
                })
            }
            if (!options.browser || !options.enabled()) return new Response(null, { status: 404 })
            const origin = request.headers.get('origin')
            if (!origin || !options.origins.includes(origin)) {
                return new Response(null, { status: 403 })
            }
            if (!request.headers.get('content-type')?.startsWith('application/json')) {
                return new Response(null, { status: 415 })
            }
            const input: unknown = await request.json().catch(() => null)
            if (typeof input !== 'object' || input === null || Array.isArray(input)) {
                return new Response(null, { status: 400 })
            }
            const { profile, action, ...args } = input as Record<string, unknown>
            if (
                typeof profile !== 'string' ||
                typeof action !== 'string' ||
                !studioCommands.has(action)
            ) {
                return new Response(null, { status: 400 })
            }
            // Only pointer coordinates are accepted from the live display.
            delete args.selector
            try {
                if (action === 'take') await options.initializeAccess(userId)
                // Best effort: learn whether this live-view action submits,
                // so the page it reaches can anchor a recorded publication.
                // The person is driving, so a failed probe never blocks it.
                let studioWouldSubmit = false
                if (action === 'click' || action === 'press' || action === 'type') {
                    try {
                        const probeInput =
                            action === 'press'
                                ? { key: args.key }
                                : action === 'type'
                                  ? typeof args.text === 'string' && args.text.includes('\n')
                                      ? { key: 'Enter' }
                                      : undefined
                                  : { x: args.x, y: args.y }
                        if (probeInput !== undefined) {
                            const probe = await options.browser(
                                userId,
                                profile,
                                'studio',
                                'probeSubmit',
                                probeInput
                            )
                            studioWouldSubmit = probe.wouldSubmit === true
                        }
                    } catch {
                        // The live-view action still runs below.
                    }
                }
                const result = await options.browser(userId, profile, 'studio', action, args)
                if (studioWouldSubmit) {
                    try {
                        await options.onStudioSubmit?.(
                            userId,
                            profile,
                            typeof result.url === 'string' ? result.url : null
                        )
                    } catch {
                        // Anchoring is best effort; the action already happened.
                    }
                }
                return Response.json(result, { headers: { 'cache-control': 'no-store' } })
            } catch (error) {
                if (!(error instanceof AssistantBrowserError)) throw error
                return Response.json(
                    {
                        error: error.message,
                        ...(error.code ? { code: error.code } : {}),
                    },
                    { status: error.status }
                )
            }
        }
    )
}
