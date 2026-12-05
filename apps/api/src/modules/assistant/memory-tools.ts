import {
    assistantMemoryBasis,
    assistantMemoryDuplicateThreshold,
    assistantMemorySimilarity,
    assistantMemorySingleValueTopics,
    assistantMemoryShortId,
    assistantMemoryTopics,
    assistantMemoryUrlHosts,
    checkAssistantMemoryStatement,
    isAssistantMemoryTopic,
    looksLikeAssistantMemoryCredential,
    matchesAssistantMemoryReference,
    parseAssistantLocalTime,
    sameAssistantMemoryChannels,
    type AssistantMemoryDecision,
    type AssistantMemoryPinnedEntry,
    type AssistantMemoryScope,
    type AssistantMemoryScopeReview,
    type AssistantMemorySnapshot,
} from '@postdot/core'
import type { AssistantMemoryRecord } from '@postdot/db'

import { trustedWriteProjects } from './approval-scope'
import {
    AssistantToolError,
    resolveAssistantToolProject,
    type AssistantApi,
} from './assistant-tools'
import {
    AssistantMemoryError,
    type AssistantMemoryService,
    type AssistantMemoryView,
} from './memory'
import { studioContextMessageId } from './prompt'
import { contextPrefix, notePrefix } from './view'

/**
 * The Assistant's memory tools (ADR-106 §7). `list_memories` reads; `remember` and `forget` always
 * park for a card, even inside the open project. Before parking, code pins a snapshot: the
 * reformulated entry, its scope, the entries it replaces and the person's own message it comes
 * from, checked server-side by id. Only the person's click on that card commits the write.
 */

export const assistantMemoryWriteToolNames: ReadonlySet<string> = new Set(['remember', 'forget'])

/** Refused before parking: the proposal does not cite a message the person typed. */
export class AssistantMemoryGroundingError extends Error {}

export const assistantMemoryGroundingRefusal = 'Not done: memory needs something you said.'

const projectContextId = /^\[Studio context: [^\]]*\(id ([A-Za-z0-9_-]{1,100})\),/
const choicePrefix = /^\[Studio choice: \d+\]\n/

const memoryReferences = {
    type: 'array',
    items: { type: 'string', maxLength: 64 },
    maxItems: 20,
    description:
        'Saved preference references such as m3f9a2c1d, from saved_preferences or list_memories.',
}

export const assistantMemoryToolDeclarations = [
    {
        name: 'list_memories',
        description:
            "List the person's saved preferences: all of them, or those that apply in one project.",
        parameters: {
            type: 'object',
            properties: {
                project: {
                    type: 'string',
                    description: 'A project name or id, to list what applies there.',
                },
            },
            additionalProperties: false,
        },
        approval: false,
    },
    {
        name: 'remember',
        description:
            'Propose saving one durable preference of the person. Studio shows a card; nothing is stored before the person confirms.',
        parameters: {
            type: 'object',
            properties: {
                scope: { type: 'string', enum: ['all_projects', 'project'] },
                project: {
                    type: 'string',
                    description:
                        'For scope project: the project name or id. Defaults to the project open in Studio.',
                },
                topic: { type: 'string', enum: [...assistantMemoryTopics] },
                statement: {
                    type: 'string',
                    maxLength: 200,
                    description: "One concise preference in the person's language.",
                },
                channels: {
                    type: 'array',
                    items: { type: 'string' },
                    maxItems: 10,
                    description: 'For scope project only: channel names or ids it applies to.',
                },
                expiresAt: {
                    type: 'string',
                    description: 'For a temporary preference: the last day, as YYYY-MM-DD.',
                },
                replaces: memoryReferences,
                basisMessageId: {
                    type: 'string',
                    maxLength: 32,
                    description:
                        "The message id on the Studio context line of the person's message this comes from.",
                },
            },
            required: ['scope', 'topic', 'statement', 'basisMessageId'],
            additionalProperties: false,
        },
        approval: true,
    },
    {
        name: 'forget',
        description:
            'Propose deleting saved preferences the person asked to remove. Studio shows a card first.',
        parameters: {
            type: 'object',
            properties: { entries: { ...memoryReferences, minItems: 1 } },
            required: ['entries'],
            additionalProperties: false,
        },
        approval: true,
    },
] as const

export interface AssistantMemoryToolContext {
    readonly memory: AssistantMemoryService
    readonly userId: string
    readonly conversationId: string
    readonly api: AssistantApi
}

/** What the server keeps to answer Undo; never shown to the model or to Studio. */
export interface AssistantMemoryUndo {
    readonly entryId: string
    readonly restore: readonly AssistantMemoryRecord[]
}

function pin(entry: AssistantMemoryView): AssistantMemoryPinnedEntry {
    return {
        id: entry.id,
        projectId: entry.projectId,
        projectName: entry.projectName,
        topic: entry.topic,
        statement: entry.statement,
        channelIds: entry.channelIds,
        revision: entry.revision,
    }
}

function text(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.trim() === '')
        throw new AssistantToolError(`Provide ${field}.`)
    return value.trim()
}

function references(value: unknown): string[] {
    if (value === undefined) return []
    if (!Array.isArray(value) || value.some(item => typeof item !== 'string'))
        throw new AssistantToolError('Pass saved preference references such as m3f9a2c1d.')
    return [...new Set(value as string[])]
}

function resolveReferences(
    wanted: readonly string[],
    entries: readonly AssistantMemoryView[]
): AssistantMemoryView[] {
    return wanted.map(reference => {
        const match = entries.find(entry => matchesAssistantMemoryReference(entry.id, reference))
        if (match === undefined)
            throw new AssistantToolError(
                `No saved preference ${reference} here. Use list_memories to read the references.`
            )
        return match
    })
}

/** Midnight after the given day, in the zone; the entry stops applying then. */
function expiryOf(value: unknown, timeZone: string, now: number): number | null {
    if (value === undefined || value === null || value === '') return null
    const day = text(value, 'the last day')
    const date = new Date(`${day}T00:00:00Z`)
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day)
        throw new AssistantToolError('Write the last day as YYYY-MM-DD.')
    date.setUTCDate(date.getUTCDate() + 1)
    const expiresAt = parseAssistantLocalTime(`${date.toISOString().slice(0, 10)} 00:00`, timeZone)
    if (expiresAt === null || expiresAt <= now)
        throw new AssistantToolError('The last day must be today or later.')
    return expiresAt
}

/**
 * The person's message a proposal cites, from the stored transcript: a message they typed in
 * this conversation, not a choice reply, a tool result or Postdot data.
 */
export function groundingMessage(userTexts: readonly string[], basisMessageId: string): string {
    const message = userTexts.find(entry => studioContextMessageId(entry) === basisMessageId)
    if (message === undefined) throw new AssistantMemoryGroundingError()
    const body = message.replace(contextPrefix, '').replace(notePrefix, '')
    if (choicePrefix.test(body) || body.trim() === '') throw new AssistantMemoryGroundingError()
    return body
}

/**
 * Pins what a memory card shows before the call parks. `userTexts` lists the person's stored
 * messages, newest first, with their Studio context lines.
 */
export async function captureAssistantMemorySnapshot(
    name: string,
    input: Readonly<Record<string, unknown>>,
    context: AssistantMemoryToolContext,
    userTexts: readonly string[]
): Promise<AssistantMemorySnapshot> {
    const { memory, userId, api } = context
    const status = await memory.status(userId)
    if (name === 'forget') {
        if (!status.active) throw new AssistantToolError('Assistant memory is off.')
        const entries = resolveReferences(references(input.entries), await memory.list(userId))
        if (entries.length === 0) throw new AssistantToolError('Name the preferences to delete.')
        const trusted = trustedWriteProjects(userTexts)
        if (entries.some(entry => entry.projectId !== null && !trusted.has(entry.projectId)))
            throw new AssistantToolError(
                'To delete a project preference, open or @-reference that project first.'
            )
        return {
            kind: 'memory',
            action: 'forget',
            scope: entries.every(entry => entry.projectId === null) ? 'all_projects' : 'project',
            project: null,
            replaces: [],
            forget: entries.map(pin),
        }
    }
    if (name !== 'remember') throw new AssistantToolError(`Action ${name} is not a memory action.`)

    let optIn: AssistantMemorySnapshot['optIn']
    if (!status.installation.enabled) {
        if (!(await memory.isAdministrator(userId)))
            throw new AssistantToolError('Assistant memory is off on this installation.')
        optIn = 'installation'
    } else if (!status.enabled) optIn = 'person'

    const basisMessageId = text(input.basisMessageId, 'basisMessageId')
    const message = groundingMessage(userTexts, basisMessageId)
    if (looksLikeAssistantMemoryCredential(message.normalize('NFKC')))
        throw new AssistantToolError('Use a message without passwords, keys or tokens.')
    const basis = assistantMemoryBasis(message)

    const scope: AssistantMemoryScope = input.scope === 'project' ? 'project' : 'all_projects'
    if (input.scope !== 'project' && input.scope !== 'all_projects')
        throw new AssistantToolError('Choose scope all_projects or project.')
    const trusted = trustedWriteProjects(userTexts)
    const activeId = userTexts.length === 0 ? undefined : projectContextId.exec(userTexts[0]!)?.[1]
    let project: { id: string; name: string; timeZone: string } | null = null
    if (scope === 'project') {
        const wanted = input.project ?? activeId
        if (wanted === undefined)
            throw new AssistantToolError('Name the project, or save it for all projects.')
        project = await resolveAssistantToolProject(api, wanted)
        if (!trusted.has(project.id))
            throw new AssistantToolError(
                'A preference for a project needs that project open in Studio or @-referenced by the person.'
            )
    } else if (activeId !== undefined) {
        // The open project is offered as the other scope on the card.
        project = await resolveAssistantToolProject(api, activeId, true).catch(() => null)
    }

    if (!isAssistantMemoryTopic(input.topic))
        throw new AssistantToolError(`Choose a topic: ${assistantMemoryTopics.join(', ')}.`)
    const topic = input.topic
    const checked = checkAssistantMemoryStatement(text(input.statement, 'the statement'))
    if (!checked.ok)
        throw new AssistantToolError(
            checked.problem === 'credential'
                ? 'A preference cannot hold a password, key or token.'
                : checked.problem === 'too_long'
                  ? 'Keep the statement under 200 characters.'
                  : 'Provide the statement.'
        )
    const statement = checked.statement

    let channels: { id: string; name: string }[] = []
    const wantedChannels = input.channels === undefined ? [] : references(input.channels)
    if (wantedChannels.length > 0) {
        if (scope !== 'project' || project === null)
            throw new AssistantToolError('Only a preference for one project can name channels.')
        const available = await memory.channels(project.id)
        channels = wantedChannels.map(wanted => {
            const match =
                available.find(channel => channel.id === wanted) ??
                available.find(channel => channel.name.toLowerCase() === wanted.toLowerCase())
            if (match === undefined)
                throw new AssistantToolError(
                    `No channel ${wanted} in ${project!.name}. Channels: ${available.map(channel => channel.name).join(', ') || 'none'}.`
                )
            return { id: match.id, name: match.name }
        })
    }
    const channelIds = channels.length === 0 ? null : channels.map(channel => channel.id).sort()
    const expiresAt = expiryOf(
        input.expiresAt,
        scope === 'project' && project !== null ? project.timeZone : 'UTC',
        api.now()
    )

    const review = async (
        projectId: string | null,
        channelIds: readonly string[] | null,
        explicit: readonly string[]
    ): Promise<AssistantMemoryScopeReview> => {
        const existing = (await memory.scope(userId, projectId)).filter(
            entry => entry.expiresAt === null || entry.expiresAt > api.now()
        )
        const replaced = new Map(
            resolveReferences(explicit, existing).map(entry => [entry.id, entry])
        )
        for (const entry of existing) {
            const sameValue =
                assistantMemorySingleValueTopics.has(topic) &&
                entry.topic === topic &&
                sameAssistantMemoryChannels(entry.channelIds, channelIds)
            if (
                sameValue ||
                assistantMemorySimilarity(entry.statement, statement) >=
                    assistantMemoryDuplicateThreshold
            )
                replaced.set(entry.id, entry)
        }
        const limits = status.installation
        const kept = existing.filter(entry => !replaced.has(entry.id))
        const characters =
            kept.reduce((sum, entry) => sum + [...entry.statement].length, 0) +
            [...statement].length
        const full =
            kept.length + 1 >
                (projectId === null ? limits.maxEntriesAllProjects : limits.maxEntriesPerProject) ||
            characters >
                (projectId === null
                    ? limits.maxCharactersAllProjects
                    : limits.maxCharactersPerProject)
        return {
            replaces: [...replaced.values()].map(pin),
            ...(full ? { full: true, scopeEntries: kept.map(pin) } : {}),
        }
    }
    const proposed = await review(
        scope === 'project' ? project!.id : null,
        channelIds,
        references(input.replaces)
    )
    const alternate =
        project === null
            ? undefined
            : await review(scope === 'project' ? null : project.id, null, [])
    const urlHosts = assistantMemoryUrlHosts(statement)
    return {
        kind: 'memory',
        action: 'remember',
        scope,
        project: project === null ? null : { id: project.id, name: project.name },
        topic,
        statement,
        ...(channels.length > 0 ? { channels } : {}),
        expiresAt,
        basisMessageId,
        basis,
        ...(urlHosts.length > 0 ? { urlHosts } : {}),
        ...proposed,
        ...(alternate === undefined ? {} : { alternate }),
        ...(optIn === undefined ? {} : { optIn }),
    }
}

/** Reads the person's edits from an approval, keeping only what the card allows. */
export function readAssistantMemoryDecision(value: unknown): AssistantMemoryDecision {
    if (typeof value !== 'object' || value === null) return {}
    const raw = value as Record<string, unknown>
    return {
        ...(typeof raw.statement === 'string' ? { statement: raw.statement } : {}),
        ...(raw.scope === 'all_projects' || raw.scope === 'project' ? { scope: raw.scope } : {}),
        ...(Array.isArray(raw.remove)
            ? { remove: raw.remove.filter((item): item is string => typeof item === 'string') }
            : {}),
    }
}

function memoryMessage(error: unknown): never {
    if (error instanceof AssistantMemoryError) {
        if (error.code === 'memory_changed')
            throw new AssistantToolError(
                'A saved preference changed after approval. Nothing was saved.'
            )
        throw new AssistantToolError(error.message)
    }
    throw error
}

export interface AssistantMemoryToolResult {
    readonly text: string
    readonly block?: {
        readonly kind: 'memory-saved'
        readonly entryId: string
        readonly statement: string
        readonly scope: AssistantMemoryScope
        readonly projectName?: string
        readonly replaced: number
    }
    readonly undo?: AssistantMemoryUndo
}

function line(entry: AssistantMemoryView): string {
    const scope =
        entry.projectId === null
            ? 'all projects'
            : `project ${entry.projectName ?? entry.projectId}`
    const channels =
        entry.channels === null || entry.channels.length === 0
            ? ''
            : `, channels ${entry.channels.map(channel => channel.name).join(', ')}`
    return `[${assistantMemoryShortId(entry.id)}] ${scope}, ${entry.topic}${channels}: ${entry.statement}`
}

/** Runs a memory tool; writes run only from the snapshot pinned for the card. */
export async function runAssistantMemoryTool(
    name: string,
    input: Readonly<Record<string, unknown>>,
    context: AssistantMemoryToolContext,
    snapshot?: AssistantMemorySnapshot,
    decision: AssistantMemoryDecision = {}
): Promise<AssistantMemoryToolResult> {
    const { memory, userId } = context
    if (name === 'list_memories') {
        const status = await memory.status(userId)
        if (!status.active) return { text: 'Memory is off for this person; nothing is applied.' }
        const entries =
            input.project === undefined
                ? await memory.list(userId)
                : await memory.effective(
                      userId,
                      (await resolveAssistantToolProject(context.api, input.project)).id
                  )
        return {
            text: entries.length === 0 ? 'No saved preferences.' : entries.map(line).join('\n'),
        }
    }
    if (snapshot === undefined || snapshot.action !== name)
        throw new AssistantToolError('Approval details are missing. Ask again.')

    if (name === 'forget') {
        const forget = snapshot.forget ?? []
        try {
            const deleted = await memory.remove(
                userId,
                forget.map(entry => entry.id),
                'assistant',
                new Map(forget.map(entry => [entry.id, entry.revision]))
            )
            return { text: `Deleted ${deleted} saved preference${deleted === 1 ? '' : 's'}.` }
        } catch (error) {
            memoryMessage(error)
        }
    }

    try {
        const scope = decision.scope ?? snapshot.scope
        if (scope === 'project' && snapshot.project === null)
            throw new AssistantToolError('No project to save this preference for.')
        const sameScope = scope === snapshot.scope
        const projectId = scope === 'project' ? snapshot.project!.id : null
        const review = sameScope ? snapshot : snapshot.alternate
        if (review === undefined)
            throw new AssistantToolError('Approval details are missing. Ask again.')
        const statement = decision.statement ?? snapshot.statement!
        const checked = checkAssistantMemoryStatement(statement)
        if (!checked.ok)
            throw new AssistantToolError(
                checked.problem === 'credential'
                    ? 'A preference cannot hold a password, key or token.'
                    : checked.problem === 'too_long'
                      ? 'Keep a preference under 200 characters.'
                      : 'Write the preference.'
            )
        if (snapshot.optIn === 'person' && !(await memory.installation()).enabled)
            throw new AssistantMemoryError(
                'memory_off',
                'Assistant memory is off on this installation.'
            )
        if (snapshot.optIn === 'installation') await memory.enableInstallation(userId)
        if (snapshot.optIn !== undefined) await memory.setEnabled(userId, true)
        const remove = new Set(decision.remove)
        const replacements = [
            ...review.replaces,
            ...(review.scopeEntries ?? []).filter(entry => remove.has(entry.id)),
        ]
        const result = await memory.add(userId, {
            projectId,
            topic: snapshot.topic!,
            statement: checked.statement,
            channelIds:
                sameScope && snapshot.channels !== undefined
                    ? snapshot.channels.map(channel => channel.id)
                    : null,
            expiresAt: snapshot.expiresAt ?? null,
            replaces: replacements.map(entry => ({ id: entry.id, revision: entry.revision })),
            basisMessageId: snapshot.basisMessageId ?? null,
            basis: snapshot.basis ?? null,
            source: 'assistant',
            sourceRef: context.conversationId,
        })
        const projectName = result.entry.projectName ?? snapshot.project?.name
        return {
            text: `Saved to the person's memory as [${assistantMemoryShortId(result.entry.id)}]${result.replaced.length > 0 ? `, replacing ${result.replaced.length}` : ''}.`,
            block: {
                kind: 'memory-saved',
                entryId: result.entry.id,
                statement: result.entry.statement,
                scope,
                ...(scope === 'project' && projectName ? { projectName } : {}),
                replaced: result.replaced.length,
            },
            undo: {
                entryId: result.entry.id,
                restore: result.replacedRecords,
            },
        }
    } catch (error) {
        memoryMessage(error)
    }
}

/** Reads the Undo copy kept in a tool result's details. */
export function readAssistantMemoryUndo(value: unknown): AssistantMemoryUndo | null {
    if (typeof value !== 'object' || value === null) return null
    const raw = value as { entryId?: unknown; restore?: unknown }
    if (typeof raw.entryId !== 'string' || !Array.isArray(raw.restore)) return null
    return { entryId: raw.entryId, restore: raw.restore as AssistantMemoryRecord[] }
}
