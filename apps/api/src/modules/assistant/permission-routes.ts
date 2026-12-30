import type { PostdotAuth } from '@postdot/auth'
import {
    choicesOfLevel,
    defaultPermissions,
    isPermissionChoice,
    isPermissionFamily,
    isPermissionLevel,
    levelOfChoices,
    permissionFamilies,
    type PermissionChoice,
    type PermissionFamily,
    type ProjectPermissions,
} from '@postdot/core/assistant-permissions'
import type { AccessStore, AssistantPermissionStore } from '@postdot/db'
import { Elysia } from 'elysia'

import { assistantUnauthorized, assistantUserId } from './session'

/**
 * What a person lets their Assistant do in a project without asking. Only somebody signed in
 * reads or changes it, for themselves: no key and no tool of the Assistant reaches these routes.
 */
export interface AssistantPermissionRoutesOptions {
    readonly auth: PostdotAuth
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly permissions: Pick<AssistantPermissionStore, 'read' | 'choose'>
    readonly inExtension?: (userId: string, projectId: string) => Promise<boolean>
    readonly requiresTwoFactorSetup?: (userId: string) => Promise<boolean>
}

const hidden = { detail: { hide: true } }
const answer = (value: object, status = 200) =>
    Response.json(value, { status, headers: { 'cache-control': 'no-store' } })
const problem = (status: number, code: string, message: string) =>
    answer({ error: { code, message } }, status)

type Choices = Partial<Record<PermissionFamily, PermissionChoice | null>>

/** `{ level }` says every line at once, `{ family, choice }` one of them. Null forgets it. */
function readChoices(body: unknown): Choices | null {
    if (typeof body !== 'object' || body === null) return null
    const { level, family, choice } = body as Record<string, unknown>
    if (level !== undefined)
        return family === undefined && choice === undefined && isPermissionLevel(level)
            ? choicesOfLevel(level)
            : null
    return isPermissionFamily(family) && (choice === null || isPermissionChoice(choice))
        ? { [family]: choice }
        : null
}

export function createAssistantPermissionRoutes(options: AssistantPermissionRoutesOptions) {
    const { auth, access, permissions } = options

    async function view(userId: string, projectId: string): Promise<ProjectPermissions> {
        const saved = await permissions.read(userId, projectId)
        const choices = { ...defaultPermissions }
        for (const family of permissionFamilies)
            choices[family] = saved[family]?.choice ?? choices[family]
        return {
            projectId,
            level: levelOfChoices(choices),
            families: permissionFamilies.map(family => ({
                family,
                choice: choices[family],
                chosenAt: saved[family]?.chosenAt ?? null,
            })),
            inExtension: (await options.inExtension?.(userId, projectId)) ?? false,
        }
    }

    async function guarded(
        request: Request,
        projectId: string,
        run: (userId: string) => Promise<Response>
    ): Promise<Response> {
        const userId = await assistantUserId(auth, request)
        if (userId === null) return assistantUnauthorized()
        if (await options.requiresTwoFactorSetup?.(userId))
            return problem(
                403,
                'two_factor_setup_required',
                'Two-factor authentication must be set up before accessing Postdot'
            )
        if (!(await access.canAccessProject(projectId, userId)))
            return problem(404, 'not_found', 'Project not found')
        return run(userId)
    }

    return new Elysia({ name: 'assistant-permissions' })
        .get('/api/assistant/permissions/:projectId', hidden, ({ request, params }) =>
            guarded(request, params.projectId, async userId =>
                answer(await view(userId, params.projectId))
            )
        )
        .put('/api/assistant/permissions/:projectId', hidden, ({ request, params }) =>
            guarded(request, params.projectId, async userId => {
                const choices = readChoices(await request.json().catch(() => null))
                if (choices === null)
                    return problem(
                        400,
                        'invalid_permission',
                        'Expected level, or family and choice'
                    )
                await permissions.choose(userId, params.projectId, choices)
                return answer(await view(userId, params.projectId))
            })
        )
}
