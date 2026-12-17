import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { buildProviderSetupChecklist } from '../../providers/setup/checklist'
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
    return app.get(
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
}
