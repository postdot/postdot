import type { AssistantApprovalSnapshot, AssistantBlock } from '@postdot/core'
import type {
    PermissionChoice,
    PermissionFamily,
    PermissionLevel,
} from '@postdot/core/assistant-permissions'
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

/** The dots of the signed-in person, as their routes answer (ADR-118). */

export interface Dot {
    readonly id: string
    readonly name: string
    readonly face: string
    readonly state: 'active' | 'paused'
    readonly projects: 'all' | readonly string[]
    readonly manner: string | null
    /** What it takes care of; null when it carries the whole communication. */
    readonly purpose: string | null
    readonly learning: boolean
    /** Whether it learns now: an administrator may have switched memory off. */
    readonly learns: boolean
    readonly connectionId: string | null
    readonly model: string | null
    readonly reasoningLevel: string | null
    readonly timeZone: string
    readonly quiet: { readonly from: number; readonly to: number } | null
    readonly monthlyTokens: number | null
    readonly spentTokens: number
    readonly seenLineId: number
    readonly unread: {
        readonly count: number
        readonly lineId: number
        readonly at: number
        readonly text: string
    } | null
    readonly waitingCards: number
    readonly working: {
        readonly kind: 'first' | 'person' | 'wake' | 'event'
        readonly startedAt: number
    } | null
    /** The session of its browser, and the project it is using it for right now. */
    readonly browser: { readonly session: string; readonly projectId: string | null }
    readonly createdAt: number
}

export interface DotList {
    readonly dots: readonly Dot[]
    /** An administrator stopped what nobody started. */
    readonly stopped: boolean
    /** The most bots one person may have here. */
    readonly most: number
    /** Among the names that were asked about, those nobody here has. */
    readonly free?: readonly string[]
}

export type DotCauseKind =
    | 'wake'
    | 'reminder'
    | 'comment'
    | 'published'
    | 'failed'
    | 'results'
    | 'article'
    | 'card'

export interface DotLine {
    readonly id: number
    readonly kind: 'said' | 'card' | 'did' | 'notice'
    readonly author: 'person' | 'dot' | 'postdot'
    readonly text: string
    readonly cause: {
        readonly kind: DotCauseKind
        readonly what: string
        /** When a reminder was due. */
        readonly at?: number
    } | null
    /** Which notice of Postdot it is. */
    readonly notice?: string
    /** What the bot keeps in its memory from this message. */
    readonly kept?: readonly string[]
    /** What an action was about. */
    readonly about?: string | null
    /** Something drawn in the conversation; null when it can no longer be. */
    readonly block?: AssistantBlock | null
    readonly projectId: string | null
    readonly cardId: string | null
    readonly saidAt: number
}

export interface DotCard {
    readonly id: string
    readonly projectId: string
    readonly tool: string
    readonly snapshot: AssistantApprovalSnapshot
    readonly remember: PermissionFamily | null
    readonly state: 'waiting' | 'running' | 'done' | 'failed' | 'refused' | 'withdrawn'
    /** What came of it: for a bot, the one that was created. */
    readonly answer: string | null
    readonly texts: readonly {
        readonly id: string
        readonly text: string
        readonly thread: readonly string[]
        readonly media: readonly string[]
    }[]
    /** Names what the card shows: the answer is about exactly that. */
    readonly seen: string
    /** Its draft left with the refusal, and can be taken back. */
    readonly kept: boolean
}

export interface DotEntry {
    readonly id: string
    readonly projectId: string | null
    readonly projectName: string | null
    readonly open: boolean
    readonly statement: string
    readonly private: boolean
    readonly since: number
    readonly source: 'message' | 'event' | 'person'
    readonly messageId: number | null
    readonly messageAt: number | null
    readonly quote: string | null
    readonly onRefusal: boolean
    readonly disputedAt: number | null
    readonly closedAt: number | null
    readonly createdAt: number
}

export interface DotMemory {
    readonly learns: boolean
    readonly directions: readonly {
        readonly projectId: string
        readonly statement: string
        readonly author: 'person' | 'message' | 'dot'
        readonly messageId: number | null
        readonly updatedAt: number
    }[]
    readonly entries: readonly DotEntry[]
}

export interface DotWaking {
    readonly timeZone: string
    readonly wakeups: readonly {
        readonly id: string
        readonly rhythm: 'once' | 'daily' | 'weekly'
        readonly minute: number
        readonly weekday: number | null
        readonly why: string
        readonly nextAt: number
        /** They asked for it: a reminder. */
        readonly asked: boolean
    }[]
    readonly watches: readonly {
        readonly id: string
        readonly kind: 'comment' | 'published' | 'failed' | 'results' | 'article'
        readonly projectId: string | null
        readonly afterHours: number | null
        readonly why: string
    }[]
}

export interface DotPermissions {
    readonly projects: readonly {
        readonly projectId: string
        readonly name: string
        readonly level: PermissionLevel | null
        readonly families: readonly {
            readonly family: PermissionFamily
            readonly choice: PermissionChoice
        }[]
    }[]
}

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

export interface DotConversation {
    readonly lines: readonly DotLine[]
    readonly cards: ReadonlyMap<string, DotCard>
    /** The first line of the conversation is here. */
    readonly complete: boolean
}

interface LinesPage {
    readonly lines: readonly DotLine[]
    readonly cards: readonly DotCard[]
}
export const linesPerPage = 40

export const readLines = (id: string, before?: number, signal?: AbortSignal) =>
    dotRequest<LinesPage>(
        `${address(id)}/lines?limit=${linesPerPage}${before === undefined ? '' : `&before=${before}`}`,
        signal === undefined ? {} : { signal }
    )

const withCards = (known: ReadonlyMap<string, DotCard>, cards: readonly DotCard[]) =>
    new Map([...known, ...cards.map(card => [card.id, card] as const)])

/** The newest page takes the place of what was known of the same lines; older ones stay. */
export function mergeNewest(known: DotConversation | undefined, page: LinesPage): DotConversation {
    const first = page.lines[0]?.id
    const whole = page.lines.length < linesPerPage
    const older = known?.lines.filter(line => first !== undefined && line.id < first) ?? []
    // Too much was said since: what is between is not known, so older lines are read again.
    const touches =
        known !== undefined && first !== undefined && (known.lines.at(-1)?.id ?? 0) >= first
    if (whole || !touches)
        return { lines: page.lines, cards: withCards(new Map(), page.cards), complete: whole }
    return {
        lines: [...older, ...page.lines],
        cards: withCards(known.cards, page.cards),
        complete: known.complete,
    }
}

export function mergeOlder(known: DotConversation, page: LinesPage): DotConversation {
    const first = known.lines[0]?.id ?? Infinity
    return {
        lines: [...page.lines.filter(line => line.id < first), ...known.lines],
        cards: withCards(new Map(page.cards.map(card => [card.id, card])), [
            ...known.cards.values(),
        ]),
        complete: page.lines.length < linesPerPage,
    }
}

export const dotLinesKey = (id: string) => ['dot-lines', id] as const

/** Whether a message of the person got no word back: only what was kept of it says it was heard. */
export function wentSilent(lines: readonly DotLine[], index: number): boolean {
    if (lines[index]?.author !== 'person') return false
    const next = lines.slice(index + 1).find(line => line.kind !== 'did')
    // What the bot writes by itself later answers nothing; a message right after shares its answer.
    return (
        next === undefined ||
        (next.author === 'person' ? wentSilent(lines, lines.indexOf(next)) : next.cause !== null)
    )
}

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
