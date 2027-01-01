import {
    projectServiceNames,
    serviceOfSource,
    type ProjectServiceId,
    type ProjectSourceProblem,
} from '@postdot/core'

import { ApiError, type api } from '@/lib/api'
import { createDateTimeFormatter } from '@/lib/format'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

export type ProjectSourceRow = Awaited<
    ReturnType<(typeof api)['listProjectSources']>
>['sources'][number]

/** What went wrong, in one sentence. */
const problems: Readonly<Record<ProjectSourceProblem, () => string>> = {
    unreachable: m.source_error_unreachable_message,
    missing: m.source_error_missing_message,
    repository_missing: m.source_error_repository_message,
    refused: m.source_error_refused_message,
    unsupported: m.source_error_unsupported_message,
    empty: m.source_error_unsupported_message,
    no_text: m.source_error_no_text_message,
    too_large: m.source_error_large_message,
    blocked: m.source_error_private_message,
    file_missing: m.source_error_file_message,
    unreadable: m.source_error_unknown_message,
    unknown: m.source_error_unknown_message,
    partial: m.source_partial_message,
    partial_project: m.source_partial_project_message,
}

/** What a source waits for: a service to connect, or whose access ended. */
export function needsService({ kind, address, state, problem, connectionId }: ProjectSourceRow): {
    readonly service: ProjectServiceId
    readonly because: 'private' | 'expired'
} | null {
    if (state !== 'failed') return null
    if (connectionId !== null)
        return problem === 'refused'
            ? { service: serviceOfSource({ kind, address }), because: 'expired' }
            : null
    return problem === 'repository_missing' && address?.startsWith('https://github.com/') === true
        ? { service: 'github', because: 'private' }
        : null
}

const problemOf = (source: ProjectSourceRow): string => {
    const needs = needsService(source)
    return needs?.because === 'expired'
        ? m.service_expired_label({ service: projectServiceNames[needs.service] })
        : needs?.because === 'private'
          ? m.github_private_message()
          : source.connectionId !== null && source.problem === 'repository_missing'
            ? m.github_not_shared_message()
            : problems[source.problem ?? 'unknown']()
}

/** Why an address, a file or a note was not taken. */
const refusals: Readonly<Record<string, () => string>> = {
    source_exists: m.source_error_exists_message,
    source_limit_reached: m.source_error_limit_message,
    source_erased: m.source_erased_message,
    invalid_url: m.source_error_address_message,
    blocked_address: m.source_error_private_message,
    unreachable_address: m.source_not_added_message,
    unsupported: m.source_error_unsupported_message,
    empty: m.source_error_unsupported_message,
    no_text: m.source_error_no_text_message,
    too_large: m.source_error_large_message,
    unreadable: m.source_error_unknown_message,
}

export const sourceRefusal = (error: unknown): string =>
    (error instanceof ApiError ? refusals[error.code ?? ''] : undefined)?.() ??
    m.common_error_title()

/** A moment close to now, as one says it: "today, 07:12", then the date. */
export function nearMoment(at: number, timeZone: string, locale: string, now = Date.now()): string {
    const dayOf = (value: number) =>
        Date.parse(
            new Intl.DateTimeFormat('en-CA', {
                year: 'numeric',
                month: '2-digit',
                day: '2-digit',
                timeZone,
            }).format(value)
        ) / 86_400_000
    const away = dayOf(at) - dayOf(now)
    const day =
        Math.abs(away) <= 1
            ? new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(away, 'day')
            : createDateTimeFormatter(locale, {
                  day: 'numeric',
                  month: 'long',
                  ...(Math.abs(away) > 300 ? { year: 'numeric' } : {}),
                  timeZone,
              }).format(at)
    const time = createDateTimeFormatter(locale, { timeStyle: 'short', timeZone }).format(at)
    // Arabic, Persian and Urdu have a comma of their own.
    return `${day}${/^(?:ar|fa|ur)/u.test(locale) ? '،' : ','} ${time}`
}

/** How much of it was read: pages of a site, files of a repository. The parts of a file say nothing. */
export const sourceSize = ({ kind, documentCount, address }: ProjectSourceRow): string | null =>
    documentCount === 0 ||
    kind === 'note' ||
    kind === 'file' ||
    serviceOfSource({ kind, address }) === 'google-drive'
        ? null
        : kind === 'repository'
          ? m.source_file_count({ count: documentCount })
          : m.source_page_count({ count: documentCount })

/** Where it is: the host alone when the name says the rest. */
export function sourcePlaceLabel({ kind, address }: ProjectSourceRow): string {
    if (kind === 'file') return m.source_file_label()
    if (kind === 'note' || address === null) return m.source_note_label()
    const url = new URL(address)
    // Its address is a number: the name of the service says more.
    if (kind === 'page' && serviceOfSource({ kind, address }) === 'google-drive')
        return projectServiceNames['google-drive']
    if (kind === 'page' && serviceOfSource({ kind, address }) === 'slack')
        return projectServiceNames['slack']
    return kind === 'page' ? `${url.host}${url.pathname}`.replace(/\/$/u, '') : url.host
}

export interface SourceState {
    readonly busy: boolean
    /** What failed; the rest is said quietly. */
    readonly problem: string | null
    readonly text: string
}

/** The state of a source in one or two sentences, the earlier copy included. */
export function sourceState(
    source: ProjectSourceRow,
    timeZone: string,
    locale: string
): SourceState {
    const { state, problem, documentCount, lastReadAt, nextRefreshAt } = source
    const when = (at: number) => nearMoment(at, timeZone, locale)
    const size = sourceSize(source)
    const say = (...parts: (string | null)[]) =>
        withFixedSpaces(parts.filter(part => part !== null).join(' '))
    const sentence = size === null ? null : `${size}.`
    if (state === 'reading')
        return {
            busy: true,
            problem: null,
            text: documentCount > 0 ? m.source_reading_message() : m.source_first_reading_message(),
        }
    if (state === 'failed')
        return {
            busy: false,
            problem: problemOf(source),
            text: say(
                nextRefreshAt === null
                    ? null
                    : `${m.source_next_try_label({ when: when(nextRefreshAt) })}.`,
                documentCount > 0 ? m.source_old_copy_message() : null
            ),
        }
    if (state === 'partly_read')
        return {
            busy: false,
            problem: null,
            text: say(
                sentence,
                problem === 'partial' && source.kind === 'repository'
                    ? m.source_partial_repository_message()
                    : problems[problem ?? 'partial']()
            ),
        }
    return {
        busy: false,
        problem: null,
        text: say(
            sentence,
            lastReadAt === null || source.kind === 'note'
                ? null
                : m.source_read_label({ when: when(lastReadAt) })
        ),
    }
}

/** Two documents of a repository are made by Postdot: they have a name in every language. */
export const documentTitle = ({
    path,
    title,
}: {
    readonly path: string
    readonly title: string
}) =>
    path === '_releases.md'
        ? m.source_releases_label()
        : path === '_issues.md'
          ? m.source_issues_label()
          : title

/** What people look for first in a repository comes first; its hidden files come last. */
export function inReadingOrder<Document extends { readonly path: string }>(
    documents: readonly Document[]
): readonly Document[] {
    const rank = ({ path }: Document) =>
        /^readme\b/iu.test(path)
            ? 0
            : path === '_releases.md'
              ? 1
              : path === '_issues.md'
                ? 2
                : path.startsWith('.')
                  ? 4
                  : 3
    return documents.toSorted((a, b) => rank(a) - rank(b))
}
