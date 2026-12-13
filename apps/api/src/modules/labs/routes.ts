import {
    defaultProjectBrowserAccessLevel,
    projectBrowserAccessLabels,
    type LabsFeatureState,
    type ProjectBrowserAccessLevel,
} from '@postdot/core'
import {
    UnknownLabsFeatureError,
    type AccessStore,
    type InstallationLabsSettingsStore,
    type ProjectBrowserAccessStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { browserReadinessSchema, type BrowserReadiness } from '../assistant/browser-readiness'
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

/**
 * Who may open a project's browser (SPEC-022 PR 5). An enumerated Labs
 * setting beside the switches, not a per-project matrix.
 */
export const projectBrowserAccessSchema = Type.Object({
    access: Type.Union([Type.Literal('editors'), Type.Literal('owners')]),
    label: Type.String(),
})

export const labsSettingsResponseSchema = Type.Object({
    features: Type.Array(labsFeatureStateSchema),
    browserReadiness: browserReadinessSchema,
    browserAccess: projectBrowserAccessSchema,
})

export const saveLabsSettingsBodySchema = Type.Object({
    features: Type.Array(
        Type.Object({
            id: Type.String({ minLength: 1 }),
            enabled: Type.Boolean(),
        }),
        { maxItems: 100 }
    ),
    /** Who may open a project browser; omitted keeps the saved value. */
    browserAccess: Type.Optional(Type.Union([Type.Literal('editors'), Type.Literal('owners')])),
})

export interface LabsRoutesOptions {
    readonly access: AccessStore
    readonly browserReadiness: () => Promise<BrowserReadiness>
    readonly labsSettings: InstallationLabsSettingsStore
    /** Who may open a project browser; created from the database when absent. */
    readonly browserAccessSettings?: ProjectBrowserAccessStore
    /** Notified with the full switch list after every successful write. */
    readonly onWrite?: (features: readonly LabsFeatureState[]) => void
}

function describeBrowserAccess(access: ProjectBrowserAccessLevel) {
    return { access, label: projectBrowserAccessLabels[access] }
}

export function registerLabsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    { access, browserReadiness, labsSettings, browserAccessSettings, onWrite }: LabsRoutesOptions
) {
    async function browserAccessValue(): Promise<ProjectBrowserAccessLevel> {
        if (browserAccessSettings === undefined) return defaultProjectBrowserAccessLevel
        return browserAccessSettings.read()
    }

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
                        'Lists the current Labs switches and the Assistant browser service readiness for this installation. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                const features = await labsSettings.list()
                return {
                    features: [...features],
                    browserReadiness: await browserReadiness(),
                    browserAccess: describeBrowserAccess(await browserAccessValue()),
                }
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
                        'Updates one or more installation-wide Labs switches and the Project browser access setting at runtime without a redeploy. Omitted features and an omitted browserAccess keep their current value. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                try {
                    const features = await labsSettings.write(body.features)
                    onWrite?.(features)
                    if (body.browserAccess !== undefined) {
                        await browserAccessSettings?.write(body.browserAccess)
                    }
                    return {
                        features: [...features],
                        browserReadiness: await browserReadiness(),
                        browserAccess: describeBrowserAccess(await browserAccessValue()),
                    }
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
