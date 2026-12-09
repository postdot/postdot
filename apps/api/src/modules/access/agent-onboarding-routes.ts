import type { AgentOnboardingStore } from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'

const errorResponse = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

const agentOnboardingStateSchema = Type.Object({
    dismissed: Type.Boolean(),
    dismissedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

/**
 * The "Connect your agent" pill dismissal, kept per user on the server so it
 * survives devices. Session-only: API keys hold no capability for this path,
 * so the key capability map refuses them before these handlers run.
 */
export function registerAgentOnboardingRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    onboarding: AgentOnboardingStore,
    now: () => number = Date.now
) {
    return app
        .get(
            '/api/agent-onboarding',
            {
                auth: true,
                response: {
                    200: agentOnboardingStateSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getAgentOnboardingState',
                    summary: 'Read whether the current user dismissed the agent connection prompt',
                    tags: ['Access'],
                },
            },
            async ({ user }) => {
                const dismissedAt = await onboarding.readDismissedAt(user.id)
                return { dismissed: dismissedAt !== null, dismissedAt }
            }
        )
        .put(
            '/api/agent-onboarding',
            {
                auth: true,
                body: Type.Object({ dismissed: Type.Boolean() }),
                response: {
                    200: agentOnboardingStateSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'setAgentOnboardingDismissal',
                    summary: 'Dismiss or restore the agent connection prompt for the current user',
                    tags: ['Access'],
                },
            },
            async ({ body, user }) => {
                if (body.dismissed) {
                    await onboarding.dismiss(user.id, now())
                } else {
                    await onboarding.restore(user.id)
                }
                const dismissedAt = await onboarding.readDismissedAt(user.id)
                return { dismissed: dismissedAt !== null, dismissedAt }
            }
        )
}
