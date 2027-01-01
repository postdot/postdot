import {
    parseAssistantReferences,
    projectSourceKinds,
    projectSourceLimits,
    readSourceAddress,
    sourceRemovalGraceMs,
    unsupportedSocialSource,
    type AssistantApprovalSnapshot,
    type ProjectSourceKind,
} from '@postdot/core'

import {
    AssistantToolError,
    encode,
    isRecord,
    newOrganizerTarget,
    ok,
    organizerTarget,
    projectParameter,
    records,
    requiredText,
    resolveProject,
    resolveWriteProject,
    studioProjectPath,
    type AssistantApi,
    type AssistantToolSpec,
    type Json,
    type Project,
    type SourceToolMetadata,
    type SourceToolResult,
} from '../assistant/tool-support'

/**
 * Shared Assistant and bot tools for managing project knowledge sources:
 * list, add (site, page, public repository, media library file, note), rename/update,
 * read again (refresh), remove (with 10-minute restore window), restore, and mark as ours.
 *
 * Every operation calls the project source HTTP routes so limits, rights, egress checks and
 * duplicate checks stay in one place. Setting "It is ours" never runs through the assistant key:
 * it always produces a confirmation card that executes through the signed-in person's session.
 */

export const listSourcesToolName = 'list_sources'
export const addSourceToolName = 'add_source'
export const renameSourceToolName = 'rename_source'
export const refreshSourceToolName = 'refresh_source'
export const removeSourceToolName = 'remove_source'
export const restoreSourceToolName = 'restore_source'
export const setSourceOursToolName = 'set_source_ours'

export const sourceManageToolNames: ReadonlySet<string> = new Set([
    listSourcesToolName,
    addSourceToolName,
    renameSourceToolName,
    refreshSourceToolName,
    removeSourceToolName,
    restoreSourceToolName,
    setSourceOursToolName,
])

export interface SourceSummary {
    readonly id: string
    readonly kind: ProjectSourceKind
    readonly name: string
    readonly address: string | null
    readonly mediaAssetId: string | null
    readonly state: string
    readonly ours: boolean
    readonly problem: string | null
    readonly failureReason: string | null
    readonly documentCount: number
    readonly updatedAt: number | null
}

function asKind(value: unknown): ProjectSourceKind | undefined {
    return typeof value === 'string' && projectSourceKinds.includes(value as ProjectSourceKind)
        ? (value as ProjectSourceKind)
        : undefined
}

export async function listProjectSources(
    api: AssistantApi,
    project: Project
): Promise<{ readonly sources: readonly SourceSummary[]; readonly canManage: boolean }> {
    const body = await ok(api, 'GET', `/api/projects/${encode(project.id)}/sources`)
    const sources: SourceSummary[] = records(body.sources).map(row => ({
        id: requiredText(row.id, 'a source id'),
        kind: asKind(row.kind) ?? 'site',
        name: typeof row.name === 'string' ? row.name : '',
        address: typeof row.address === 'string' ? row.address : null,
        mediaAssetId: typeof row.mediaAssetId === 'string' ? row.mediaAssetId : null,
        state: typeof row.state === 'string' ? row.state : 'reading',
        ours: row.ours === true,
        problem: typeof row.problem === 'string' ? row.problem : null,
        failureReason: typeof row.failureReason === 'string' ? row.failureReason : null,
        documentCount: typeof row.documentCount === 'number' ? row.documentCount : 0,
        updatedAt: typeof row.updatedAt === 'number' ? row.updatedAt : null,
    }))
    return { sources, canManage: body.canManage === true }
}

function canonicalAddress(address: string): {
    readonly kind: 'site' | 'page' | 'repository'
    readonly address: string
    readonly defaultName: string
} {
    const parsed = readSourceAddress(address)
    if (parsed === null)
        throw new AssistantToolError(
            'That is not a valid public web address or GitHub/GitLab repository.'
        )
    if (parsed.kind === 'repository')
        return { kind: 'repository', address: parsed.address, defaultName: parsed.name }
    const social = unsupportedSocialSource(parsed.host)
    if (social !== null)
        throw new AssistantToolError(
            `Postdot sources cannot read social profiles yet (${social}). Only public websites, pages, public GitHub or GitLab repositories, library files and notes can be added.`
        )
    if (parsed.page !== null) {
        const url = new URL(parsed.page)
        const name = `${url.hostname}${url.pathname}`.slice(0, 120)
        return { kind: 'page', address: parsed.page, defaultName: name }
    }
    return { kind: 'site', address: parsed.site, defaultName: parsed.host }
}

function sameSourceAddress(
    existing: SourceSummary,
    wantedAddress: string,
    wantedKind?: ProjectSourceKind
): boolean {
    if (existing.address === null) return false
    const a = readSourceAddress(existing.address)
    const b = readSourceAddress(wantedAddress)
    if (a === null || b === null) return existing.address === wantedAddress
    if (a.kind === 'repository' && b.kind === 'repository')
        return a.address.toLowerCase() === b.address.toLowerCase()
    if (a.kind !== 'web' || b.kind !== 'web') return false
    const existingUrl = (a.page ?? a.site).toLowerCase()
    const targetUrl = (b.page ?? b.site).toLowerCase()
    if (existingUrl !== targetUrl) return false
    return wantedKind === undefined || existing.kind === wantedKind
}

export function findProjectSource(
    sources: readonly SourceSummary[],
    wanted: unknown
): SourceSummary {
    const text = requiredText(wanted, 'a source')
    const byId = sources.find(source => source.id === text)
    if (byId !== undefined) return byId
    const lower = text.toLowerCase()
    const byName = sources.filter(source => source.name.toLowerCase() === lower)
    if (byName.length === 1) return byName[0]!
    const byAddress = sources.filter(source => sameSourceAddress(source, text))
    if (byAddress.length === 1) return byAddress[0]!
    const byPart = sources.filter(
        source =>
            source.name.toLowerCase().includes(lower) ||
            (source.address !== null && source.address.toLowerCase().includes(lower))
    )
    if (byPart.length === 1) return byPart[0]!
    const available = sources
        .map(
            source => `${source.name}${source.address ? ` (${source.address})` : ''} [${source.id}]`
        )
        .join(', ')
    throw new AssistantToolError(
        byName.length > 1 || byPart.length > 1
            ? `Several sources match "${text}". Use the source id from list_sources: ${available}.`
            : `No source "${text}". Sources: ${available || 'none'}.`
    )
}

function sourceTarget(source: SourceSummary) {
    return organizerTarget({
        id: source.id,
        name: source.name || source.address || source.id,
        revision: null,
        updatedAt: source.updatedAt,
        detail: source.kind,
    })
}

function resolveMediaAssetId(value: unknown): string {
    const raw = requiredText(value, 'a media library file id')
    const parsed = parseAssistantReferences(raw)[0]?.id ?? raw
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(parsed))
        throw new AssistantToolError('Use a media library file id from this project.')
    return parsed
}

function shortNoteName(text: string): string {
    const line = text
        .split('\n')
        .map(item => item.replace(/^[#>*\-\s]+/u, '').trim())
        .find(item => item !== '')
    if (line === undefined) return 'Note'
    return line.length <= 60 ? line : `${line.slice(0, 60).replace(/\s+\S*$/u, '')}…`
}

function cleanReason(value: unknown): string | undefined {
    if (typeof value !== 'string') return undefined
    const trimmed = value.trim().replace(/\s+/g, ' ').slice(0, 300)
    return trimmed === '' ? undefined : trimmed
}

function sourceMetaFromRow(source: Json, fallbackId = ''): SourceToolMetadata {
    const id = typeof source.id === 'string' && source.id !== '' ? source.id : fallbackId
    const kind = asKind(source.kind) ?? 'site'
    const address = typeof source.address === 'string' ? source.address : null
    const name =
        typeof source.name === 'string' && source.name !== '' ? source.name : (address ?? id)
    const state = typeof source.state === 'string' ? source.state : 'reading'
    return { id, kind, name, address, state }
}

/** Captures the approval snapshot for any source-mutating tool, checking rights and duplicates. */
export async function captureSourceApprovalSnapshot(
    name: string,
    input: Json,
    api: AssistantApi,
    project: Project,
    cross: { readonly crossProject?: true }
): Promise<AssistantApprovalSnapshot> {
    const { sources, canManage } = await listProjectSources(api, project)
    if (!canManage) throw new AssistantToolError('Only project editors can manage sources.')

    if (name === addSourceToolName) {
        const ours = input.ours === true
        const reason = cleanReason(input.reason)
        const requestedKind = asKind(input.kind)
        const rawName = typeof input.name === 'string' ? input.name.trim().slice(0, 160) : ''

        let kind: ProjectSourceKind
        let normalizedAddress: string | undefined
        let mediaAssetId: string | undefined
        let noteText: string | undefined
        let displayName: string

        if (
            requestedKind === 'file' ||
            (requestedKind === undefined && typeof input.mediaAssetId === 'string')
        ) {
            kind = 'file'
            mediaAssetId = resolveMediaAssetId(input.mediaAssetId)
            const existing = sources.find(
                source => source.kind === 'file' && source.mediaAssetId === mediaAssetId
            )
            if (existing !== undefined)
                return duplicateOrOursSnapshot(project, cross, existing, ours)
            displayName = rawName || mediaAssetId
        } else if (
            requestedKind === 'note' ||
            (requestedKind === undefined &&
                typeof input.text === 'string' &&
                input.address === undefined)
        ) {
            kind = 'note'
            noteText = requiredText(input.text, 'note text')
            if (noteText.length > projectSourceLimits.maxNoteChars)
                throw new AssistantToolError(
                    `Note text cannot exceed ${projectSourceLimits.maxNoteChars} characters.`
                )
            displayName = rawName || shortNoteName(noteText)
            const sameName = sources.find(
                source =>
                    source.kind === 'note' &&
                    source.name.toLowerCase() === displayName.toLowerCase()
            )
            if (sameName !== undefined) {
                const detail = await ok(
                    api,
                    'GET',
                    `/api/projects/${encode(project.id)}/sources/${encode(sameName.id)}`
                )
                if (typeof detail.text === 'string' && detail.text.trim() === noteText.trim())
                    return duplicateOrOursSnapshot(project, cross, sameName, ours)
            }
        } else {
            const rawAddress = requiredText(input.address, 'a web address')
            const resolved = canonicalAddress(rawAddress)
            kind = requestedKind ?? resolved.kind
            if (kind === 'repository' && resolved.kind !== 'repository')
                throw new AssistantToolError(
                    'Only public GitHub or GitLab repository addresses can be added as a repository source.'
                )
            normalizedAddress = resolved.address
            displayName = rawName || resolved.defaultName
            const existing = sources.find(source =>
                sameSourceAddress(source, normalizedAddress!, kind)
            )
            if (existing !== undefined)
                return duplicateOrOursSnapshot(project, cross, existing, ours)
        }

        if (sources.length >= projectSourceLimits.maxSourcesPerProject)
            throw new AssistantToolError(
                `A project can have at most ${projectSourceLimits.maxSourcesPerProject} sources.`
            )

        return {
            project,
            ...cross,
            targets: [newOrganizerTarget(displayName)],
            ...(normalizedAddress === undefined ? {} : { url: normalizedAddress }),
            ...(reason === undefined ? {} : { summaryLines: [reason] }),
            sourceProposal: {
                kind,
                address: normalizedAddress ?? null,
                ...(reason === undefined ? {} : { reason }),
                ...(ours ? { wantOurs: true } : {}),
            },
        }
    }

    if (name === renameSourceToolName) {
        const source = findProjectSource(sources, input.source)
        const nextName =
            typeof input.name === 'string' && input.name.trim() !== ''
                ? input.name.trim().slice(0, 160)
                : undefined
        const nextText =
            typeof input.text === 'string' && input.text.trim() !== '' ? input.text : undefined
        if (nextName === undefined && nextText === undefined)
            throw new AssistantToolError('Provide a new name or note text.')
        if (nextText !== undefined && source.kind !== 'note')
            throw new AssistantToolError('Only note sources accept direct text updates.')
        return {
            project,
            ...cross,
            targets: [sourceTarget(source)],
            ...(source.address === null ? {} : { url: source.address }),
            ...(nextName === undefined ? {} : { summaryLines: [nextName] }),
        }
    }

    if (name === refreshSourceToolName) {
        const source = findProjectSource(sources, input.source)
        if (source.kind === 'note')
            throw new AssistantToolError(
                'A note does not need to be read again; update its text with rename_source.'
            )
        return {
            project,
            ...cross,
            targets: [sourceTarget(source)],
            ...(source.address === null ? {} : { url: source.address }),
        }
    }

    if (name === removeSourceToolName) {
        const source = findProjectSource(sources, input.source)
        return {
            project,
            ...cross,
            targets: [sourceTarget(source)],
            ...(source.address === null ? {} : { url: source.address }),
        }
    }

    if (name === restoreSourceToolName) {
        const sourceId = requiredText(input.sourceId, 'a source id')
        if (!/^[A-Za-z0-9_-]{1,100}$/.test(sourceId))
            throw new AssistantToolError('Use a source id returned by remove_source.')
        return {
            project,
            ...cross,
            targets: [
                {
                    id: sourceId,
                    title: (await api.removedSourceName?.(project.id, sourceId)) ?? '',
                    channelName: '',
                    state: '',
                    scheduledAt: null,
                },
            ],
        }
    }

    if (name === setSourceOursToolName) {
        const source = findProjectSource(sources, input.source)
        const ours = input.ours !== false
        if (source.ours === ours)
            throw new AssistantToolError(
                ours
                    ? `${source.name} is already marked as yours.`
                    : `${source.name} is already not marked as yours.`
            )
        return {
            project,
            ...cross,
            targets: [sourceTarget(source)],
            ...(source.address === null ? {} : { url: source.address }),
            sourceOurs: {
                ours,
                sourceId: source.id,
                kind: source.kind,
                name: source.name || source.address || source.id,
                address: source.address,
            },
        }
    }

    throw new AssistantToolError(`Unsupported source action ${name}.`)
}

function duplicateOrOursSnapshot(
    project: Project,
    cross: { readonly crossProject?: true },
    existing: SourceSummary,
    ours: boolean
): AssistantApprovalSnapshot {
    if (!ours)
        throw new AssistantToolError(
            `This source is already in ${project.name}: ${existing.name} (id ${existing.id}, ${existing.kind}, ${existing.state}${existing.ours ? ', ours' : ''}). Nothing was added.`
        )
    if (existing.ours)
        throw new AssistantToolError(
            `${existing.name} (id ${existing.id}) is already a source in ${project.name} and is already marked as yours.`
        )
    return {
        project,
        ...cross,
        targets: [sourceTarget(existing)],
        ...(existing.address === null ? {} : { url: existing.address }),
        sourceOurs: {
            ours: true,
            sourceId: existing.id,
            kind: existing.kind,
            name: existing.name || existing.address || existing.id,
            address: existing.address,
        },
    }
}

/** Formats a source creation response consistently for both direct runs and session cards. */
export function formatAddedSourceResult(
    project: Project,
    source: Json,
    oursApplied = false
): string {
    const id = String(source.id ?? '')
    const name = String(source.name ?? id)
    const kind = String(source.kind ?? 'site')
    const state = String(source.state ?? 'reading')
    const address = typeof source.address === 'string' ? `, ${source.address}` : ''
    const reading = state === 'reading' ? ' First reading has started.' : ''
    const oursNote = oursApplied ? ' Marked as yours.' : ''
    return `Added source ${name} (id ${id}, ${kind}, ${state}${address}).${oursNote}${reading} | ${studioProjectPath(project.id)}/sources?source=${encode(id)}\nBefore you answer: is it about the same activity as ${project.name}, for the same readers? If you do not know what it is, look at it. If it is another activity, say so plainly in your message, with anything else here that does not belong, and propose create_project.`
}

/** Builds the POST body for `/api/projects/:projectId/sources` from tool inputs or a pinned card. */
export function buildAddSourceBody(input: Json): Record<string, unknown> {
    const kind = asKind(input.kind)
    const name =
        typeof input.name === 'string' && input.name.trim() !== '' ? input.name.trim() : undefined
    const address =
        typeof input.address === 'string' && input.address.trim() !== ''
            ? input.address.trim()
            : undefined
    const mediaAssetId =
        typeof input.mediaAssetId === 'string' && input.mediaAssetId.trim() !== ''
            ? resolveMediaAssetId(input.mediaAssetId)
            : undefined
    const text = typeof input.text === 'string' && input.text.trim() !== '' ? input.text : undefined
    return {
        ...(kind === undefined ? {} : { kind }),
        ...(name === undefined ? {} : { name }),
        ...(address === undefined ? {} : { address }),
        ...(mediaAssetId === undefined ? {} : { mediaAssetId }),
        ...(text === undefined ? {} : { text }),
    }
}

export const sourceManageTools: readonly AssistantToolSpec<string | SourceToolResult>[] = [
    {
        name: listSourcesToolName,
        description:
            'List the knowledge sources of a project (websites, pages, public GitHub/GitLab repositories, media library files and notes) with their reading state, document count, and whether each is marked as ours.',
        parameters: {
            type: 'object',
            properties: { project: projectParameter },
            required: ['project'],
            additionalProperties: false,
        },
        approval: false,
        async run(input, api) {
            const project = await resolveProject(api, input.project)
            const { sources, canManage } = await listProjectSources(api, project)
            if (sources.length === 0)
                return `${project.name} has no knowledge sources yet.${canManage ? '' : ' Only project editors can add sources.'}`
            const lines = sources.map(source => {
                const details = [
                    `id ${source.id}`,
                    source.kind,
                    source.state,
                    `${source.documentCount} ${source.documentCount === 1 ? 'doc' : 'docs'}`,
                    ...(source.ours ? ['ours'] : []),
                    ...(source.address === null ? [] : [source.address]),
                    ...(source.problem === null ? [] : [`problem: ${source.problem}`]),
                ].join(', ')
                return `- ${source.name || source.address || source.id} (${details}) | ${studioProjectPath(project.id)}/sources?source=${encode(source.id)}`
            })
            if (!canManage)
                lines.push('Only project editors can add, rename, refresh or remove sources.')
            return lines.join('\n')
        },
    },
    {
        name: addSourceToolName,
        description:
            'Add a lasting knowledge source to a project (public site, page, public GitHub or GitLab repository, library file or note) when the person wants it kept or calls it theirs. Never add an article, competitor, or link meant only for one post or a quick look. For a private GitHub repository, ask the person to connect it in project services. This tool cannot add it or a social media profile. When the person also says the source is theirs ("this site is ours"), set ours: true: Postdot adds the source right away and shows a confirmation card asking only whether it is theirs. When you propose an address the person did not give, explain why in reason: Postdot asks them on a card first.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                address: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 2_000,
                    description:
                        'Public HTTPS address of a website, page, or public GitHub/GitLab repository.',
                },
                kind: {
                    type: 'string',
                    enum: [...projectSourceKinds],
                    description:
                        'Optional for web addresses (Postdot detects site, page or repository). Use file with mediaAssetId, or note with text.',
                },
                name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 160,
                    description: 'Optional display name.',
                },
                mediaAssetId: {
                    type: 'string',
                    description:
                        'Media library file id (or @-reference) for a text, Markdown, CSV or PDF file in this project.',
                },
                text: {
                    type: 'string',
                    minLength: 1,
                    maxLength: projectSourceLimits.maxNoteChars,
                    description: 'Text content for a note source.',
                },
                ours: {
                    type: 'boolean',
                    description:
                        'Set to true ONLY when the person explicitly says this source belongs to them or their team ("this site is ours", "our docs", "our GitHub"). Postdot adds the source and then shows a confirmation card asking whether it is theirs.',
                },
                reason: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 300,
                    description:
                        'One short sentence explaining why this source is useful, when proposing an address the person did not give.',
                },
            },
            required: ['project'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const payload = buildAddSourceBody(input)
            const body = await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/sources`,
                payload
            )
            const source = isRecord(body.source) ? body.source : {}
            return {
                text: formatAddedSourceResult(project, source),
                source: sourceMetaFromRow(source),
            }
        },
    },
    {
        name: renameSourceToolName,
        description:
            'Rename a project source, or update the text of a note source. Does not change a web address.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                source: {
                    type: 'string',
                    description: 'Source id, name or address from list_sources.',
                },
                name: {
                    type: 'string',
                    minLength: 1,
                    maxLength: 160,
                    description: 'New display name.',
                },
                text: {
                    type: 'string',
                    minLength: 1,
                    maxLength: projectSourceLimits.maxNoteChars,
                    description: 'Updated note text (only for note sources).',
                },
            },
            required: ['project', 'source'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const { sources } = await listProjectSources(api, project)
            const source = snapshot
                ? findProjectSource(sources, snapshot.targets[0]?.id ?? input.source)
                : findProjectSource(sources, input.source)
            const payload: Record<string, unknown> = {}
            if (typeof input.name === 'string' && input.name.trim() !== '')
                payload.name = input.name.trim().slice(0, 160)
            if (typeof input.text === 'string' && input.text.trim() !== '')
                payload.text = input.text
            const body = await ok(
                api,
                'PATCH',
                `/api/projects/${encode(project.id)}/sources/${encode(source.id)}`,
                payload
            )
            const updated = isRecord(body.source) ? body.source : {}
            const meta = sourceMetaFromRow(updated, source.id)
            const oursCleared = source.ours && updated.ours === false
            return {
                text: `Updated source ${meta.name} (id ${meta.id}).${oursCleared ? ' "It is ours" was switched off because the note text changed.' : ''} | ${studioProjectPath(project.id)}/sources?source=${encode(meta.id)}`,
                source: meta,
            }
        },
    },
    {
        name: refreshSourceToolName,
        description:
            'Queue an immediate re-reading of a website, page, public repository or file source.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                source: {
                    type: 'string',
                    description: 'Source id, name or address from list_sources.',
                },
            },
            required: ['project', 'source'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const { sources } = await listProjectSources(api, project)
            const source = snapshot
                ? findProjectSource(sources, snapshot.targets[0]?.id ?? input.source)
                : findProjectSource(sources, input.source)
            await ok(
                api,
                'POST',
                `/api/projects/${encode(project.id)}/sources/${encode(source.id)}/refresh`,
                {}
            )
            return `Queued a fresh reading of ${source.name} (id ${source.id}). | ${studioProjectPath(project.id)}/sources?source=${encode(source.id)}`
        },
    },
    {
        name: removeSourceToolName,
        description:
            'Remove a knowledge source from a project. It stops being readable at once and can be restored with restore_source for 10 minutes before its copies are erased.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                source: {
                    type: 'string',
                    description: 'Source id, name or address from list_sources.',
                },
            },
            required: ['project', 'source'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const { sources } = await listProjectSources(api, project)
            const source = snapshot
                ? findProjectSource(sources, snapshot.targets[0]?.id ?? input.source)
                : findProjectSource(sources, input.source)
            await ok(
                api,
                'DELETE',
                `/api/projects/${encode(project.id)}/sources/${encode(source.id)}`
            )
            const minutes = Math.round(sourceRemovalGraceMs / 60_000)
            const addressHint = source.address === null ? '' : ` (address: ${source.address})`
            return `Removed source ${source.name}${addressHint} (id ${source.id}). It can be restored for ${minutes} minutes with restore_source. | ${studioProjectPath(project.id)}/sources`
        },
    },
    {
        name: restoreSourceToolName,
        description:
            'Undo a source removal within its 10-minute grace window, putting the source and its reading copies back.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                sourceId: {
                    type: 'string',
                    description: 'The source id returned by remove_source.',
                },
            },
            required: ['project', 'sourceId'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run(input, api, snapshot) {
            const project = await resolveWriteProject(input, api, snapshot)
            const sourceId = requiredText(snapshot?.targets[0]?.id ?? input.sourceId, 'a source id')
            const response = await api.call(
                'POST',
                `/api/projects/${encode(project.id)}/sources/${encode(sourceId)}/restore`,
                {}
            )
            if (response.status === 404) {
                const minutes = Math.round(sourceRemovalGraceMs / 60_000)
                throw new AssistantToolError(
                    `This source can no longer be restored because the ${minutes}-minute undo window has passed and its copies were erased. Tell the person plainly and offer to add the address again.`
                )
            }
            if (response.status >= 400) {
                const error =
                    isRecord(response.body) && isRecord(response.body.error)
                        ? response.body.error
                        : null
                throw new AssistantToolError(
                    typeof error?.message === 'string'
                        ? error.message
                        : `Postdot answered ${response.status}`
                )
            }
            const body = isRecord(response.body) ? response.body : {}
            const source = isRecord(body.source) ? body.source : {}
            const meta = sourceMetaFromRow(source, sourceId)
            return {
                text: `Restored source ${meta.name} (id ${meta.id}, ${meta.state}). | ${studioProjectPath(project.id)}/sources?source=${encode(meta.id)}`,
                source: meta,
            }
        },
    },
    {
        name: setSourceOursToolName,
        description:
            'Propose marking an existing project source as written by the team ("It is ours"), or turning that off. Only a signed-in person can confirm this on the card; repository issues are never covered, and changing the address switches it off.',
        parameters: {
            type: 'object',
            properties: {
                project: projectParameter,
                source: {
                    type: 'string',
                    description: 'Source id, name or address from list_sources.',
                },
                ours: {
                    type: 'boolean',
                    description: 'True to mark the source as ours (default), false to turn it off.',
                },
            },
            required: ['project', 'source'],
            additionalProperties: false,
        },
        approval: true,
        write: true,
        async run() {
            throw new AssistantToolError(
                'Only a person can say that a source is theirs, on the confirmation card.'
            )
        },
    },
]
