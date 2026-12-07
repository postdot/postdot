import { Type, type Static } from 'typebox'

import { readBoundedRequestBytes } from '../../request-body'

export const browserSetupUrl =
    'https://postdot.app/docs/installation#assistant-browser-sidecar-labs'

const browserReadinessErrorSchema = Type.Object({
    code: Type.Union([
        Type.Literal('invalid_response'),
        Type.Literal('token_rejected'),
        Type.Literal('http_error'),
        Type.Literal('timeout'),
        Type.Literal('connection_failed'),
    ]),
    message: Type.String(),
    httpStatus: Type.Optional(Type.Integer()),
})

export const browserReadinessSchema = Type.Object({
    state: Type.Union([
        Type.Literal('connected'),
        Type.Literal('not_configured'),
        Type.Literal('unreachable'),
    ]),
    label: Type.String(),
    lastError: Type.Union([browserReadinessErrorSchema, Type.Null()]),
    setupUrl: Type.String(),
})

export type BrowserReadiness = Static<typeof browserReadinessSchema>

const labels = {
    connected: 'Browser service connected',
    not_configured: 'Not configured (POSTDOT_BROWSER_URL unset)',
    unreachable: 'Unreachable',
}

export function createBrowserReadiness(config?: { origin: string; token: string }) {
    function result(
        state: BrowserReadiness['state'],
        lastError: BrowserReadiness['lastError'] = null
    ): BrowserReadiness {
        return { state, label: labels[state], lastError, setupUrl: browserSetupUrl }
    }

    const invalidResponse = () =>
        result('unreachable', {
            code: 'invalid_response',
            message: 'The browser service returned an unexpected response',
        })

    async function probe(): Promise<BrowserReadiness> {
        if (!config) return result('not_configured')
        try {
            // An empty command is rejected after authentication and before accessing a
            // profile. The validation response also identifies existing 0.3.0 sidecars.
            const response = await fetch(new URL('/command', config.origin), {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${config.token}`,
                    'content-type': 'application/json',
                },
                body: '{}',
                redirect: 'error',
                signal: AbortSignal.timeout(2_000),
            })
            if (response.status === 400) {
                const body = await readBoundedRequestBytes(response, 1024)
                if (body.ok) {
                    const value: unknown = JSON.parse(new TextDecoder().decode(body.bytes))
                    if (
                        typeof value === 'object' &&
                        value !== null &&
                        'error' in value &&
                        value.error === 'Invalid browser session'
                    )
                        return result('connected')
                }
                void response.body?.cancel().catch(() => {})
                return invalidResponse()
            }
            void response.body?.cancel().catch(() => {})
            if (response.status === 401)
                return result('unreachable', {
                    code: 'token_rejected',
                    message: 'The browser service rejected POSTDOT_BROWSER_TOKEN',
                })
            return result('unreachable', {
                code: 'http_error',
                message: `The browser service returned HTTP ${response.status}`,
                httpStatus: response.status,
            })
        } catch (error) {
            if (error instanceof Error && error.name === 'TimeoutError')
                return result('unreachable', {
                    code: 'timeout',
                    message: 'The browser service did not respond within 2 seconds',
                })
            if (error instanceof SyntaxError) return invalidResponse()
            return result('unreachable', {
                code: 'connection_failed',
                message: 'Could not connect to the browser service',
            })
        }
    }

    let pending: Promise<BrowserReadiness> | undefined
    let cached: { value: BrowserReadiness; until: number } | undefined
    return async () => {
        if (cached && performance.now() < cached.until) return cached.value
        pending ??= probe().then(value => {
            cached = { value, until: performance.now() + 5_000 }
            pending = undefined
            return value
        })
        return pending
    }
}
