import {
    projectServiceNames,
    serviceOfSource,
    type ProjectSourceKind,
    type ProjectSourceProblem,
    type ProjectSourceState,
} from '@postdot/core'

import { MobileApiError, sharedJson, type SharedConnection } from './api'
import { dayKeyInTimeZone } from './date-time'
import { formatDay, formatTimeOnly } from './dates'
import type { MobileLocale } from './i18n'
import { queryCache, queryKeys } from './query-cache'
import { refusalWord } from './refusals'
import { studioKey, type Say, type StudioMessageKey } from './studio-messages'

/** What the Assistant and the bots of a project may read (ADR-119), as Studio shows it. */

export interface ProjectSource {
    readonly id: string
    readonly kind: ProjectSourceKind
    readonly name: string
    readonly address: string | null
    readonly state: ProjectSourceState
    readonly problem: ProjectSourceProblem | null
    readonly ours: boolean
    readonly lastReadAt: number | null
    readonly nextRefreshAt: number | null
    readonly documentCount: number
    readonly createdAt: number
    /** The service that opens it; absent on a server that knows none. */
    readonly connectionId?: string | null
}
export interface ProjectSources {
    readonly sources: readonly ProjectSource[]
    readonly canManage: boolean
}
export interface SourceDocument {
    readonly id: string
    readonly path: string
    readonly address: string
    readonly title: string
}
export interface SourceDetail {
    readonly documents: readonly SourceDocument[]
    readonly text: string | null
}
export type NewSource =
    | { readonly kind: 'site' | 'page' | 'repository'; readonly address: string }
    | { readonly kind: 'note'; readonly text: string }
    | { readonly file: { readonly name: string; readonly base64: string } }

const at = (projectId: string, path = '') =>
    `/api/projects/${encodeURIComponent(projectId)}/sources${path}`

/** The sources of a project; null where this server knows none. */
export async function readSources(
    connection: SharedConnection,
    projectId: string,
    signal?: AbortSignal
): Promise<ProjectSources | null> {
    try {
        const answer = (await sharedJson(connection, at(projectId), {
            method: 'GET',
            ...(signal === undefined ? {} : { signal }),
        })) as Partial<ProjectSources> | null
        // A server that has sources but not their screens says nothing of what is ours.
        const known =
            Array.isArray(answer?.sources) && answer.sources.every(source => 'ours' in source)
        return known ? (answer as ProjectSources) : null
    } catch (caught) {
        if (caught instanceof MobileApiError && [403, 404].includes(caught.status)) return null
        throw caught
    }
}

export const readSource = (connection: SharedConnection, projectId: string, sourceId: string) =>
    sharedJson(connection, at(projectId, `/${encodeURIComponent(sourceId)}`), {
        method: 'GET',
    }) as Promise<SourceDetail>

/** One reading copy with its words, to read on the phone. */
export interface SourceDocumentBody {
    readonly id: string
    readonly title: string
    readonly body: string
}

export async function readSourceDocument(
    connection: SharedConnection,
    projectId: string,
    sourceId: string,
    documentId: string
): Promise<SourceDocumentBody> {
    const answer = (await sharedJson(
        connection,
        at(
            projectId,
            `/${encodeURIComponent(sourceId)}/documents/${encodeURIComponent(documentId)}`
        ),
        { method: 'GET' }
    )) as { readonly document: SourceDocumentBody }
    return answer.document
}

/** Everything that changes a source goes through here. */
export async function changeSource(
    connection: SharedConnection,
    projectId: string,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path = '',
    body?: unknown
): Promise<void> {
    try {
        await sharedJson(connection, at(projectId, path), {
            method,
            withOrigin: true,
            ...(body === undefined ? {} : { body }),
        })
    } finally {
        queryCache.invalidate(queryKeys.projectSources(projectId))
    }
}

const problems: Readonly<Record<ProjectSourceProblem, StudioMessageKey>> = {
    unreachable: studioKey('source_error_unreachable_message'),
    missing: studioKey('source_error_missing_message'),
    repository_missing: studioKey('source_error_repository_message'),
    refused: studioKey('source_error_refused_message'),
    unsupported: studioKey('source_error_unsupported_message'),
    empty: studioKey('source_error_unsupported_message'),
    no_text: studioKey('source_error_no_text_message'),
    too_large: studioKey('source_error_large_message'),
    blocked: studioKey('source_error_private_message'),
    file_missing: studioKey('source_error_file_message'),
    unreadable: studioKey('source_error_unknown_message'),
    unknown: studioKey('source_error_unknown_message'),
    partial: studioKey('source_partial_message'),
    partial_project: studioKey('source_partial_project_message'),
}
const refusals: Readonly<Record<string, StudioMessageKey>> = {
    source_exists: studioKey('source_error_exists_message'),
    source_limit_reached: studioKey('source_error_limit_message'),
    source_erased: studioKey('source_erased_message'),
    invalid_url: studioKey('source_error_address_message'),
    blocked_address: studioKey('source_error_private_message'),
    unreachable_address: studioKey('source_not_added_message'),
    unsupported: studioKey('source_error_unsupported_message'),
    empty: studioKey('source_error_unsupported_message'),
    no_text: studioKey('source_error_no_text_message'),
    too_large: studioKey('source_error_large_message'),
    unreadable: studioKey('source_error_unknown_message'),
}
export const sourceRefusal = (error: unknown): StudioMessageKey =>
    (error instanceof MobileApiError ? refusals[error.code] : undefined) ?? refusalWord(error)

/** A moment close to now, as one says it: "today, 07:12", then the date. */
export function nearMoment(
    locale: MobileLocale,
    moment: number,
    timeZone: string,
    say: Say,
    now = Date.now()
): string {
    const day = (value: number) => Date.parse(dayKeyInTimeZone(value, timeZone)) / 86_400_000
    const away = day(moment) - day(now)
    const near =
        away === 0
            ? say('queue_section_today')
            : away === 1
              ? say('queue_section_tomorrow')
              : away === -1
                ? say('queue_section_yesterday')
                : null
    // It goes on a sentence: "Last read: today".
    const word = near === null ? null : `${near.charAt(0).toLowerCase()}${near.slice(1)}`
    const said = word ?? formatDay(locale, moment, timeZone)
    const comma = ['ar', 'fa', 'ur'].includes(locale) ? '،' : ','
    return `${said}${comma} ${formatTimeOnly(locale, moment, timeZone)}`
}

/** How much of it was read; the parts of a file say nothing. */
export const sourceSize = (
    { kind, documentCount, address }: ProjectSource,
    say: Say
): string | null =>
    documentCount === 0 ||
    kind === 'note' ||
    kind === 'file' ||
    serviceOfSource({ kind, address }) === 'google-drive'
        ? null
        : kind === 'repository'
          ? say('source_file_count', { count: documentCount })
          : say('source_page_count', { count: documentCount })

/** Where it is, without the scheme. */
export function sourcePlace({ kind, address }: ProjectSource, say: Say): string {
    if (kind === 'file') return say('source_file_label')
    if (kind === 'note' || address === null) return say('source_note_label')
    // Its address is a number: the name of the service says more.
    if (kind === 'page' && serviceOfSource({ kind, address }) === 'google-drive')
        return projectServiceNames['google-drive']
    if (kind === 'page' && serviceOfSource({ kind, address }) === 'slack')
        return projectServiceNames['slack']
    const [, host = address, path = ''] = /^https:\/\/([^/?#]+)([^?#]*)/iu.exec(address) ?? []
    return kind === 'page' ? `${host}${path}`.replace(/\/$/u, '') : host
}

/** The state of a source in one or two sentences; what failed is said apart. */
export function sourceState(
    source: ProjectSource,
    say: Say,
    locale: MobileLocale,
    timeZone: string
): { readonly busy: boolean; readonly problem: string | null; readonly text: string } {
    const { state, problem, documentCount, lastReadAt, nextRefreshAt, kind } = source
    const when = (moment: number) => nearMoment(locale, moment, timeZone, say)
    const join = (...parts: (string | null)[]) => parts.filter(part => part !== null).join(' ')
    const size = sourceSize(source, say)
    const counted = size === null ? null : `${size}.`
    if (state === 'reading')
        return {
            busy: true,
            problem: null,
            text:
                documentCount > 0
                    ? say('source_reading_message')
                    : say('source_first_reading_message'),
        }
    if (state === 'failed')
        return {
            busy: false,
            problem:
                source.connectionId != null && problem === 'refused'
                    ? say('service_expired_label', {
                          service: projectServiceNames[serviceOfSource(source)],
                      })
                    : source.connectionId == null &&
                        problem === 'repository_missing' &&
                        source.address?.startsWith('https://github.com/') === true
                      ? say('github_private_message')
                      : say(problems[problem ?? 'unknown'] ?? problems.unknown),
            text: join(
                nextRefreshAt === null
                    ? null
                    : `${say('source_next_try_label', { when: when(nextRefreshAt) })}.`,
                documentCount > 0 ? say('source_old_copy_message') : null
            ),
        }
    if (state === 'partly_read')
        return {
            busy: false,
            problem: null,
            text: join(
                counted,
                problem === 'partial' && kind === 'repository'
                    ? say('source_partial_repository_message')
                    : say(problems[problem ?? 'partial'] ?? problems.partial)
            ),
        }
    return {
        busy: false,
        problem: null,
        text: join(
            counted,
            lastReadAt === null || kind === 'note'
                ? null
                : say('source_read_label', { when: when(lastReadAt) })
        ),
    }
}

/** Two documents of a repository are made by Postdot: they have a name in every language. */
export const documentName = (path: string, title: string, say: Say): string =>
    path === '_releases.md'
        ? say('source_releases_label')
        : path === '_issues.md'
          ? say('source_issues_label')
          : title

/** What people look for first in a repository comes first; its hidden files come last. */
export function inReadingOrder(documents: readonly SourceDocument[]): readonly SourceDocument[] {
    const rank = ({ path }: SourceDocument) =>
        /^readme\b/iu.test(path)
            ? 0
            : path === '_releases.md'
              ? 1
              : path === '_issues.md'
                ? 2
                : path.startsWith('.')
                  ? 4
                  : 3
    return [...documents].sort((a, b) => rank(a) - rank(b))
}

/** How long a removed source keeps its line, with the way to take it back. */
const undoMs = 12_000
let removed: readonly { readonly projectId: string; readonly source: ProjectSource }[] = []
const listeners = new Set<() => void>()
function setRemoved(next: typeof removed): void {
    removed = next
    for (const listener of listeners) listener()
}

/** The sources just removed, from their line or from their page. */
export const removedSources = {
    now: () => removed,
    subscribe(listener: () => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
    },
    add(projectId: string, source: ProjectSource) {
        this.drop(source.id)
        setRemoved([...removed, { projectId, source }])
        setTimeout(() => this.drop(source.id), undoMs)
    },
    drop(sourceId: string) {
        if (removed.some(({ source }) => source.id === sourceId))
            setRemoved(removed.filter(({ source }) => source.id !== sourceId))
    },
}
