// cspell:words onglet fichiers copiés réessayer répondu terminé Vous pouvez fermer sont dans
import { projectSourceLimits, serviceOfSource, type ProjectServiceId } from '@postdot/core'
import type { AccessStore, ProjectSourceStore } from '@postdot/db'
import { Type } from 'typebox'

import {
    preserveAuthenticatedRoutes,
    sessionSecurity,
    widenAuthenticatedElysia,
} from '../../plugins/auth'
import { studioProjectPath } from '../assistant/tool-support'
import type { DriveMediaImporter } from '../media/drive-import'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { repositoryPattern, type GitHubService } from './github'
import { driveCallback, filePattern, type DriveService } from './google-drive'
import { callbackPath, type NotionService } from './notion'
import { normalize, pageAddress, pagePattern } from './notion-reader'
import { ServiceError } from './service'
import { channelPattern, slackCreateUrl, type SlackService } from './slack'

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
    413: errorResponse,
    503: errorResponse,
}
const detail = (operationId: string, summary: string) => ({
    operationId,
    summary,
    tags: ['Projects'],
})
const notice =
    'Every project member and bot can read the repositories you add. Choose only the repositories you want to share and grant read access to Contents and Issues. GitHub Enterprise addresses are unsupported.'
const slackNotice =
    'Invite a dedicated Slack app only to channels you want to share. Editors can add any of those channels. Every project member and bot can read the last 90 days. Removing the connection here does not remove the app at Slack: the access stays there until the app is removed there.'
const driveNotice =
    'Choose files in Google Drive. Google allows changes to those files. Postdot only reads them. Every project member and bot can read the files you add.'
const driveSettings = Type.Object({
    clientId: nullable,
    callbackUrl: Type.String(),
    addressAccepted: Type.Boolean({
        description: 'Whether Google sends people back to this address at all.',
    }),
    oauthAvailable: Type.Boolean(),
})
const notionNotice =
    'Notion MCP may grant access to everything you can see. Only you can select pages. Every project member and bot can read the pages you select and their child pages. For narrower access, share specific pages with a read-only internal integration and use its secret instead.'
const tokenRoute = (operationId: string, summary: string, description: string) => ({
    auth: true as const,
    params: project,
    body: Type.Object({
        shareWithProject: Type.Literal(true, { description }),
        connectionId: Type.Optional(id),
        token: Type.String({ writeOnly: true, maxLength: 512 }),
    }),
    response: { 200: Type.Object({ connectionId: id }), ...errors },
    detail: { ...detail(operationId, summary), security: sessionSecurity, description },
})
const consent = Type.Literal(true, { description: notice })
const path = '/api/projects/:projectId/services/github'
const device = '/api/projects/:projectId/services/github/device'
const item = '/api/projects/:projectId/services/github/:connectionId'
/**
 * The page a media import return ends on, in the tab Google came back to:
 * it says the tab can close, and tries to close it. Fixed words only.
 */
function driveMediaReturnPage(accepted: boolean, language: string): string {
    const french = language.toLowerCase().startsWith('fr')
    const heading = french
        ? accepted
            ? 'Google a répondu.'
            : 'Cet import ne s’est pas terminé.'
        : accepted
          ? 'Google answered.'
          : 'This import did not finish.'
    const text = french
        ? accepted
            ? 'Vous pouvez fermer cet onglet. Vos fichiers sont copiés dans Postdot.'
            : 'Vous pouvez fermer cet onglet et réessayer dans Postdot.'
        : accepted
          ? 'You can close this tab. Your files are being copied into Postdot.'
          : 'You can close this tab and try again in Postdot.'
    return `<!doctype html>
<html lang="${french ? 'fr' : 'en'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Postdot</title>
<style>
body { font-family: system-ui, sans-serif; margin: 0; min-height: 100dvh; display: grid; place-items: center; background: #f4f4f4; color: #1c1c1c; }
main { max-width: 26rem; padding: 1.5rem; text-align: center; }
h1 { font-size: 1.125rem; font-weight: 600; margin: 0 0 0.5rem; }
p { font-size: 0.875rem; line-height: 1.5; margin: 0; }
@media (prefers-color-scheme: dark) {
body { background: #171717; color: #f4f4f4; }
}
</style>
</head>
<body>
<main>
<h1>${heading}</h1>
<p>${text}</p>
</main>
<script>window.close()</script>
</body>
</html>`
}

const denied = { error: { code: 'forbidden', message: 'Permission required.' } }
const unavailable = { error: { code: 'unavailable', message: 'The service is unavailable.' } }

export function registerServiceRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: {
        github: GitHubService | undefined
        drive: DriveService | undefined
        driveImporter?: DriveMediaImporter
        slack: SlackService | undefined
        notion: NotionService | undefined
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
    const execute = <T>(run: (github: GitHubService) => Promise<T>) => perform(options.github, run)
    const drive = <T>(run: (service: DriveService) => Promise<T>) => perform(options.drive, run)
    const notion = <T>(run: (service: NotionService) => Promise<T>) => perform(options.notion, run)
    async function perform<S, T>(service: S | undefined, run: (service: S) => Promise<T>) {
        if (!service || options.demo)
            return { failure: unavailable, code: 503 as const, project: undefined }
        try {
            return { value: await run(service) }
        } catch (error) {
            if (!(error instanceof ServiceError))
                return { failure: unavailable, code: 503 as const, project: undefined }
            const code = error.code
            const http =
                code === 'not_found'
                    ? 404
                    : code === 'forbidden'
                      ? 403
                      : code === 'too_large'
                        ? 413
                        : code === 'unavailable'
                          ? 503
                          : code === 'invalid_token' || code === 'excess_permissions'
                            ? 400
                            : 409
            return {
                failure: {
                    error: { code, message: 'The service could not complete this request.' },
                },
                code: http as 400 | 403 | 404 | 409 | 413 | 503,
                project: error.project,
            }
        }
    }
    /** Back to the page the person came from, with what was connected or why it was not. */
    function backTo(
        service: ProjectServiceId,
        studio: string | undefined,
        result: Awaited<
            ReturnType<typeof perform<unknown, { project: string; connectionId: string }>>
        >
    ) {
        const project = result.failure ? result.project : result.value.project
        if (project === undefined || studio === undefined) return undefined
        const target = new URL(studioProjectPath(project) + '/sources', studio)
        target.searchParams.set('service', service)
        if (result.failure) target.searchParams.set('refused', result.failure.error.code)
        else target.searchParams.set('connection', result.value.connectionId)
        return Response.redirect(target.href, 303)
    }
    async function add(
        projectId: string,
        connectionId: string,
        user: string,
        kind: 'page' | 'repository',
        name: string,
        address: string
    ) {
        if (!(await editor(projectId, user))) throw new ServiceError('forbidden')

        const sources = await options.sources.list(projectId)
        if (sources.length >= projectSourceLimits.maxSourcesPerProject)
            throw new ServiceError('source_limit_reached')
        if (
            sources.some(source =>
                serviceOfSource({ kind, address }) === 'google-drive'
                    ? source.address === address
                    : source.address?.toLowerCase() === address.toLowerCase()
            )
        )
            throw new ServiceError('source_exists')
        const source = await options.sources
            .create({
                projectId,
                id: crypto.randomUUID(),
                kind,
                name,
                address,
                credentialId: connectionId,
                createdByActorId: user,
                now: options.now(),
            })
            .catch((error: unknown) => {
                // Rechecked inside the create transaction: a concurrent add won the race.
                if (error instanceof Error && error.message === 'source_limit_reached')
                    throw new ServiceError('source_limit_reached')
                if (error instanceof Error && error.message === 'source_exists')
                    throw new ServiceError('source_exists')
                throw error
            })
        options.changed?.()
        return { sourceId: source.id }
    }
    /**
     * Files just chosen at Google are added here, on the server, as the person
     * comes back: no second press, whichever tab or device they return on.
     * Only this return's picks: reconnecting or choosing others never brings
     * back a removed file, and what is already here is skipped. One unreadable
     * file never stops the others; the list says which and why.
     */
    async function addDrivePicked(
        service: DriveService,
        finished: {
            readonly project: string
            readonly connectionId: string
            readonly picked: readonly string[]
        },
        user: string
    ) {
        let files: Awaited<ReturnType<DriveService['files']>>['files']
        try {
            files = (await service.files(finished.project, finished.connectionId, user)).files
        } catch {
            return
        }
        const picked = new Set(finished.picked)
        for (const file of files) {
            if (
                !picked.has(file.id) ||
                file.problem !== null ||
                file.title === null ||
                file.address === null
            )
                continue
            try {
                await add(
                    finished.project,
                    finished.connectionId,
                    user,
                    'page',
                    file.title,
                    file.address
                )
            } catch (error) {
                if (error instanceof ServiceError && error.code === 'source_limit_reached') break
            }
        }
    }
    const listSchema = Type.Object({
        github: Type.Object({ notice: Type.String(), deviceAvailable: Type.Boolean() }),
        'google-drive': Type.Object({ notice: Type.String(), oauthAvailable: Type.Boolean() }),
        slack: Type.Object({ notice: Type.String(), createUrl: Type.String() }),
        notion: Type.Object({ notice: Type.String(), oauthAvailable: Type.Boolean() }),
        deviceAvailable: Type.Boolean(),
        notice: Type.String(),
        connections: Type.Array(
            Type.Object({
                id,
                service: Type.String(),
                connectedBy: id,
                method: Type.String(),
                state: Type.String(),
                account: nullable,
                rights: nullable,
                expiresAt: Type.Union([Type.Integer(), Type.Null()]),
            })
        ),
    })
    const list = async (projectId: string, user: string) => {
        if (!(await access.canAccessProject(projectId, user, 'viewer')))
            return { code: 403 as const, failure: denied }
        return execute(async github => {
            const deviceAvailable = (await github.client()) !== null
            return {
                github: { notice, deviceAvailable },
                notice,
                deviceAvailable,
                'google-drive': {
                    notice: driveNotice,
                    oauthAvailable: (await options.drive?.settings())?.oauthAvailable ?? false,
                },
                notion: {
                    notice: notionNotice,
                    oauthAvailable: options.notion?.available ?? false,
                },
                slack: { notice: slackNotice, createUrl: slackCreateUrl },
                connections: await github.list(projectId),
            }
        })
    }
    async function token(
        service: GitHubService | NotionService | SlackService | undefined,
        session: unknown,
        user: { id: string },
        params: { projectId: string },
        body: { token: string; connectionId?: string | undefined }
    ) {
        const allowed = () => editor(params.projectId, user.id)
        if (!session || !(await allowed())) return { code: 403 as const, failure: denied }
        const result = await perform(service, async provider => ({
            connectionId: await provider.token(
                params.projectId,
                user.id,
                body.token,
                allowed,
                body.connectionId
            ),
        }))
        if (!result.failure && body.connectionId) options.changed?.()
        return result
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
            '/api/projects/:projectId/services',
            {
                auth: true,
                params: project,
                response: {
                    200: listSchema,
                    ...errors,
                },
                detail: detail('listProjectServices', 'List project connections and sharing terms'),
            },
            async ({ user, params, status }) => {
                const result = await list(params.projectId, user.id)
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .get(
            path,
            {
                auth: true,
                params: project,
                response: {
                    200: listSchema,
                    ...errors,
                },
                detail: detail(
                    'listGitHubConnections',
                    'List project connections and sharing terms'
                ),
            },
            async ({ user, params, status }) => {
                const result = await list(params.projectId, user.id)
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/github/token',
            tokenRoute(
                'connectGitHubToken',
                'Connect a fine-grained GitHub token. The granted permissions cannot be verified.',
                notice
            ),
            async ({ session, user, params, status, body }) => {
                const result = await token(options.github, session, user, params, body)
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/notion/token',
            tokenRoute(
                'connectNotionToken',
                'Connect a Notion internal integration. The granted permissions cannot be verified.',
                notionNotice
            ),
            async ({ session, user, params, status, body }) => {
                const result = await token(options.notion, session, user, params, body)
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
                        return add(
                            projectId,
                            connectionId,
                            user.id,
                            'repository',
                            body.repository,
                            'https://github.com/' + body.repository
                        )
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

        .post(
            '/api/projects/:projectId/services/notion/authorize',
            {
                auth: true,
                params: project,
                body: Type.Object({
                    shareWithProject: Type.Literal(true, { description: notionNotice }),
                    connectionId: Type.Optional(id),
                }),
                response: {
                    200: Type.Object({
                        authorizationUrl: Type.String(),
                        expiresAt: Type.Integer(),
                    }),
                    ...errors,
                },
                detail: {
                    ...detail(
                        'startNotionAuthorization',
                        'Connect Notion with your current session'
                    ),
                    description: notionNotice,
                    security: sessionSecurity,
                },
            },
            async ({ session, user, status, set, params, body }) => {
                set.headers['cache-control'] = 'no-store'
                if (!session || !(await editor(params.projectId, user.id)))
                    return status(403, denied)
                const result = await notion(service =>
                    service.start(params.projectId, user.id, session.id, body.connectionId)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .get(
            callbackPath,
            {
                auth: true,
                detail: {
                    ...detail(
                        'finishNotionAuthorization',
                        'Return to the project after Notion authorization'
                    ),
                    security: sessionSecurity,
                },
            },
            async ({ request, session, user, status, set }) => {
                set.headers['cache-control'] = 'no-store'
                set.headers['referrer-policy'] = 'no-referrer'
                if (!session) return status(403, denied)
                const result = await notion(service =>
                    service.finish(new URL(request.url), user.id, session.id, project =>
                        editor(project, user.id)
                    )
                )
                if (!result.failure) options.changed?.()
                const back = backTo('notion', options.notion?.returnUrl, result)
                return back ?? status(result.code!, result.failure!)
            }
        )
        .get(
            '/api/projects/:projectId/services/notion/:connectionId/pages',
            {
                auth: true,
                params: connection,
                query: Type.Object({
                    query: Type.String({ minLength: 1, maxLength: 200 }),
                    cursor: Type.Optional(Type.String({ maxLength: 512 })),
                }),
                response: {
                    200: Type.Object({
                        pages: Type.Array(
                            Type.Object({ id, title: Type.String(), address: Type.String() })
                        ),
                        nextCursor: nullable,
                    }),
                    ...errors,
                },
                detail: {
                    ...detail('searchNotionPages', 'Find pages to share by title'),
                    security: sessionSecurity,
                },
            },
            async ({ session, user, params, status, query, set }) => {
                set.headers['cache-control'] = 'no-store'
                if (!session || !(await editor(params.projectId, user.id)))
                    return status(403, denied)
                const result = await notion(service =>
                    service.pages(
                        params.projectId,
                        params.connectionId,
                        user.id,
                        query.query,
                        query.cursor
                    )
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/notion/:connectionId/sources',
            {
                auth: true,
                params: connection,
                body: Type.Object({ pageId: Type.String({ pattern: pagePattern }) }),
                response: { 200: Type.Object({ sourceId: id }), ...errors },
                detail: {
                    ...detail(
                        'addNotionSource',
                        'Share a Notion page and its child pages with the project'
                    ),
                    security: sessionSecurity,
                },
            },
            async ({ session, user, params, status, body }) => {
                const { projectId, connectionId } = params
                if (!session || !(await editor(projectId, user.id))) return status(403, denied)
                const result = await notion(async service => {
                    const page = await service.attach(projectId, connectionId, user.id, body.pageId)
                    return add(
                        projectId,
                        connectionId,
                        user.id,
                        'page',
                        page.title,
                        pageAddress(normalize(body.pageId))
                    )
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .delete(
            '/api/projects/:projectId/services/notion/:connectionId',
            {
                auth: true,
                params: connection,
                response: { 200: Type.Object({ removed: Type.Boolean() }), ...errors },
                detail: detail(
                    'deleteNotionConnection',
                    'Erase this connection and its reading copies. Revoke the grant separately in Notion.'
                ),
            },
            async ({ user, params, status }) => {
                if (!(await editor(params.projectId, user.id))) return status(403, denied)
                const result = await notion(async service => {
                    await service.remove(params.projectId, params.connectionId)
                    return { removed: true }
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )

    const driveRoutes = widenAuthenticatedElysia(routes)
        .get(
            '/api/settings/google-drive',
            {
                auth: true,
                response: { 200: driveSettings, ...errors },
                detail: detail(
                    'getGoogleDriveSettings',
                    'Read the Google Drive client ID and return address'
                ),
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const result = await drive(service => service.settings())
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .put(
            '/api/settings/google-drive',
            {
                auth: true,
                body: Type.Union([
                    Type.Object({
                        clientId: Type.String({ pattern: '^[a-zA-Z0-9._-]{1,256}$' }),
                        clientSecret: Type.String({
                            writeOnly: true,
                            minLength: 1,
                            maxLength: 512,
                        }),
                    }),
                    Type.Object({ clientId: Type.Null(), clientSecret: Type.Null() }),
                ]),
                response: { 200: driveSettings, ...errors },
                detail: detail(
                    'saveGoogleDriveSettings',
                    'Set or clear the installation’s Google Drive application'
                ),
            },
            async ({ user, status, body }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                const result = await drive(service =>
                    service.configure(body.clientId === null ? null : body)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/google-drive/authorize',
            {
                auth: true,
                params: project,
                body: Type.Object({
                    shareWithProject: Type.Literal(true, { description: driveNotice }),
                    connectionId: Type.Optional(id),
                }),
                response: {
                    200: Type.Object({
                        authorizationUrl: Type.String(),
                        expiresAt: Type.Integer(),
                    }),
                    ...errors,
                },
                detail: {
                    ...detail(
                        'startGoogleDriveAuthorization',
                        'Connect Google Drive with your current session'
                    ),
                    description: driveNotice,
                    security: sessionSecurity,
                },
            },
            async ({ session, user, status, set, params, body }) => {
                set.headers['cache-control'] = 'no-store'
                if (!session || !(await editor(params.projectId, user.id)))
                    return status(403, denied)
                const result = await drive(service =>
                    service.start(params.projectId, user.id, session.id, body.connectionId)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .get(
            driveCallback,
            {
                auth: true,
                detail: {
                    ...detail(
                        'finishGoogleDriveAuthorization',
                        'Return to the project after Google Drive authorization'
                    ),
                    security: sessionSecurity,
                },
            },
            async ({ request, session, user, status, set }) => {
                set.headers['cache-control'] = 'no-store'
                set.headers['referrer-policy'] = 'no-referrer'
                if (!session) return status(403, denied)
                const url = new URL(request.url)
                const mediaImport = options.drive
                    ? await options.drive.importId(url).catch(() => null)
                    : null
                if (mediaImport !== null) {
                    let accepted = false
                    try {
                        if (options.driveImporter !== undefined) {
                            await options.driveImporter.finish(url, user.id, session.id, project =>
                                editor(project, user.id)
                            )
                            accepted = true
                        } else if (options.drive !== undefined) {
                            await options.drive.finishMedia(url, user.id, session.id, project =>
                                editor(project, user.id)
                            )
                        }
                    } catch {
                        accepted = false
                    }
                    return new Response(
                        driveMediaReturnPage(
                            accepted,
                            request.headers.get('accept-language') ?? ''
                        ),
                        {
                            headers: {
                                'content-type': 'text/html; charset=utf-8',
                                'cache-control': 'no-store',
                                'referrer-policy': 'no-referrer',
                            },
                        }
                    )
                }
                const result = await drive(async service => {
                    const finished = await service.finish(url, user.id, session.id, project =>
                        editor(project, user.id)
                    )
                    await addDrivePicked(service, finished, user.id)
                    return finished
                })
                if (!result.failure) options.changed?.()
                const back = backTo('google-drive', options.drive?.returnUrl, result)
                return back ?? status(result.code!, result.failure!)
            }
        )

        .get(
            '/api/projects/:projectId/services/google-drive/:connectionId/files',
            {
                auth: true,
                params: connection,
                response: {
                    200: Type.Object({
                        files: Type.Array(
                            Type.Object({
                                id: Type.String(),
                                title: nullable,
                                address: nullable,
                                size: Type.Union([Type.Integer(), Type.Null()]),
                                problem: nullable,
                            })
                        ),
                    }),
                    ...errors,
                },
                detail: {
                    ...detail(
                        'listGoogleDriveFiles',
                        'List files selected in the last Google Picker visit'
                    ),
                    security: sessionSecurity,
                },
            },
            async ({ session, user, params, status, set }) => {
                set.headers['cache-control'] = 'no-store'
                if (!session || !(await editor(params.projectId, user.id)))
                    return status(403, denied)
                const result = await drive(service =>
                    service.files(params.projectId, params.connectionId, user.id)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/google-drive/:connectionId/sources',
            {
                auth: true,
                params: connection,
                body: Type.Object({ fileId: Type.String({ pattern: filePattern }) }),
                response: { 200: Type.Object({ sourceId: id }), ...errors },
                detail: {
                    ...detail('addGoogleDriveSource', 'Share a Google Drive file with the project'),
                    security: sessionSecurity,
                },
            },
            async ({ session, user, params, status, body }) => {
                const { projectId, connectionId } = params
                if (!session || !(await editor(projectId, user.id))) return status(403, denied)
                const result = await drive(async service => {
                    const page = await service.attach(projectId, connectionId, user.id, body.fileId)
                    return add(projectId, connectionId, user.id, 'page', page.title, page.address)
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .delete(
            '/api/projects/:projectId/services/google-drive/:connectionId',
            {
                auth: true,
                params: connection,
                response: { 200: Type.Object({ removed: Type.Boolean() }), ...errors },
                detail: detail(
                    'deleteGoogleDriveConnection',
                    'Erase this connection and its reading copies. Revoke the grant separately in Google Drive.'
                ),
            },
            async ({ user, params, status }) => {
                if (!(await editor(params.projectId, user.id))) return status(403, denied)
                const result = await drive(async service => {
                    await service.remove(params.projectId, params.connectionId)
                    return { removed: true }
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
    const slackRoutes = widenAuthenticatedElysia(driveRoutes)
        .post(
            '/api/projects/:projectId/services/slack/token',
            tokenRoute('connectSlackToken', 'Connect a read-only Slack bot', slackNotice),
            async ({ session, user, params, status, body }) => {
                const result = await token(options.slack, session, user, params, body)
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .get(
            '/api/projects/:projectId/services/slack/:connectionId/channels',
            {
                auth: true,
                params: connection,
                query: Type.Object({ cursor: Type.Optional(Type.String({ maxLength: 1024 })) }),
                response: {
                    200: Type.Object({
                        channels: Type.Array(
                            Type.Object({ id, name: Type.String(), private: Type.Boolean() })
                        ),
                        nextCursor: nullable,
                    }),
                    ...errors,
                },
                detail: detail('listSlackChannels', 'List channels the Slack app belongs to'),
            },
            async ({ user, params, status, query }) => {
                if (!(await editor(params.projectId, user.id))) return status(403, denied)
                const result = await perform(options.slack, service =>
                    service.channels(params.projectId, params.connectionId, query.cursor)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .post(
            '/api/projects/:projectId/services/slack/:connectionId/sources',
            {
                auth: true,
                params: connection,
                body: Type.Object({ channelId: Type.String({ pattern: channelPattern }) }),
                response: { 200: Type.Object({ sourceId: id }), ...errors },
                detail: detail('addSlackSource', 'Share a Slack channel with the project'),
            },
            async ({ user, params, status, body }) => {
                const { projectId, connectionId } = params
                if (!(await editor(projectId, user.id))) return status(403, denied)
                const result = await perform(options.slack, async service => {
                    const page = await service.attach(projectId, connectionId, body.channelId)
                    return add(projectId, connectionId, user.id, 'page', page.title, page.address)
                })
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
        .delete(
            '/api/projects/:projectId/services/slack/:connectionId',
            {
                auth: true,
                params: connection,
                response: {
                    200: Type.Object({ removed: Type.Boolean() }),
                    ...errors,
                },
                detail: detail('deleteSlackConnection', 'Erase the connection and its copies'),
            },
            async ({ user, params, status }) => {
                if (!(await editor(params.projectId, user.id))) return status(403, denied)
                const result = await perform(options.slack, service =>
                    service.remove(params.projectId, params.connectionId)
                )
                return result.failure ? status(result.code, result.failure) : result.value
            }
        )
    return preserveAuthenticatedRoutes<
        Routes &
            (typeof routes)['~Routes'] &
            (typeof driveRoutes)['~Routes'] &
            (typeof slackRoutes)['~Routes']
    >(slackRoutes)
}
