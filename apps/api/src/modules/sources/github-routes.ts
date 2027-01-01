import { projectSourceLimits } from '@postdot/core'
import type { AccessStore, ProjectSourceStore } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, sessionSecurity } from '../../plugins/auth'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { GitHubError, repositoryPattern, type GitHubService } from './github'

const id = Type.String({ pattern: '^[a-zA-Z0-9_-]+$', maxLength: 100 })
const project = Type.Object({ projectId: id })
const connection = Type.Object({ projectId: id, connectionId: id })
const nullable = Type.Union([Type.String(), Type.Null()])
const settings = Type.Object({
    clientId: Type.Union([Type.String({ pattern: '^[a-zA-Z0-9._-]{1,100}$' }), Type.Null()]),
})
const errors = {
    400: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
    503: errorResponse,
}
const detail = (operationId: string, summary: string) => ({
    operationId,
    summary,
    tags: ['Projects'],
})
const notice =
    'Every project member and bot can read the repositories you add. Choose only the repositories you want to share and grant read access to Contents and Issues. GitHub Enterprise addresses are unsupported.'
const consent = Type.Literal(true, { description: notice })
const path = '/api/projects/:projectId/services/github'
const device = '/api/projects/:projectId/services/github/device'
const item = '/api/projects/:projectId/services/github/:connectionId'
const denied = { error: { code: 'forbidden', message: 'Permission required.' } }
const unavailable = { error: { code: 'unavailable', message: 'GitHub is unavailable.' } }

export function registerGitHubRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: {
        github: GitHubService | undefined
        access: AccessStore
        sources: ProjectSourceStore
        changed: (() => void) | undefined
        now: () => number
        demo: boolean
    }
) {
    const { access } = options
    const editor = (projectId: string, user: string) =>
        access.canAccessProject(projectId, user, 'editor')
    async function execute<T>(run: (github: GitHubService) => Promise<T>) {
        if (!options.github || options.demo) return { failure: unavailable, code: 503 as const }
        try {
            return { value: await run(options.github) }
        } catch (error) {
            if (!(error instanceof GitHubError)) return { failure: unavailable, code: 503 as const }
            const code = error.code
            const http =
                code === 'not_found'
                    ? 404
                    : code === 'forbidden'
                      ? 403
                      : code === 'unavailable'
                        ? 503
                        : code === 'invalid_token' || code === 'excess_permissions'
                          ? 400
                          : 409
            return {
                failure: { error: { code, message: 'GitHub could not complete this request.' } },
                code: http as 400 | 403 | 404 | 409 | 503,
            }
        }
    }
    const routes = app
        .get(
            '/api/settings/github',
            {
                auth: true,
                response: { 200: settings, ...errors },
                detail: detail('getGitHubSettings', 'Read the public GitHub App client ID'),
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const result = await execute(async github => ({ clientId: await github.client() }))
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .put(
            '/api/settings/github',
            {
                auth: true,
                body: settings,
                response: { 200: settings, ...errors },
                detail: detail(
                    'saveGitHubSettings',
                    'Set or clear the public client ID of a read-only GitHub App with device flow enabled'
                ),
            },
            async ({ user, status, body }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const result = await execute(async github => {
                    await github.configure(body.clientId)
                    return { clientId: body.clientId }
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .get(
            path,
            {
                auth: true,
                params: project,
                response: {
                    200: Type.Object({
                        deviceAvailable: Type.Boolean(),
                        notice: Type.String(),
                        connections: Type.Array(
                            Type.Object({
                                id,
                                service: Type.String(),
                                connectedBy: id,
                                state: Type.String(),
                                account: nullable,
                                rights: nullable,
                                expiresAt: Type.Union([Type.Integer(), Type.Null()]),
                            })
                        ),
                    }),
                    ...errors,
                },
                detail: detail('listProjectServices', 'List project connections and sharing terms'),
            },
            async ({ user, params, status }) => {
                if (!(await access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(403, denied)
                const result = await execute(async github => ({
                    notice,
                    deviceAvailable: (await github.client()) !== null,
                    connections: await github.list(params.projectId),
                }))
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/github/token',
            {
                auth: true,
                params: project,
                body: Type.Object({
                    shareWithProject: consent,
                    connectionId: Type.Optional(id),
                    token: Type.String({ writeOnly: true, maxLength: 512 }),
                }),
                response: { 200: Type.Object({ connectionId: id }), ...errors },
                detail: {
                    ...detail(
                        'connectGitHubToken',
                        'Connect a fine-grained GitHub token. The granted permissions cannot be verified.'
                    ),
                    security: sessionSecurity,
                    description: notice,
                },
            },
            async ({ session, user, params, status, body }) => {
                const allowed = () => editor(params.projectId, user.id)
                if (!session || !(await allowed())) return status(403, denied)
                const result = await execute(async github => ({
                    connectionId: await github.token(
                        params.projectId,
                        user.id,
                        body.token,
                        allowed,
                        body.connectionId
                    ),
                }))
                if (!result.failure && body.connectionId) options.changed?.()
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            device,
            {
                auth: true,
                params: project,
                body: Type.Object({ shareWithProject: consent, connectionId: Type.Optional(id) }),
                response: {
                    200: Type.Object({
                        flowId: id,
                        userCode: Type.String(),
                        verificationUri: Type.String(),
                        expiresAt: Type.Integer(),
                        nextPollAt: Type.Integer(),
                    }),
                    ...errors,
                },
                detail: {
                    ...detail('startGitHubDevice', 'Request a private GitHub device code'),
                    security: sessionSecurity,
                    description: notice,
                },
            },
            async ({ session, user, params, status, set, body }) => {
                set.headers['cache-control'] = 'no-store'
                if (!session || !(await editor(params.projectId, user.id)))
                    return status(403, denied)
                const result = await execute(github =>
                    github.start(params.projectId, user.id, body.connectionId)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/github/device/:flowId',
            {
                auth: true,
                params: Type.Object({ projectId: id, flowId: id }),
                body: Type.Object({ cancel: Type.Boolean() }),
                response: {
                    200: Type.Object({
                        state: Type.String(),
                        nextPollAt: Type.Optional(Type.Integer()),
                        connectionId: Type.Optional(id),
                    }),
                    ...errors,
                },
                detail: {
                    ...detail('pollGitHubDevice', 'Check or cancel your GitHub device code'),
                    security: sessionSecurity,
                },
            },
            async ({ session, user, params, status, body }) => {
                const allowed = () => editor(params.projectId, user.id)
                if (!session || !(await allowed())) return status(403, denied)
                const result = await execute(github =>
                    github.poll(params.projectId, user.id, params.flowId, body.cancel, allowed)
                )
                if (!result.failure && result.value.state === 'done') options.changed?.()
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .get(
            '/api/projects/:projectId/services/github/:connectionId/repositories',
            {
                auth: true,
                params: connection,
                query: Type.Object({
                    page: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
                }),
                response: {
                    200: Type.Object({
                        repositories: Type.Array(
                            Type.Object({ name: Type.String(), private: Type.Boolean() })
                        ),
                        nextPage: Type.Union([Type.Integer(), Type.Null()]),
                    }),
                    ...errors,
                },
                detail: detail(
                    'listGitHubRepositories',
                    'List the repositories available to this project connection'
                ),
            },
            async ({ user, params, status, query }) => {
                if (!(await editor(params.projectId, user.id))) return status(403, denied)
                const result = await execute(github =>
                    github.repositories(params.projectId, params.connectionId, query.page ?? 1)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/github/:connectionId/sources',
            {
                auth: true,
                params: connection,
                body: Type.Object({
                    repository: Type.String({ pattern: repositoryPattern, maxLength: 140 }),
                }),
                response: { 200: Type.Object({ sourceId: id }), ...errors },
                detail: detail(
                    'addGitHubSource',
                    'Share a connected GitHub repository with the whole project'
                ),
            },
            async ({ user, params, status, body }) => {
                const { projectId, connectionId } = params
                if (!(await editor(projectId, user.id))) return status(403, denied)
                const result = await execute(github =>
                    github.attach(projectId, connectionId, body.repository, async () => {
                        if (!(await editor(projectId, user.id))) throw new GitHubError('forbidden')
                        const address = 'https://github.com/' + body.repository
                        const sources = await options.sources.list(projectId)
                        if (sources.length >= projectSourceLimits.maxSourcesPerProject)
                            throw new GitHubError('source_limit_reached')
                        if (
                            sources.some(
                                source => source.address?.toLowerCase() === address.toLowerCase()
                            )
                        )
                            throw new GitHubError('source_exists')
                        const source = await options.sources.create({
                            projectId,
                            id: crypto.randomUUID(),
                            kind: 'repository',
                            name: body.repository,
                            address,
                            credentialId: connectionId,
                            createdByActorId: user.id,
                            now: options.now(),
                        })
                        options.changed?.()
                        return { sourceId: source.id }
                    })
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .delete(
            item,
            {
                auth: true,
                params: connection,
                response: {
                    200: Type.Object({ removed: Type.Boolean(), revokedAtGitHub: Type.Boolean() }),
                    ...errors,
                },
                detail: detail(
                    'deleteGitHubConnection',
                    'Erase this connection and its reading copies. Revoke the grant separately on GitHub.'
                ),
            },
            async ({ user, params, status }) => {
                if (!(await editor(params.projectId, user.id))) return status(403, denied)
                const result = await execute(async github => {
                    await github.remove(params.projectId, params.connectionId)
                    return { removed: true, revokedAtGitHub: false }
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
    return preserveAuthenticatedRoutes<Routes & (typeof routes)['~Routes']>(routes)
}
