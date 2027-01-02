import {
    linesPerPage,
    type DotLinesPage,
    type DotList,
    type DotMemory,
    type DotPermissions,
    type DotWaking,
} from '@postdot/core/bot-conversation'
import { botsPerPersonDefault } from '@postdot/core/bots'
import {
    queryOptions,
    useMutation,
    useQuery,
    useQueryClient,
    type QueryClient,
} from '@tanstack/react-query'
import { createContext, useContext } from 'react'

import { getBrowserTimeZone, getZonedDateTimeParts } from '@/lib/date-time'
import { createDateTimeFormatter } from '@/lib/format'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

export * from '@postdot/core/bot-conversation'

/** What a dot is called on screen. One message holds the word, alone and for several. */
export function botWords(): { readonly bot: string; readonly bots: string } {
    const [bot = '', bots = bot] = m.dot_word_label().split(/[,،]\s*/u)
    return { bot, bots }
}
export const newBotLabel = () => m.dot_new_label({ bot: botWords().bot })
export const yourBotsLabel = () => {
    const label = m.dot_list_label({ bots: botWords().bots })
    return label.charAt(0).toLocaleUpperCase() + label.slice(1)
}

/** Nobody has more: said plainly, wherever another one is asked for. */
export const botLimitMessage = (most = botsPerPersonDefault) =>
    m.dot_limit_message({ count: formatMessageNumber(most), bots: botWords().bots })

export class DotRequestError extends Error {
    constructor(
        readonly status: number,
        readonly code: string
    ) {
        super(`Dots answered ${status} ${code}`)
    }
}

export async function dotRequest<Answer>(
    path: string,
    init: { readonly method?: string; readonly body?: unknown; readonly signal?: AbortSignal } = {}
): Promise<Answer> {
    const response = await fetch(`/api/assistant/dots${path}`, {
        method: init.method ?? 'GET',
        credentials: 'same-origin',
        ...(init.signal === undefined ? {} : { signal: init.signal }),
        ...(init.body === undefined
            ? {}
            : init.body instanceof Blob
              ? { body: init.body, headers: { 'content-type': 'application/octet-stream' } }
              : {
                    body: JSON.stringify(init.body),
                    headers: { 'content-type': 'application/json' },
                }),
    })
    if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
            error?: { code?: string }
        } | null
        throw new DotRequestError(response.status, body?.error?.code ?? '')
    }
    return (await response.json()) as Answer
}

export const dotPath = (id: string, line?: number) =>
    `/dashboard/bots/${encodeURIComponent(id)}${line === undefined ? '' : `?line=${line}`}`

/** The dot a page is about: its conversation, or what it says of itself. */
export function dotIdOfPath(pathname: string): string | undefined {
    const [, id] = /^\/dashboard\/bots\/([^/]+)/u.exec(pathname) ?? []
    return id === undefined || id === 'new' ? undefined : decodeURIComponent(id)
}
/** The dot whose conversation has this address. */
export const conversationDotId = (pathname: string) =>
    /^\/dashboard\/bots\/[^/]+\/?$/u.test(pathname) ? dotIdOfPath(pathname) : undefined

export const isDotsPath = (pathname: string) => pathname.startsWith('/dashboard/bots')

const address = (id: string) => `/${encodeURIComponent(id)}`

export const dotsKey = ['dots'] as const
/** While the live connection is down, the list is read again from time to time. */
const withoutNewsMs = 60_000
export const dotsQuery = queryOptions({
    queryKey: dotsKey,
    queryFn: ({ signal }) => dotRequest<DotList>('', { signal }),
    refetchInterval: withoutNewsMs,
    refetchIntervalInBackground: false,
    staleTime: 10_000,
    retry: false,
})

/**
 * Where everything about the dots is kept. A project page has a cache of its own, which their live
 * events do not reach: the dots are the person's, so they stay in one place, whatever the page.
 */
export const DotsClient = createContext<QueryClient | null>(null)
export function useDotsClient(): QueryClient {
    const here = useQueryClient()
    return useContext(DotsClient) ?? here
}

/** The dots of the person; nothing is read while the Assistant is off. */
export function useDots(enabled: boolean) {
    return useQuery({ ...dotsQuery, enabled }, useDotsClient())
}

export const dotMemoryQuery = (id: string) =>
    queryOptions({
        queryKey: ['dot-memory', id] as const,
        queryFn: ({ signal }) => dotRequest<DotMemory>(`${address(id)}/memory`, { signal }),
    })
export const dotWakingQuery = (id: string) =>
    queryOptions({
        queryKey: ['dot-waking', id] as const,
        queryFn: ({ signal }) => dotRequest<DotWaking>(`${address(id)}/waking`, { signal }),
    })
export const dotPermissionsQuery = (id: string) =>
    queryOptions({
        queryKey: ['dot-permissions', id] as const,
        queryFn: ({ signal }) =>
            dotRequest<DotPermissions>(`${address(id)}/permissions`, { signal }),
    })

/** One change to a dot; what it touches is read again before the change counts as done. */
export function useDotChange(id: string) {
    const client = useDotsClient()
    return useMutation({
        mutationFn: ({
            path = '',
            method,
            body,
        }: {
            readonly path?: string
            readonly method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
            readonly body?: unknown
        }) => dotRequest<unknown>(address(id) + path, { method, body }),
        onSettled: () =>
            Promise.all(
                [dotsKey, ['dot-memory', id], ['dot-waking', id], ['dot-permissions', id]].map(
                    queryKey => client.invalidateQueries({ queryKey })
                )
            ),
    })
}

export const readLines = (id: string, before?: number, signal?: AbortSignal) =>
    dotRequest<DotLinesPage>(
        `${address(id)}/lines?limit=${linesPerPage}${before === undefined ? '' : `&before=${before}`}`,
        signal === undefined ? {} : { signal }
    )

/** The page after a line, towards the newest; one line past a page says whether more lies beyond. */
export const readLinesAfter = (id: string, after: number, signal?: AbortSignal) =>
    dotRequest<DotLinesPage>(
        `${address(id)}/lines?limit=${linesPerPage + 1}&after=${after}`,
        signal === undefined ? {} : { signal }
    )

/** The page that holds a line, asked directly instead of page by page from the newest. */
export const readLinesAround = (id: string, line: number, signal?: AbortSignal) =>
    readLines(id, line + linesPerPage / 2, signal)

/** The page around the first line said from a moment on. */
export const readLinesAt = (id: string, at: number) =>
    dotRequest<DotLinesPage>(`${address(id)}/lines?limit=${linesPerPage}&at=${at}`)

export interface FoundLines {
    readonly total: number
    /** The newest first. */
    readonly lines: readonly { readonly id: number; readonly saidAt: number }[]
}
export const foundLinesMax = 500
export const findLines = (id: string, words: string, signal?: AbortSignal) =>
    dotRequest<FoundLines>(
        `${address(id)}/lines/search?limit=${foundLinesMax}&q=${encodeURIComponent(words)}`,
        signal === undefined ? {} : { signal }
    )

export const dotLinesKey = (id: string) => ['dot-lines', id] as const

/** The day a line was said on, for whoever reads. */
export function dayOf(at: number): string {
    const { year, month, day } = getZonedDateTimeParts(at, getBrowserTimeZone())
    return [year, month, day].map(part => String(part).padStart(2, '0')).join('-')
}

/** "Today", "Yesterday", then the full date, in the language of Studio. */
export function dayLabel(at: number, locale: string, now = Date.now()): string {
    const days = Math.round((Date.parse(dayOf(at)) - Date.parse(dayOf(now))) / 86_400_000)
    if (days === 0 || days === -1) {
        const near = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(days, 'day')
        return near.charAt(0).toLocaleUpperCase(locale) + near.slice(1)
    }
    const sameYear = dayOf(at).slice(0, 4) === dayOf(now).slice(0, 4)
    const label = createDateTimeFormatter(locale, {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        ...(sameYear ? {} : { year: 'numeric' }),
        timeZone: getBrowserTimeZone(),
    }).format(at)
    return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1)
}

/** A day to come, as one says it: "Saturday" this week, "12 March" later. */
export const comingDay = (at: number, timeZone: string, locale: string, now = Date.now()) =>
    createDateTimeFormatter(locale, {
        ...(at >= now && at - now < 6 * 86_400_000
            ? { weekday: 'long' }
            : { day: 'numeric', month: 'long' }),
        timeZone,
    }).format(at)

export const shortDay = (at: number, locale: string) =>
    createDateTimeFormatter(locale, {
        day: 'numeric',
        month: 'long',
        timeZone: getBrowserTimeZone(),
    }).format(at)
