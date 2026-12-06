import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import {
    OidcSettingsError,
    oidcSettingsInputSchema,
    oidcSettingsSchema,
    type OidcSettingsService,
} from './oidc-settings'

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}
const unavailable = {
    error: { code: 'unavailable', message: 'Single sign-on configuration is unavailable' },
}
const invalidSettings = Type.Object({
    error: Type.Object({
        code: Type.Union([
            Type.Literal('single_sign_on_invalid_issuer'),
            Type.Literal('single_sign_on_discovery_failed'),
            Type.Literal('single_sign_on_missing_fields'),
        ]),
        message: Type.String(),
    }),
})

export function registerOidcSettingsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    service?: OidcSettingsService
) {
    return app
        .get(
            '/api/settings/single-sign-on',
            {
                auth: true,
                response: {
                    200: oidcSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getSingleSignOnSettings',
                    summary: 'Read the installation identity provider (OIDC) settings',
                    description:
                        'The client secret is never returned; `hasClientSecret` tells whether one is stored. `callbackUrl` is the redirect address to register in the provider.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                return service.view()
            }
        )
        .put(
            '/api/settings/single-sign-on',
            {
                auth: true,
                body: oidcSettingsInputSchema,
                response: {
                    200: oidcSettingsSchema,
                    400: invalidSettings,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveSingleSignOnSettings',
                    summary: 'Save the installation identity provider (OIDC) settings',
                    description:
                        'Checks the provider’s OpenID configuration before saving an enabled provider. Omit `clientSecret` to keep the stored one; send `null` to remove it. Takes effect at once, without a restart.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    return await service.save(body)
                } catch (error) {
                    if (!(error instanceof OidcSettingsError)) throw error
                    return status(400, {
                        error: {
                            code: `single_sign_on_${error.reason}` as const,
                            message: error.message,
                        },
                    })
                }
            }
        )
}
