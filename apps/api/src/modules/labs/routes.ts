import {
    UnknownLabsFeatureError,
    type AccessStore,
    type InstallationLabsSettingsStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

const adminRequired = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

export const labsFeatureStateSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    description: Type.String(),
    status: Type.Literal('experimental'),
    enabled: Type.Boolean(),
    scope: Type.Literal('installation'),
    updatedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

export const labsSettingsResponseSchema = Type.Object({
    features: Type.Array(labsFeatureStateSchema),
})

export const saveLabsSettingsBodySchema = Type.Object({
    features: Type.Array(
        Type.Object({
            id: Type.String({ minLength: 1 }),
            enabled: Type.Boolean(),
        }),
        { maxItems: 100 }
    ),
})

export interface LabsRoutesOptions {
    readonly access: AccessStore
    readonly labsSettings: InstallationLabsSettingsStore
}

export function registerLabsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    { access, labsSettings }: LabsRoutesOptions
) {
    return app
        .get(
            '/api/settings/labs',
            {
                auth: true,
                response: {
                    200: labsSettingsResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getLabsSettings',
                    summary: 'List experimental Labs features and their current switches',
                    tags: ['Configuration'],
                    description:
                        'Lists every registered experimental Labs feature for this installation with its current enabled state. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                const features = await labsSettings.list()
                return { features: [...features] }
            }
        )
        .put(
            '/api/settings/labs',
            {
                auth: true,
                body: saveLabsSettingsBodySchema,
                response: {
                    200: labsSettingsResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'saveLabsSettings',
                    summary: 'Turn experimental Labs features on or off',
                    tags: ['Configuration'],
                    description:
                        'Updates one or more installation-wide Labs switches at runtime without a redeploy. Omitted features keep their current state. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                try {
                    const features = await labsSettings.write(body.features)
                    return { features: [...features] }
                } catch (error) {
                    if (error instanceof UnknownLabsFeatureError) {
                        return status(422, {
                            error: {
                                code: 'unknown_labs_feature',
                                message: error.message,
                            },
                        })
                    }
                    throw error
                }
            }
        )
}
