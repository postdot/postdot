import { randomUUID } from 'node:crypto'

import {
    assistantMemoryBasis,
    assistantMemoryChannelsMax,
    assistantMemorySingleValueTopics,
    assistantMemoryDuplicateThreshold,
    assistantMemorySimilarity,
    checkAssistantMemoryStatement,
    sameAssistantMemoryChannels,
    type AssistantMemoryInstallationConfigView,
    type AssistantMemorySource,
    type AssistantMemoryTopic,
} from '@postdot/core'
import type {
    AccessStore,
    AssistantMemoryInstallationConfig,
    AssistantMemoryRecord,
    AssistantMemoryStore,
} from '@postdot/db'

/**
 * Assistant memory (ADR-106): the rules every surface shares. Studio, the API, MCP, the CLI and
 * the Assistant's own tools all write through this service, so wording, scope, budget and
 * replacement are checked in one place.
 */

export type AssistantMemoryErrorCode =
    | 'memory_off'
    | 'memory_invalid'
    | 'memory_credential'
    | 'memory_project'
    | 'memory_missing'
    | 'memory_changed'
    | 'memory_full'

export class AssistantMemoryError extends Error {
    constructor(
        readonly code: AssistantMemoryErrorCode,
        message: string
    ) {
        super(message)
    }
}

export interface AssistantMemoryChannel {
    readonly id: string
    readonly name: string
}

/** An entry with the names Studio, the API and the prompt show. */
export interface AssistantMemoryView extends Omit<AssistantMemoryRecord, 'userId'> {
    readonly projectName: string | null
    readonly channels: readonly AssistantMemoryChannel[] | null
}

export interface AssistantMemoryWriteInput {
    readonly projectId: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channelIds?: readonly string[] | null
    readonly expiresAt?: number | null
    /** Entries the new one supersedes, with the revision the writer saw. */
    readonly replaces?: readonly { readonly id: string; readonly revision?: number }[]
    readonly basisMessageId?: string | null
    readonly basis?: string | null
    readonly source: AssistantMemorySource
    readonly sourceRef?: string | null
}

export interface AssistantMemoryStatus {
    readonly installation: AssistantMemoryInstallationConfigView
    /** The person's own switch. */
    readonly enabled: boolean
    /** Whether the Assistant and agents read and write memory for this person now. */
    readonly active: boolean
}

export interface AssistantMemoryEvent {
    readonly action: 'create' | 'update' | 'delete' | 'clear' | 'erase'
    readonly userId: string
    readonly actorId: string
    /** `access` when entries go with a project the person can no longer open. */
    readonly source: AssistantMemorySource | 'administrator' | 'access'
    readonly entryIds: readonly string[]
    readonly at?: number
}

export interface AssistantMemoryServiceOptions {
    readonly store: AssistantMemoryStore
    readonly eraseConversationSearch?: (userId: string | null, now: number) => Promise<void>
    /** Erases what the dots of the same people remember (ADR-117). */
    readonly eraseDotMemory?: (userId: string | null) => Promise<void>
    readonly access: Pick<AccessStore, 'canAccessProject' | 'isInstanceAdmin'>
    /** Whether the project is active; archived projects keep entries but stop injecting them. */
    readonly projectActive?: (projectId: string) => Promise<boolean>
    /** The installation switch and limits, saved through the Assistant settings. */
    readonly installation?: {
        readonly read: () => AssistantMemoryInstallationConfig
        readonly save: (config: AssistantMemoryInstallationConfig) => Promise<void>
    }
    /** Records each write without its text (ADR-106 §8 audit). */
    readonly onEvent?: (event: AssistantMemoryEvent) => void
    readonly now?: () => number
    readonly createId?: () => string
}

function limitsFor(config: AssistantMemoryInstallationConfig, projectId: string | null) {
    return projectId === null
        ? {
              entries: config.limits.maxEntriesAllProjects,
              characters: config.limits.maxCharactersAllProjects,
          }
        : {
              entries: config.limits.maxEntriesPerProject,
              characters: config.limits.maxCharactersPerProject,
          }
}

const characters = (value: string) => [...value].length

export function createAssistantMemoryService(options: AssistantMemoryServiceOptions) {
    const { store, access } = options
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID

    async function installation(): Promise<AssistantMemoryInstallationConfig> {
        return options.installation?.read() ?? (await store.installation())
    }

    function record(event: AssistantMemoryEvent) {
        try {
            options.onEvent?.({ ...event, at: now() })
        } catch {
            // Recording never breaks a write.
        }
    }

    async function status(userId: string): Promise<AssistantMemoryStatus> {
        const config = await installation()
        const enabled = await store.personEnabled(userId)
        return {
            installation: { enabled: config.enabled, ...config.limits },
            enabled,
            active: config.enabled && enabled,
        }
    }

    async function requireActive(userId: string): Promise<AssistantMemoryInstallationConfig> {
        const config = await installation()
        if (!config.enabled)
            throw new AssistantMemoryError(
                'memory_off',
                'Assistant memory is off on this installation.'
            )
        if (!(await store.personEnabled(userId)))
            throw new AssistantMemoryError(
                'memory_off',
                'Assistant memory is off. Turn it on in Preferences first.'
            )
        return config
    }

    /** Deletes the person's entries for projects they can no longer open (ADR-106 §4). */
    async function prune(userId?: string, projectId?: string): Promise<void> {
        const filter = {
            ...(userId === undefined ? {} : { userId }),
            ...(projectId === undefined ? {} : { projectId }),
        }
        for (const scope of await store.projectScopes(filter)) {
            if (await access.canAccessProject(scope.projectId, scope.userId)) continue
            const removed = await store.removeProject(scope.userId, scope.projectId)
            if (removed > 0)
                record({
                    action: 'erase',
                    userId: scope.userId,
                    actorId: scope.userId,
                    source: 'access',
                    entryIds: [],
                })
        }
    }

    async function requireProject(userId: string, projectId: string | null): Promise<void> {
        if (projectId === null) return
        if (!(await access.canAccessProject(projectId, userId)))
            throw new AssistantMemoryError('memory_project', 'This project is not available.')
    }

    async function resolveChannels(
        projectId: string | null,
        channelIds: readonly string[] | null | undefined
    ): Promise<readonly string[] | null> {
        if (channelIds === undefined || channelIds === null || channelIds.length === 0) return null
        if (projectId === null)
            throw new AssistantMemoryError(
                'memory_invalid',
                'Only a preference for one project can name channels.'
            )
        const unique = [...new Set(channelIds)]
        if (unique.length > assistantMemoryChannelsMax)
            throw new AssistantMemoryError(
                'memory_invalid',
                `Name at most ${assistantMemoryChannelsMax} channels.`
            )
        const available = new Set((await store.projectChannels(projectId)).map(item => item.id))
        if (unique.some(id => !available.has(id)))
            throw new AssistantMemoryError(
                'memory_invalid',
                'A channel is not in this project. Use channels from the project.'
            )
        return unique.sort()
    }

    function statementOf(value: string): string {
        const checked = checkAssistantMemoryStatement(value)
        if (checked.ok) return checked.statement
        if (checked.problem === 'credential')
            throw new AssistantMemoryError(
                'memory_credential',
                'A preference cannot hold a password, key or token.'
            )
        throw new AssistantMemoryError(
            'memory_invalid',
            checked.problem === 'empty'
                ? 'Write the preference.'
                : 'Keep a preference under 200 characters.'
        )
    }

    function expiryOf(value: number | null | undefined): number | null {
        if (value === undefined || value === null) return null
        if (!Number.isSafeInteger(value) || value <= now())
            throw new AssistantMemoryError('memory_invalid', 'Choose an end date in the future.')
        return value
    }

    /** Checks the scope budget once `leaving` entries are gone and `adding` is stored. */
    function checkBudget(
        config: AssistantMemoryInstallationConfig,
        projectId: string | null,
        scope: readonly AssistantMemoryRecord[],
        leaving: ReadonlySet<string>,
        adding: string
    ) {
        const limits = limitsFor(config, projectId)
        const kept = scope.filter(item => !leaving.has(item.id))
        const total = kept.reduce((sum, item) => sum + characters(item.statement), 0)
        if (kept.length + 1 > limits.entries || total + characters(adding) > limits.characters)
            throw new AssistantMemoryError(
                'memory_full',
                'Memory is full for this scope. Delete or replace a preference first.'
            )
    }

    async function projectName(projectId: string | null): Promise<string | null> {
        return projectId === null ? null : store.projectName(projectId)
    }

    async function view(records: readonly AssistantMemoryRecord[]): Promise<AssistantMemoryView[]> {
        const names = new Map<string, string | null>()
        const nameOf = async (projectId: string | null) => {
            if (projectId === null) return null
            if (!names.has(projectId)) names.set(projectId, await store.projectName(projectId))
            return names.get(projectId) ?? null
        }
        const channels = new Map<string, Map<string, string>>()
        const out: AssistantMemoryView[] = []
        for (const item of records) {
            let named: AssistantMemoryChannel[] | null = null
            if (item.projectId !== null && item.channelIds !== null) {
                let known = channels.get(item.projectId)
                if (known === undefined) {
                    known = new Map(
                        (await store.projectChannels(item.projectId)).map(
                            channel => [channel.id, channel.name] as const
                        )
                    )
                    channels.set(item.projectId, known)
                }
                named = item.channelIds.flatMap(id => {
                    const name = known.get(id)
                    return name === undefined ? [] : [{ id, name }]
                })
            }
            const { userId: _userId, ...entry } = item
            out.push({ ...entry, projectName: await nameOf(item.projectId), channels: named })
        }
        return out
    }

    async function add(
        userId: string,
        input: AssistantMemoryWriteInput
    ): Promise<{
        readonly entry: AssistantMemoryView
        readonly replaced: readonly AssistantMemoryView[]
        readonly replacedRecords: readonly AssistantMemoryRecord[]
    }> {
        const statement = statementOf(input.statement)
        const channelIds = await resolveChannels(input.projectId, input.channelIds)
        const expiresAt = expiryOf(input.expiresAt)
        const basis =
            input.basis === undefined || input.basis === null || input.basis.trim() === ''
                ? null
                : assistantMemoryBasis(input.basis)
        const timestamp = now()
        const id = createId()
        const result = await store.transaction(async () => {
            const config = await requireActive(userId)
            await requireProject(userId, input.projectId)
            const scope = (await store.scope(userId, input.projectId)).filter(
                entry => entry.expiresAt === null || entry.expiresAt > now()
            )
            const byId = new Map(scope.map(item => [item.id, item] as const))
            const leaving = new Map<string, AssistantMemoryRecord>()
            for (const wanted of input.replaces ?? []) {
                const current = byId.get(wanted.id)
                if (current === undefined)
                    throw new AssistantMemoryError(
                        'memory_changed',
                        'A preference it replaces changed or was deleted. Review and try again.'
                    )
                if (wanted.revision !== undefined && wanted.revision !== current.revision)
                    throw new AssistantMemoryError(
                        'memory_changed',
                        'A preference it replaces changed. Review and try again.'
                    )
                leaving.set(current.id, current)
            }
            for (const item of scope) {
                const singleValue =
                    assistantMemorySingleValueTopics.has(input.topic) &&
                    item.topic === input.topic &&
                    sameAssistantMemoryChannels(item.channelIds, channelIds)
                const assistantDuplicate =
                    input.source === 'assistant' &&
                    assistantMemorySimilarity(item.statement, statement) >=
                        assistantMemoryDuplicateThreshold
                if ((!singleValue && !assistantDuplicate) || leaving.has(item.id)) continue
                if (input.source === 'assistant')
                    throw new AssistantMemoryError(
                        'memory_changed',
                        'Review the preference this would replace before saving.'
                    )
                leaving.set(item.id, item)
            }
            checkBudget(config, input.projectId, scope, new Set(leaving.keys()), statement)
            for (const item of leaving.values()) await store.remove(userId, item.id)
            const created: AssistantMemoryRecord = {
                id,
                userId,
                projectId: input.projectId,
                topic: input.topic,
                statement,
                channelIds,
                expiresAt,
                basisMessageId: input.basisMessageId ?? null,
                basis,
                source: input.source,
                sourceRef: input.sourceRef ?? null,
                revision: 1,
                createdAt: timestamp,
                updatedAt: timestamp,
            }
            await store.insert(created)
            return { created, replaced: [...leaving.values()] }
        })
        record({
            action: 'create',
            userId,
            actorId: userId,
            source: input.source,
            entryIds: [id, ...result.replaced.map(item => item.id)],
        })
        const [entry, ...replaced] = await view([result.created, ...result.replaced])
        return { entry: entry!, replaced, replacedRecords: result.replaced }
    }

    async function update(
        userId: string,
        id: string,
        patch: {
            readonly projectId?: string | null
            readonly topic?: AssistantMemoryTopic
            readonly statement?: string
            readonly channelIds?: readonly string[] | null
            readonly expiresAt?: number | null
            readonly revision?: number
        },
        source: AssistantMemorySource
    ): Promise<AssistantMemoryView> {
        const config = await requireActive(userId)
        const current = await store.read(userId, id)
        if (current === null)
            throw new AssistantMemoryError('memory_missing', 'This preference was not found.')
        const projectId = patch.projectId === undefined ? current.projectId : patch.projectId
        await requireProject(userId, projectId)
        const topic = patch.topic ?? current.topic
        const statement =
            patch.statement === undefined ? current.statement : statementOf(patch.statement)
        const channelIds = await resolveChannels(
            projectId,
            patch.channelIds === undefined
                ? projectId === current.projectId
                    ? current.channelIds
                    : null
                : patch.channelIds
        )
        const expiresAt =
            patch.expiresAt === undefined
                ? current.expiresAt
                : patch.expiresAt === null
                  ? null
                  : patch.expiresAt === current.expiresAt
                    ? current.expiresAt
                    : expiryOf(patch.expiresAt)
        const removed = await store.transaction(async () => {
            const live = await store.read(userId, id)
            const expectedRevision = patch.revision ?? current.revision
            if (live === null || live.revision !== expectedRevision)
                throw new AssistantMemoryError(
                    'memory_changed',
                    'This preference changed meanwhile. Reload and try again.'
                )
            const scope = (await store.scope(userId, projectId)).filter(
                item => item.id !== id && (item.expiresAt === null || item.expiresAt > now())
            )
            const leaving = new Set<string>()
            if (assistantMemorySingleValueTopics.has(topic)) {
                for (const item of scope) {
                    if (
                        item.topic === topic &&
                        sameAssistantMemoryChannels(item.channelIds, channelIds)
                    )
                        leaving.add(item.id)
                }
            }
            checkBudget(config, projectId, scope, leaving, statement)
            for (const other of leaving) await store.remove(userId, other)
            await store.update(
                userId,
                id,
                { projectId, topic, statement, channelIds, expiresAt },
                now()
            )
            return [...leaving]
        })
        record({ action: 'update', userId, actorId: userId, source, entryIds: [id, ...removed] })
        const updated = await store.read(userId, id)
        return (await view([updated!]))[0]!
    }

    async function remove(
        userId: string,
        ids: readonly string[],
        source: AssistantMemorySource,
        expected?: ReadonlyMap<string, number>
    ): Promise<number> {
        const removed = await store.transaction(async () => {
            if (source === 'assistant') await requireActive(userId)
            const found: string[] = []
            for (const id of new Set(ids)) {
                const current = await store.read(userId, id)
                const revision = expected?.get(id)
                if (revision !== undefined && revision !== current?.revision)
                    throw new AssistantMemoryError(
                        'memory_changed',
                        'A preference changed after approval. Review and try again.'
                    )
                if (current === null) continue
                if (source === 'assistant') await requireProject(userId, current.projectId)
                await store.remove(userId, id)
                found.push(id)
            }
            return found
        })
        if (removed.length > 0)
            record({ action: 'delete', userId, actorId: userId, source, entryIds: removed })
        return removed.length
    }

    return {
        status,
        prune,

        /** Every entry of the person, also while memory is off, so they can review and erase it. */
        async list(userId: string): Promise<AssistantMemoryView[]> {
            await prune(userId)
            return view(await store.list(userId))
        },

        async read(userId: string, id: string): Promise<AssistantMemoryView | null> {
            const entry = await store.read(userId, id)
            if (
                entry === null ||
                (entry.projectId !== null &&
                    !(await access.canAccessProject(entry.projectId, userId)))
            )
                return null
            return (await view([entry]))[0] ?? null
        },

        /**
         * What the Assistant and agents apply: live entries for all projects, then for the
         * project in use, in injection order. Empty while memory is off for the person.
         */
        async effective(userId: string, projectId: string | null): Promise<AssistantMemoryView[]> {
            if (!(await status(userId)).active) return []
            if (projectId !== null) {
                await prune(userId, projectId)
                const usable =
                    (await access.canAccessProject(projectId, userId)) &&
                    ((await options.projectActive?.(projectId)) ?? true)
                if (!usable) return view(await store.effective(userId, null, now()))
            }
            return view(await store.effective(userId, projectId, now()))
        },

        /** Entries of one scope, for duplicate and budget checks before a card is shown. */
        async scope(userId: string, projectId: string | null): Promise<AssistantMemoryView[]> {
            return view(await store.scope(userId, projectId))
        },

        async channels(projectId: string): Promise<readonly AssistantMemoryChannel[]> {
            return store.projectChannels(projectId)
        },

        projectName,
        add,
        update,
        remove,

        async clear(userId: string, source: AssistantMemorySource): Promise<number> {
            const count = await store.transaction(async () => {
                await options.eraseConversationSearch?.(userId, now())
                return store.removeAll(userId)
            })
            record({ action: 'clear', userId, actorId: userId, source, entryIds: [] })
            return count
        },

        /** Undo a saved proposal as one write, preserving later changes to the scope. */
        async undo(
            userId: string,
            id: string,
            entries: readonly AssistantMemoryRecord[]
        ): Promise<number> {
            const restored = await store.transaction(async () => {
                const saved = await store.read(userId, id)
                if (saved === null || saved.revision !== 1)
                    throw new AssistantMemoryError(
                        'memory_changed',
                        'This preference has changed or is no longer saved.'
                    )
                await requireProject(userId, saved.projectId)
                const config = await installation()
                const scope = (await store.scope(userId, saved.projectId)).filter(
                    entry =>
                        entry.id !== id && (entry.expiresAt === null || entry.expiresAt > now())
                )
                const restore = entries.filter(
                    entry =>
                        entry.userId === userId &&
                        entry.projectId === saved.projectId &&
                        (entry.expiresAt === null || entry.expiresAt > now())
                )
                for (const entry of restore) {
                    if (
                        scope.some(
                            current =>
                                current.id === entry.id ||
                                (assistantMemorySingleValueTopics.has(entry.topic) &&
                                    current.topic === entry.topic &&
                                    sameAssistantMemoryChannels(
                                        current.channelIds,
                                        entry.channelIds
                                    ))
                        )
                    )
                        throw new AssistantMemoryError(
                            'memory_changed',
                            'A replacement preference was saved after this one.'
                        )
                    checkBudget(config, saved.projectId, scope, new Set(), entry.statement)
                    scope.push(entry)
                }
                await store.remove(userId, id)
                for (const entry of restore)
                    await store.insert({ ...entry, revision: entry.revision + 1 })
                return restore
            })
            record({
                action: 'delete',
                userId,
                actorId: userId,
                source: 'assistant',
                entryIds: [id, ...restored.map(entry => entry.id)],
            })
            return restored.length
        },

        async setEnabled(userId: string, enabled: boolean): Promise<AssistantMemoryStatus> {
            await store.setPersonEnabled(userId, enabled, now())
            return status(userId)
        },

        installation,

        isAdministrator(userId: string): Promise<boolean> {
            return access.isInstanceAdmin(userId)
        },

        /** Turns memory on for the installation; only an installation administrator may. */
        async enableInstallation(userId: string): Promise<void> {
            if (!(await access.isInstanceAdmin(userId)))
                throw new AssistantMemoryError(
                    'memory_off',
                    'Only an installation administrator can turn on memory.'
                )
            const config = await installation()
            if (config.enabled) return
            if (options.installation === undefined)
                throw new AssistantMemoryError('memory_off', 'Assistant memory is unavailable.')
            await options.installation.save({ ...config, enabled: true })
        },

        async counts(): Promise<{
            readonly total: number
            readonly members: readonly { readonly userId: string; readonly count: number }[]
        }> {
            const byUser = await store.countByUser()
            return {
                total: [...byUser.values()].reduce((sum, count) => sum + count, 0),
                members: [...byUser].map(([userId, count]) => ({ userId, count })),
            }
        },

        /** An administrator erases one member's memory, or every member's. */
        async erase(actorId: string, userId: string | null): Promise<number> {
            const count = await store.transaction(async () => {
                await options.eraseConversationSearch?.(userId, now())
                await options.eraseDotMemory?.(userId)
                return userId === null ? store.removeEverything() : store.removeAll(userId)
            })
            record({
                action: 'erase',
                userId: userId ?? '*',
                actorId,
                source: 'administrator',
                entryIds: [],
            })
            return count
        },

        /** Daily: deletes expired entries and entries for projects people can no longer open. */
        async sweep(): Promise<void> {
            await store.removeExpired(now())
            await prune()
        },
    }
}
export type AssistantMemoryService = ReturnType<typeof createAssistantMemoryService>
