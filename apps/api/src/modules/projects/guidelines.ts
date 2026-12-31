import {
    checkProjectGuidelineStatement,
    sameAssistantMemoryChannels,
    type AssistantMemorySource,
    type ProjectGuideline,
    type ProjectGuidelineTopic,
} from '@postdot/core'
import type { AccessStore, AssistantMemoryStore, ProjectGuidelineStore } from '@postdot/db'

export class GuidelineError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}

export function checkedGuidelineStatement(value: string) {
    const checked = checkProjectGuidelineStatement(value)
    if (checked.ok) return checked.statement
    throw new GuidelineError(
        400,
        'guideline_invalid',
        checked.problem === 'credential'
            ? 'A guideline cannot hold a password, key or token.'
            : 'Write a guideline of 1 to 300 characters.'
    )
}

type Changes = {
    topic?: ProjectGuidelineTopic
    statement?: string
    channelIds?: string[] | null
    source: AssistantMemorySource
    sourceRef?: string | null
    sourceConversationId?: string | null
    basisMessageId?: string
    basis?: string
    origins?: ProjectGuideline['origins']
}
type Revision = Pick<ProjectGuideline, 'id' | 'revision'>

function changed() {
    return new GuidelineError(409, 'guideline_changed', 'The guideline has changed. Read it again.')
}

/**
 * The public row. `basis` stays: it is the author's own message excerpt the rule was grounded
 * in, and showing it is what lets every participant check a model-written statement against
 * what was actually said. Source ids stay internal routing data.
 */
export function publicGuideline({
    basisMessageId: _basisMessageId,
    sourceRef: _sourceRef,
    sourceConversationId: _sourceConversationId,
    ...entry
}: ProjectGuideline) {
    return entry
}

export function createProjectGuidelineService({
    store,
    access,
    context,
    active,
    onChange,
}: {
    store: ProjectGuidelineStore
    access: Pick<
        AccessStore,
        'canAccessProject' | 'isInstanceAdmin' | 'getProjectWorkspaceId' | 'canManageWorkspace'
    >
    context: Pick<AssistantMemoryStore, 'projectName' | 'projectChannels'>
    active: (projectId: string) => Promise<boolean>
    onChange?: (event: {
        userId: string
        projectId: string
        entryId: string
        source: AssistantMemorySource
        action: 'save' | 'delete' | 'undo'
        at: number
    }) => void
}) {
    /**
     * The project-editor rule for guidelines, shared with the shared-conversation memory
     * store: a project editor or owner, or a workspace manager, may create, edit and delete
     * entries. Whoever can write a rule through the Assistant can also change it here, and
     * viewers only read. Installation administrators read guidelines; they do not write them.
     */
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
            throw new GuidelineError(
                403,
                'forbidden',
                'Ask a project editor to update the guidelines.'
            )
    }

    return {
        canManage,
        canRead,
        channels: context.projectChannels,
        /** What the project keeps, for the server itself: whoever reads it was checked before. */
        stored: store.list,
        limits: store.limits,
        setLimits: store.setLimits,
        async list(
            userId: string,
            projectId: string,
            filter?: { readonly conversationId?: string }
        ) {
            if (!(await canRead(userId, projectId)))
                throw new GuidelineError(404, 'not_found', 'Project not found.')
            const entries = await store.list(projectId)
            return filter?.conversationId === undefined
                ? entries
                : entries.filter(entry => entry.sourceConversationId === filter.conversationId)
        },
        async effective(userId: string, projectId: string) {
            if (!(await active(projectId)) || !(await canRead(userId, projectId))) return []
            const limits = await store.limits()
            let characters = 0
            return (await store.list(projectId)).slice(0, limits.maxEntries).filter(entry => {
                characters += [...entry.statement].length
                return characters <= limits.maxCharacters
            })
        },
        async save(userId: string, projectId: string, input: Changes, previous?: Revision) {
            const result = await store.transaction(async () => {
                await requireManager(userId, projectId)
                const entries = await store.list(projectId)
                const current = previous && entries.find(entry => entry.id === previous.id)
                if (previous && (!current || current.revision !== previous.revision))
                    throw changed()
                const topic = input.topic ?? current?.topic
                if (topic === undefined)
                    throw new GuidelineError(400, 'guideline_invalid', 'Choose a guideline topic.')
                const statement = checkedGuidelineStatement(
                    input.statement ?? current?.statement ?? ''
                )
                const selectedChannels =
                    input.channelIds === undefined ? current?.channelIds : input.channelIds
                const channelIds = selectedChannels?.length
                    ? [...new Set(selectedChannels)].sort()
                    : null
                if (
                    channelIds &&
                    input.channelIds !== undefined &&
                    !sameAssistantMemoryChannels(channelIds, current?.channelIds ?? null)
                ) {
                    const available = new Set(
                        (await context.projectChannels(projectId)).map(channel => channel.id)
                    )
                    if (channelIds.length > 10 || channelIds.some(id => !available.has(id)))
                        throw new GuidelineError(
                            400,
                            'guideline_invalid',
                            'Choose up to 10 active project channels.'
                        )
                }
                const kept = entries.filter(entry => entry.id !== current?.id)
                const limits = await store.limits()
                const total =
                    [...statement].length +
                    kept.reduce((sum, entry) => sum + [...entry.statement].length, 0)
                const reducesOverage =
                    current !== undefined && [...statement].length <= [...current.statement].length
                if (
                    !reducesOverage &&
                    (kept.length + 1 > limits.maxEntries || total > limits.maxCharacters)
                )
                    throw new GuidelineError(
                        409,
                        'guidelines_full',
                        'The project guidelines are full.'
                    )
                if (current && current.statement !== statement) await store.closeLearned(current)
                const now = Date.now()
                const id = current?.id ?? crypto.randomUUID()
                await store.save({
                    id,
                    projectId,
                    topic,
                    statement,
                    channelIds,
                    source: input.source,
                    sourceRef: input.sourceRef ?? null,
                    // An edit changes the rule and the editor. It keeps where the rule came from.
                    sourceConversationId:
                        input.sourceConversationId ?? current?.sourceConversationId ?? null,
                    basisMessageId: input.basisMessageId ?? current?.basisMessageId ?? null,
                    basis:
                        input.basis ??
                        (input.source === 'studio' ? null : (current?.basis ?? null)),
                    origins: input.origins ?? current?.origins ?? [],
                    createdBy: current?.createdBy ?? (current ? null : userId),
                    updatedBy: userId,
                    revision: (current?.revision ?? 0) + 1,
                    createdAt: current?.createdAt ?? now,
                    updatedAt: now,
                })
                return {
                    entry: (await store.list(projectId)).find(entry => entry.id === id)!,
                    previous: current ?? null,
                }
            })
            onChange?.({
                userId,
                projectId,
                entryId: result.entry.id,
                source: input.source,
                action: 'save',
                at: result.entry.updatedAt,
            })
            return result
        },
        async remove(
            userId: string,
            projectId: string,
            id: string,
            source: AssistantMemorySource,
            revision?: number
        ) {
            // Undo is idempotent: removing an entry that is already gone succeeds as a no-op,
            // so a double submit or a retry after a lost response is not an error.
            const removed = await store.transaction(async () => {
                await requireManager(userId, projectId)
                const current = (await store.list(projectId)).find(entry => entry.id === id)
                if (!current) return false
                if (revision !== undefined && current.revision !== revision) throw changed()
                await store.closeLearned(current)
                await store.remove(projectId, id)
                return true
            })
            if (removed)
                onChange?.({
                    userId,
                    projectId,
                    entryId: id,
                    source,
                    action: 'delete',
                    at: Date.now(),
                })
        },
        async undo(
            userId: string,
            projectId: string,
            revision: Revision,
            previous: ProjectGuideline | null
        ) {
            const undone = await store.transaction(async () => {
                await requireManager(userId, projectId)
                const current = (await store.list(projectId)).find(
                    entry => entry.id === revision.id
                )
                // A second Undo is a no-op: the entry it would remove is already gone.
                if (current === undefined) return false
                if (current.revision !== revision.revision) throw changed()
                await store.closeLearned(current)
                if (previous === null) await store.remove(projectId, revision.id)
                else
                    await store.save({
                        ...previous,
                        updatedBy: userId,
                        updatedAt: Date.now(),
                        revision: current.revision + 1,
                    })
                return true
            })
            if (undone)
                onChange?.({
                    userId,
                    projectId,
                    entryId: revision.id,
                    source: 'assistant',
                    action: 'undo',
                    at: Date.now(),
                })
        },
    }
}

export type ProjectGuidelineService = ReturnType<typeof createProjectGuidelineService>
