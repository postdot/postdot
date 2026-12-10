import type { AccessStore, InstallationUsageTelemetryStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import type { UsagePulseService } from './pulse'
import { nextUsagePulseAt } from './pulse'

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}
const unavailable = {
    error: { code: 'unavailable', message: 'Usage telemetry settings are unavailable' },
}

const bucketSchema = Type.Union([
    Type.Literal('0'),
    Type.Literal('1-5'),
    Type.Literal('6-20'),
    Type.Literal('21-100'),
    Type.Literal('100+'),
])

const pulseSchema = Type.Object({
    schemaVersion: Type.Literal(1),
    week: Type.String({ pattern: '^\\d{4}-W(0[1-9]|[1-4]\\d|5[0-3])$' }),
    nonce: Type.String(),
    versionFamily: Type.String(),
    os: Type.Union([
        Type.Literal('linux'),
        Type.Literal('darwin'),
        Type.Literal('windows'),
        Type.Literal('other'),
    ]),
    arch: Type.Union([Type.Literal('arm64'), Type.Literal('x64'), Type.Literal('other')]),
    databaseKind: Type.Union([Type.Literal('sqlite'), Type.Literal('postgres')]),
    deploymentKind: Type.Union([Type.Literal('docker'), Type.Literal('other')]),
    features: Type.Object({
        email: Type.Boolean(),
        oidc: Type.Boolean(),
        assistant: Type.Boolean(),
    }),
    labs: Type.Record(Type.String(), Type.Boolean()),
    counts: Type.Object({
        projects: bucketSchema,
        members: bucketSchema,
        publicationsPerWeek: bucketSchema,
        channelsByPlatform: Type.Record(Type.String(), bucketSchema),
    }),
})

export const usageTelemetrySettingsSchema = Type.Object({
    enabled: Type.Boolean(),
    savedEnabled: Type.Boolean(),
    doNotTrack: Type.Boolean(),
    endpointConfigured: Type.Boolean(),
    lastSentAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    nextPulseAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    noticeDismissedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    nextPulse: pulseSchema,
})

export const usageTelemetryWriteSchema = Type.Object({
    enabled: Type.Boolean(),
})

export interface UsageTelemetryRoutesOptions {
    readonly access: AccessStore
    /** Absent in minimal test apps: the routes then answer unavailable. */
    readonly usageTelemetry?: {
        readonly service: UsagePulseService
        readonly settings: InstallationUsageTelemetryStore
        readonly doNotTrack: boolean
    }
}

/**
 * Installation usage pulse settings (SPEC-024). Reads report the effective switch
 * (a `DO_NOT_TRACK` override wins), the saved switch, whether an endpoint is
 * configured, and the exact JSON of the next pulse.
 */
export function registerUsageTelemetryRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: UsageTelemetryRoutesOptions
) {
    const { access } = options
    const service = options.usageTelemetry?.service
    const settings = options.usageTelemetry?.settings
    const doNotTrack = options.usageTelemetry?.doNotTrack ?? true
    return app
        .get(
            '/api/settings/usage-telemetry',
            {
                auth: true,
                response: {
                    200: usageTelemetrySettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getUsageTelemetrySettings',
                    summary: 'Read the weekly usage pulse settings and the next pulse preview',
                    tags: ['Configuration'],
                    description:
                        'Returns the effective and saved switch, the endpoint state, the last send, and the exact JSON the next weekly pulse will carry. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (service === undefined || settings === undefined) return status(503, unavailable)
                set.headers['cache-control'] = 'no-store'
                const current = await settings.read()
                return {
                    enabled: doNotTrack ? false : current.enabled,
                    savedEnabled: current.enabled,
                    doNotTrack,
                    endpointConfigured: service.endpointConfigured,
                    lastSentAt: current.lastSentAt,
                    nextPulseAt:
                        current.lastSentAt === null ? null : nextUsagePulseAt(current.lastSentAt),
                    noticeDismissedAt: current.noticeDismissedAt,
                    nextPulse: await service.buildNextPulse(),
                }
            }
        )
        .put(
            '/api/settings/usage-telemetry',
            {
                auth: true,
                body: usageTelemetryWriteSchema,
                response: {
                    200: Type.Omit(usageTelemetrySettingsSchema, ['nextPulse']),
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveUsageTelemetrySettings',
                    summary: 'Turn the weekly usage pulse on or off for this installation',
                    tags: ['Configuration'],
                    description:
                        'Saves the switch at once, with no restart. While DO_NOT_TRACK=1 is set the effective switch stays off. Installation administrators only. API keys need instance:admin.',
                },
            },
            async ({ user, body, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (service === undefined || settings === undefined) return status(503, unavailable)
                set.headers['cache-control'] = 'no-store'
                const saved = await settings.write({ enabled: body.enabled })
                return {
                    enabled: doNotTrack ? false : saved.enabled,
                    savedEnabled: saved.enabled,
                    doNotTrack,
                    endpointConfigured: service.endpointConfigured,
                    lastSentAt: saved.lastSentAt,
                    nextPulseAt:
                        saved.lastSentAt === null ? null : nextUsagePulseAt(saved.lastSentAt),
                    noticeDismissedAt: saved.noticeDismissedAt,
                }
            }
        )
        .post(
            '/api/settings/usage-telemetry/notice-dismiss',
            {
                auth: true,
                body: Type.Object({}),
                response: {
                    200: Type.Object({
                        noticeDismissedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'dismissUsageTelemetryNotice',
                    summary: 'Dismiss the one-time weekly usage pulse notice',
                    tags: ['Configuration'],
                    description:
                        'Records the dismissal once for the whole installation, so the notice does not return for other administrators. Installation administrators only.',
                },
            },
            async ({ user, status, set }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (settings === undefined) return status(503, unavailable)
                set.headers['cache-control'] = 'no-store'
                await settings.dismissNotice()
                const current = await settings.read()
                return { noticeDismissedAt: current.noticeDismissedAt }
            }
        )
}
