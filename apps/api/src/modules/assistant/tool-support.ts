import {
    projectSourceKinds,
    readAssistantBlock,
    type AssistantApprovalSnapshot,
    type AssistantApprovalTarget,
    type AssistantBlock,
    type ProjectSourceKind,
} from '@postdot/core'

/** What every tool of the assistant is made of: the API as the person, projects and records. */

export interface AssistantApi {
    readonly beforeDraftEdit?: (snapshot: AssistantApprovalSnapshot) => Promise<() => Promise<void>>
    readonly removedSourceName?: (projectId: string, id: string) => Promise<string | null>
    readonly readingLanguage?: () => Promise<string | null>
    /** Calls the API as the person; resolves with the status and the parsed JSON body. */
    call(
        method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
        path: string,
        body?: unknown,
        structureAcknowledgement?: string
    ): Promise<{ readonly status: number; readonly body: unknown }>
    readonly now: () => number
    /** Alert channels that can actually ring the person (e.g. `mobile`, `email`, `telegram`). */
    readonly alertChannels?: () => Promise<readonly string[]>
    /** True when the caller is a bot that can set promises/reminders with `remind`. */
    readonly hasReminders?: boolean
    /** True when this conversation has already explained what a manual channel means. */
    readonly manualExplainedBefore?: () => Promise<boolean>
}

export interface AssistantToolSpec<TResult = string> {
    readonly name: string
    readonly description: string
    readonly parameters: Record<string, unknown>
    /** Whether the person must always approve the action before it runs. */
    readonly approval: boolean
    /** Whether the action mutates Postdot state (requires approval outside trusted projects). */
    readonly write?: boolean
    /** Puts right what models often get wrong in the arguments, before they are checked. */
    prepare?(input: unknown): unknown
    /** Words of the person this rests on: it does not run unless they wrote them. */
    grounded?(input: Record<string, unknown>): unknown
    run(
        input: Record<string, unknown>,
        api: AssistantApi,
        approvalSnapshot?: AssistantApprovalSnapshot
    ): Promise<TResult>
}

/** A refusal the model can act on, shown to it as an error result. */
export class AssistantToolError extends Error {}

export type Json = Record<string, unknown>

export const isRecord = (value: unknown): value is Json =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

// Sixty tools carry this sentence with every message; which project to choose is said once, in
// the system prompt.
export const projectParameter = {
    type: 'string',
    description: 'The project name or id.',
}

/**
 * Drops optional arguments a model filled with nothing: an empty text where the tool needs one, or
 * null where null means nothing. Small models fill in every field, and the call would be refused.
 */
export function withoutEmptyOptions(args: unknown, parameters: Json): unknown {
    if (!isRecord(args) || !isRecord(parameters.properties)) return args
    const required = Array.isArray(parameters.required) ? parameters.required : []
    const properties = parameters.properties
    return Object.fromEntries(
        Object.entries(args).filter(([name, value]) => {
            const schema = properties[name]
            if (required.includes(name) || !isRecord(schema)) return true
            if (value === null) return schema.type === undefined || Array.isArray(schema.type)
            if (typeof value === 'string' && value.trim() === '') return schema.type !== 'string'
            return !(
                Array.isArray(value) &&
                value.length === 0 &&
                typeof schema.minItems === 'number'
            )
        })
    )
}

export function errorMessage(body: unknown, status: number): string {
    if (isRecord(body) && isRecord(body.error) && typeof body.error.message === 'string')
        return body.error.message
    return `Postdot answered ${status}`
}

/** A strict write was refused for structure markers; the value acknowledges that exact body. */
export class StructureRefusalError extends AssistantToolError {
    constructor(
        readonly acknowledgement: string,
        message: string
    ) {
        super(message)
    }
}

export async function ok(
    api: AssistantApi,
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    structureAcknowledgement?: string
): Promise<Json> {
    const response = await api.call(method, path, body, structureAcknowledgement)
    const error = isRecord(response.body) ? response.body.error : null
    if (
        response.status === 422 &&
        isRecord(error) &&
        error.code === 'structured_text_required' &&
        typeof error.structureAcknowledgement === 'string'
    )
        throw new StructureRefusalError(
            error.structureAcknowledgement,
            `structureAcknowledgement: ${error.structureAcknowledgement}. ${errorMessage(response.body, response.status)}`
        )
    if (response.status >= 400)
        throw new AssistantToolError(errorMessage(response.body, response.status))
    return isRecord(response.body) ? response.body : {}
}

export interface AssistantProject {
    readonly id: string
    readonly name: string
    readonly timeZone: string
}

export type Project = AssistantProject

export async function listProjects(api: AssistantApi): Promise<readonly Project[]> {
    const body = await ok(api, 'GET', '/api/projects')
    return (Array.isArray(body.projects) ? body.projects : []).filter(isRecord).map(project => ({
        id: String(project.id),
        name: String(project.name),
        timeZone: String(project.timeZone),
    }))
}

export async function resolveProject(
    api: AssistantApi,
    value: unknown,
    exactId = false
): Promise<Project> {
    const wanted = typeof value === 'string' ? value.trim() : ''
    const projects = await listProjects(api)
    const byId = projects.find(project => project.id === wanted)
    if (byId !== undefined) return byId
    if (exactId) throw new AssistantToolError('The referenced project is unavailable.')
    const byName = projects.filter(project => project.name.toLowerCase() === wanted.toLowerCase())
    if (byName.length === 1) return byName[0]!
    const names = projects.map(project => project.name).join(', ')
    throw new AssistantToolError(
        byName.length > 1
            ? `Several projects are named ${wanted}; use the id from list_projects.`
            : `No project ${wanted || '(empty)'}. Projects: ${names || 'none'}.`
    )
}

export const encode = encodeURIComponent

/**
 * Organizer records (tags, channel sets, signatures, workspace clients). Each write tool pins
 * the record it touches as an approval target row and verifies it still matches at execution
 * time, the same drift check the publication tools run (ADR-105).
 */
export interface OrganizerRecord {
    readonly id: string
    readonly name: string
    readonly revision: number | null
    readonly updatedAt: number | null
    readonly detail: string
}

export const ORGANIZER_CONFLICT_MESSAGE =
    'The record changed after approval. Review it and ask again.'

export function organizerRecords(
    value: unknown,
    detail: (record: Json) => string
): OrganizerRecord[] {
    return records(value).map(record => ({
        id: requiredText(record.id, 'a record id'),
        name: requiredText(record.name, 'a record name'),
        revision: typeof record.revision === 'number' ? record.revision : null,
        updatedAt: typeof record.updatedAt === 'number' ? record.updatedAt : null,
        detail: detail(record),
    }))
}

/** Finds one record by id or by exact name, and names the candidates when the name is ambiguous. */
export function findOrganizerRecord(
    items: readonly OrganizerRecord[],
    wanted: unknown,
    kind: string
): OrganizerRecord {
    const text = requiredText(wanted, `a ${kind}`)
    const byId = items.find(item => item.id === text)
    if (byId !== undefined) return byId
    const byName = items.filter(item => item.name.toLowerCase() === text.toLowerCase())
    if (byName.length === 1) return byName[0]!
    const names = items.map(item => item.name).join(', ')
    throw new AssistantToolError(
        byName.length > 1
            ? `Several ${kind}s are named ${text}; use the id from the list tool.`
            : `No ${kind} ${text}. ${kind}s: ${names || 'none'}.`
    )
}

/**
 * The approval card row for one organizer record. Only data reaches the card (names, texts),
 * never English copy: the card around it is translated. Creates pin the intended name as `new`.
 */
export function organizerTarget(record: OrganizerRecord): AssistantApprovalTarget {
    return {
        id: record.id,
        title: record.name,
        channelName: '',
        state: '',
        scheduledAt: null,
        ...(record.updatedAt === null ? {} : { updatedAt: record.updatedAt }),
    }
}

/** The row a create pins before the record exists: the intended name, id `new`. */
export function newOrganizerTarget(name: string): AssistantApprovalTarget {
    return { id: 'new', title: name, channelName: '', state: '', scheduledAt: null }
}

/** Re-reads the records and stops when one changed after the person approved the write. */
export function verifyPinnedOrganizerRecords(
    pinned: readonly AssistantApprovalTarget[],
    current: readonly OrganizerRecord[]
): void {
    const byId = new Map(current.map(record => [record.id, record]))
    for (const row of pinned) {
        if (row.id === 'new') continue
        const record = byId.get(row.id)
        if (
            record === undefined ||
            record.name !== row.title ||
            (row.updatedAt !== undefined && record.updatedAt !== row.updatedAt)
        ) {
            throw new AssistantToolError(ORGANIZER_CONFLICT_MESSAGE)
        }
    }
}

/** The record a parked write pinned, re-read live and verified against the approval. */
export function pinnedOrganizerRecord(
    snapshot: AssistantApprovalSnapshot,
    current: readonly OrganizerRecord[]
): OrganizerRecord {
    const id = snapshot.targets[0]?.id
    const record = current.find(item => item.id === id)
    if (record === undefined) throw new AssistantToolError(ORGANIZER_CONFLICT_MESSAGE)
    verifyPinnedOrganizerRecords(snapshot.targets, current)
    return record
}

/** Resolves the project of a parked write, or of a direct call, the way the action tools do. */
export async function resolveWriteProject(
    input: Json,
    api: AssistantApi,
    snapshot: AssistantApprovalSnapshot | undefined
): Promise<Project> {
    return snapshot
        ? await resolveProject(api, snapshot.project.id, true)
        : await resolveProject(api, input.project)
}

export function studioProjectPath(projectId: string) {
    return `/dashboard/projects/${encode(projectId)}`
}

export interface DisplayResult {
    readonly text: string
    readonly block: AssistantBlock
}

export interface SourceToolMetadata {
    readonly id: string
    readonly kind: ProjectSourceKind
    readonly name: string
    readonly address: string | null
    readonly state: string
}

export interface SourceToolResult {
    readonly text: string
    readonly source: SourceToolMetadata
}

export function isSourceToolResult(value: unknown): value is SourceToolResult {
    return (
        isRecord(value) &&
        typeof value.text === 'string' &&
        isRecord(value.source) &&
        typeof value.source.id === 'string' &&
        typeof value.source.name === 'string' &&
        typeof value.source.kind === 'string' &&
        projectSourceKinds.includes(value.source.kind as ProjectSourceKind) &&
        (value.source.address === null || typeof value.source.address === 'string') &&
        typeof value.source.state === 'string'
    )
}

export interface ConnectionLinkToolMetadata {
    readonly id: string
    readonly channelId: string
    readonly channelName: string
    readonly providerId: string
}

export interface ConnectionLinkToolResult {
    readonly text: string
    readonly connectionLink: ConnectionLinkToolMetadata
}

export function isConnectionLinkToolResult(value: unknown): value is ConnectionLinkToolResult {
    return (
        isRecord(value) &&
        typeof value.text === 'string' &&
        isRecord(value.connectionLink) &&
        typeof value.connectionLink.id === 'string' &&
        typeof value.connectionLink.channelId === 'string' &&
        typeof value.connectionLink.channelName === 'string' &&
        typeof value.connectionLink.providerId === 'string'
    )
}

export function display(text: string, value: AssistantBlock): DisplayResult {
    const block = readAssistantBlock(value)
    if (!block) throw new AssistantToolError('Postdot could not prepare this display.')
    return { text, block }
}

export function requiredText(value: unknown, field: string): string {
    if (typeof value !== 'string' || !value.trim())
        throw new AssistantToolError(`Provide ${field}.`)
    return value.trim()
}

export function records(value: unknown): Json[] {
    return Array.isArray(value) ? value.filter(isRecord) : []
}
