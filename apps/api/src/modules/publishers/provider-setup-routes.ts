import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { buildProviderSetupChecklist } from '../../providers/setup/checklist'
import {
    testProviderSetup,
    type ProviderSetupProbeResponse,
} from '../../providers/setup/connection-test'
import { providerSetupDeclaration } from '../../providers/setup/declarations'
import type { PublisherRuntime } from './runtime'

const publicUrlProblemSchema = Type.Union([
    Type.Literal('missing'),
    Type.Literal('invalid'),
    Type.Literal('localhost'),
    Type.Literal('plain_http'),
    Type.Null(),
])

const providerSetupStateSchema = Type.Union([
    Type.Literal('not_set_up'),
    Type.Literal('needs_callback'),
    Type.Literal('ready'),
    Type.Literal('needs_review'),
])

const providerSetupSchema = Type.Object({
    publicUrl: Type.Object({
        value: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        problem: publicUrlProblemSchema,
    }),
    providers: Type.Array(
        Type.Object({
            providerId: Type.String({ minLength: 1 }),
            credential: Type.Union([Type.Literal('application'), Type.Literal('token')]),
            state: providerSetupStateSchema,
            callbackUrl: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
            scopes: Type.Array(Type.String({ minLength: 1 })),
            review: Type.Union([
                Type.Literal('none'),
                Type.Literal('conditional'),
                Type.Literal('required'),
            ]),
            guide: Type.String({ minLength: 1 }),
            application: Type.Union([
                Type.Object({
                    id: Type.String({ minLength: 1 }),
                    name: Type.String({ minLength: 1 }),
                    hasClientSecret: Type.Boolean(),
                }),
                Type.Null(),
            ]),
            connectedChannelCount: Type.Integer({ minimum: 0 }),
        })
    ),
})

const providerSetupTestSchema = Type.Object({
    providerId: Type.String({ minLength: 1 }),
    step: Type.Union([
        Type.Literal('ready'),
        Type.Literal('not_configured'),
        Type.Literal('callback_mismatch'),
        Type.Literal('unreachable'),
        Type.Literal('wrong_client_id'),
        Type.Literal('wrong_secret'),
        Type.Literal('missing_scope'),
        Type.Literal('not_reviewed'),
    ]),
    checked: Type.Union([
        Type.Literal('configuration'),
        Type.Literal('credentials'),
        Type.Literal('reachability'),
    ]),
    detail: Type.Union([Type.String(), Type.Null()]),
})

const errorSchema = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

/**
 * One checklist per platform that needs an application: the exact callback to
 * register, the scopes the provider package requests, the platform's review
 * boundary, and what this installation still misses. Every caller — Studio,
 * MCP, the CLI — reads the same answer, so no surface can disagree about a
 * callback or a state.
 */
export function registerProviderSetupRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    access: AccessStore
) {
    const checklistRoutes = app.get(
        '/api/settings/provider-setup',
        {
            auth: true,
            response: {
                200: providerSetupSchema,
                401: errorSchema,
                403: errorSchema,
            },
            detail: {
                operationId: 'getProviderSetupChecklist',
                summary: 'Read the platform setup checklist',
                description:
                    'The callback URL, scopes, review boundary and state of every platform that needs an application. Callback URLs are built from this installation public address; nothing here posts or connects.',
                tags: ['Settings'],
            },
        },
        async ({ status, user }) => {
            if (!(await access.isInstanceAdmin(user.id))) {
                return status(403, {
                    error: {
                        code: 'forbidden',
                        message:
                            'Only installation administrators can read the platform setup checklist',
                    },
                })
            }
            const [applications, configuredProviders, connectedChannelCounts] = await Promise.all([
                publisher.providerApplicationStore.listProviderApplicationConfigurations(),
                publisher.listConfiguredApplicationProviders(),
                publisher.publisherStore.countPublisherConnectionsByProvider(),
            ])
            const checklist = buildProviderSetupChecklist({
                publicUrl: publisher.apiOrigin,
                applications,
                deploymentProviders: configuredProviders,
                connectedChannelCounts,
            })
            // The response contract carries plain arrays; the checklist keeps them
            // readonly so no caller mutates a shared declaration.
            return {
                ...checklist,
                providers: checklist.providers.map(provider => ({
                    ...provider,
                    scopes: [...provider.scopes],
                })),
            }
        }
    )

    return checklistRoutes.post(
        '/api/settings/provider-setup/:provider/test',
        {
            auth: true,
            params: Type.Object({ provider: Type.String({ minLength: 1 }) }),
            response: {
                200: providerSetupTestSchema,
                401: errorSchema,
                403: errorSchema,
                404: errorSchema,
            },
            detail: {
                operationId: 'testProviderSetup',
                summary: 'Test the saved setup of one platform',
                description:
                    'Asks the platform the cheapest question it allows about the saved application: a client-only grant where the platform has one, or reachability where it does not. It names the step to correct and never publishes, connects an account or returns a secret.',
                tags: ['Settings'],
            },
        },
        async ({ params, status, user }) => {
            if (!(await access.isInstanceAdmin(user.id))) {
                return status(403, {
                    error: {
                        code: 'forbidden',
                        message: 'Only installation administrators can test a platform setup',
                    },
                })
            }
            const declaration = providerSetupDeclaration(params.provider)
            if (declaration === undefined) {
                return status(404, {
                    error: {
                        code: 'not_found',
                        message: 'No setup checklist exists for this provider',
                    },
                })
            }
            const credentials =
                declaration.credential === 'application'
                    ? await publisher.resolveApplicationCredentials(declaration.providerId)
                    : null
            const result = await testProviderSetup({
                declaration,
                credentials,
                publicUrl: publisher.apiOrigin,
                fetch: fetchProbe,
            })
            return {
                providerId: result.providerId,
                step: result.step,
                checked: result.checked,
                detail: result.detail,
            }
        }
    )
}

/**
 * One outbound request with a deadline. The URL always comes from the provider
 * declaration, never from the request, and the answer is capped before it is
 * read so a platform cannot fill a response.
 */
async function fetchProbe(request: {
    readonly method: 'GET' | 'POST'
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: string | null
}): Promise<ProviderSetupProbeResponse> {
    const response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        ...(request.body === null ? {} : { body: request.body }),
        redirect: 'follow',
        signal: AbortSignal.timeout(8_000),
    })
    const text = await response.text()
    return { status: response.status, body: text.slice(0, 4_096) }
}
