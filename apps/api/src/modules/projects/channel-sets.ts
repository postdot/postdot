import {
    channelSetChannelLimit,
    checkChannelSetName,
    normalizeChannelSetChannelIds,
    projectChannelSetLimit,
    type ProjectChannelSet,
} from '@postdot/core'
import type { AccessStore, AssistantMemoryStore, ProjectChannelSetStore } from '@postdot/db'

export class ChannelSetError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}

export function checkedChannelSetName(value: string) {
    const checked = checkChannelSetName(value)
    if (checked.ok) return checked.name
    throw new ChannelSetError(
        400,
        'channel_set_invalid',
        checked.problem === 'empty'
            ? 'Give the set a name.'
            : `A set name is at most 60 characters.`
    )
}

type Changes = {
    name?: string
    channelIds?: string[]
}
type Revision = Pick<ProjectChannelSet, 'id' | 'revision'>

function changed() {
    return new ChannelSetError(409, 'channel_set_changed', 'The set has changed. Read it again.')
}

/**
 * Named groups of a project's channels. The project-editor rule matches the guidelines: a
 * project editor or owner, or a workspace manager, may create, rename and delete sets, and
 * viewers only read. A set keeps the id of a channel that was archived or unshared after the
 * set was written; applying the set skips that channel, so the stored list is never rewritten
 * behind the owner's back.
 */
export function createProjectChannelSetService({
    store,
    access,
    context,
    active,
}: {
    store: ProjectChannelSetStore
    access: Pick<
        AccessStore,
        'canAccessProject' | 'isInstanceAdmin' | 'getProjectWorkspaceId' | 'canManageWorkspace'
    >
    context: Pick<AssistantMemoryStore, 'projectName'>
    active: (projectId: string) => Promise<boolean>
}) {
    async function canManage(userId: string, projectId: string) {
        if (!(await active(projectId))) return false
        if (await access.canAccessProject(projectId, userId, 'editor')) return true
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
    }

    async function canRead(userId: string, projectId: string) {
        return (
            (await context.projectName(projectId)) !== null &&
            ((await access.canAccessProject(projectId, userId)) ||
                (await access.isInstanceAdmin(userId)) ||
                (await canManage(userId, projectId)))
        )
    }

    async function requireManager(userId: string, projectId: string) {
        if (!(await canManage(userId, projectId)))
            throw new ChannelSetError(403, 'forbidden', 'Ask a project editor to update the sets.')
    }

    /** The stored channels that one click on the set still selects. */
    async function withActiveChannelIds(projectId: string, sets: readonly ProjectChannelSet[]) {
        const attached = await store.attachedChannels(projectId)
        const activeIds = new Set(
            attached.filter(channel => channel.state === 'active').map(channel => channel.id)
        )
        return sets.map(set => ({
            ...set,
            // Archived or unshared channels are skipped, not removed from the stored list.
            activeChannelIds: set.channelIds.filter(id => activeIds.has(id)),
        }))
    }

    return {
        canManage,
        canRead,
        async list(userId: string, projectId: string) {
            if (!(await canRead(userId, projectId)))
                throw new ChannelSetError(404, 'not_found', 'Project not found.')
            return await withActiveChannelIds(projectId, await store.list(projectId))
        },
        async save(userId: string, projectId: string, input: Changes, previous?: Revision) {
            return await store.transaction(async () => {
                await requireManager(userId, projectId)
                const sets = await store.list(projectId)
                const current = previous && sets.find(set => set.id === previous.id)
                if (previous && (!current || current.revision !== previous.revision))
                    throw changed()
                const name = checkedChannelSetName(input.name ?? current?.name ?? '')
                const stored = current?.channelIds ?? []
                const channelIds = normalizeChannelSetChannelIds(input.channelIds ?? stored)
                if (channelIds.length > channelSetChannelLimit)
                    throw new ChannelSetError(
                        400,
                        'channel_set_invalid',
                        `A set holds at most ${channelSetChannelLimit} channels.`
                    )
                // Only newly added ids are checked against the project: a channel archived or
                // unshared after the set was written keeps its place in the stored list.
                const added = channelIds.filter(id => !stored.includes(id))
                if (added.length > 0) {
                    const attached = new Set(
                        (await store.attachedChannels(projectId)).map(channel => channel.id)
                    )
                    if (added.some(id => !attached.has(id)))
                        throw new ChannelSetError(
                            400,
                            'channel_set_invalid',
                            'Choose channels of this project.'
                        )
                }
                if (current === undefined && sets.length >= projectChannelSetLimit)
                    throw new ChannelSetError(
                        409,
                        'channel_sets_full',
                        'The project already has the maximum number of sets.'
                    )
                const now = Date.now()
                const id = current?.id ?? crypto.randomUUID()
                await store.save({
                    id,
                    projectId,
                    name,
                    channelIds,
                    createdBy: current?.createdBy ?? userId,
                    updatedBy: userId,
                    revision: (current?.revision ?? 0) + 1,
                    createdAt: current?.createdAt ?? now,
                    updatedAt: now,
                })
                return (
                    await withActiveChannelIds(projectId, [
                        (await store.list(projectId)).find(set => set.id === id)!,
                    ])
                )[0]!
            })
        },
        async remove(userId: string, projectId: string, id: string, revision?: number) {
            // Removing a set that is already gone succeeds as a no-op, so a double submit or
            // a retry after a lost response is not an error.
            await store.transaction(async () => {
                await requireManager(userId, projectId)
                const current = (await store.list(projectId)).find(set => set.id === id)
                if (!current) return
                if (revision !== undefined && current.revision !== revision) throw changed()
                await store.remove(projectId, id)
            })
        },
    }
}

export type ProjectChannelSetService = ReturnType<typeof createProjectChannelSetService>
