import { placesOf, type AssistantApprovalSnapshot, type BlockPlace } from '@postdot/core'
import type { PermissionLevel } from '@postdot/core/assistant-permissions'
import {
    linesPerPage,
    mergeNewest,
    sameCause,
    shownLines,
    wentSilent,
    type Dot,
    type DotCard,
    type DotCardAnswer,
    type DotConversation,
    type DotLine,
    type DotLinesPage,
    type DotList,
    type DotMemory,
    type DotPermissions,
    type DotWaking,
} from '@postdot/core/bot-conversation'
import { botsPerPersonDefault } from '@postdot/core/bots'

import {
    authHeaders,
    MobileApiError,
    sharedJson,
    type MediaThumbnailSource,
    type SharedConnection,
} from './api'
import { botWords } from './bot-words'
import { deviceTimeZone, dayKeyInTimeZone } from './date-time'
import {
    formatDateTime,
    formatDay,
    formatLocaleNumber,
    formatTimeOnly,
    localeTag,
    numberingSystemForLocale,
} from './dates'
import type { MobileLocale } from './i18n'
import { queryCache, queryKeys } from './query-cache'
import type { Say } from './studio-messages'

export { botWords }

/**
 * The bots of the signed-in person, as in Studio (ADR-118). They belong to an account: the server
 * gives them to a session and never to an API key.
 */

const BASE = '/api/assistant/dots'
const of = (id: string) => `${BASE}/${encodeURIComponent(id)}`

/** The bots of the person; null where this server knows none, or keeps the Assistant off. */
export async function listBots(
    connection: SharedConnection,
    signal?: AbortSignal
): Promise<DotList | null> {
    try {
        return (await sharedJson(connection, BASE, {
            method: 'GET',
            ...(signal === undefined ? {} : { signal }),
        })) as DotList
    } catch (caught) {
        if (caught instanceof MobileApiError && caught.status === 404) return null
        throw caught
    }
}

/** Among the names of the language, those nobody here has. */
export async function freeBotNames(
    connection: SharedConnection,
    names: readonly string[]
): Promise<readonly string[]> {
    const path = `${BASE}?names=${encodeURIComponent(names.join(','))}`
    const { free } = (await sharedJson(connection, path, { method: 'GET' })) as DotList
    return free ?? []
}

export const createBot = (
    connection: SharedConnection,
    bot: {
        readonly name: string
        readonly face: string
        readonly projects: 'all' | readonly string[]
        readonly level: PermissionLevel
        readonly language: string
        readonly purpose: string | null
    }
) => sharedJson(connection, BASE, { method: 'POST', body: bot }) as Promise<Dot>

/** Everything the page of a bot and its conversation change goes through here. */
export async function changeBot(
    connection: SharedConnection,
    id: string,
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    path = '',
    body?: unknown
): Promise<unknown> {
    try {
        return await sharedJson(connection, `${of(id)}${path}`, {
            method,
            ...(body === undefined ? {} : { body }),
        })
    } finally {
        queryCache.invalidate(queryKeys.bot(id))
        queryCache.invalidate(queryKeys.bots())
    }
}

export const readBotLines = (connection: SharedConnection, id: string, before?: number) =>
    sharedJson(
        connection,
        `${of(id)}/lines?limit=${linesPerPage}${before === undefined ? '' : `&before=${before}`}`,
        { method: 'GET' }
    ) as Promise<DotLinesPage>
/** One line more than a page: a full answer still says whether anything lies beyond it. */
export const readBotLinesAfter = (connection: SharedConnection, id: string, after: number) =>
    sharedJson(connection, `${of(id)}/lines?limit=${linesPerPage + 1}&after=${after}`, {
        method: 'GET',
    }) as Promise<DotLinesPage>
/** The page that holds a line, or what was said from a moment on. */
export const readBotLinesAround = (
    connection: SharedConnection,
    id: string,
    to: number | { readonly at: number }
) =>
    typeof to === 'number'
        ? readBotLines(connection, id, to + linesPerPage / 2)
        : (sharedJson(connection, `${of(id)}/lines?limit=${linesPerPage}&at=${to.at}`, {
              method: 'GET',
          }) as Promise<DotLinesPage>)

export interface FoundBotLines {
    readonly total: number
    /** The newest first. */
    readonly lines: readonly { readonly id: number }[]
}
export const foundLinesMax = 500
export const findBotLines = (
    connection: SharedConnection,
    id: string,
    words: string,
    signal: AbortSignal
) =>
    sharedJson(
        connection,
        `${of(id)}/lines/search?limit=${foundLinesMax}&q=${encodeURIComponent(words)}`,
        { method: 'GET', signal }
    ) as Promise<FoundBotLines>
export const readBotMemory = (connection: SharedConnection, id: string) =>
    sharedJson(connection, `${of(id)}/memory`, { method: 'GET' }) as Promise<DotMemory>
export const exportBotMemory = (connection: SharedConnection, id: string) =>
    sharedJson(connection, `${of(id)}/memory/export`, { method: 'GET' })
export const readBotWaking = (connection: SharedConnection, id: string) =>
    sharedJson(connection, `${of(id)}/waking`, { method: 'GET' }) as Promise<DotWaking>
export const readBotPermissions = (connection: SharedConnection, id: string) =>
    sharedJson(connection, `${of(id)}/permissions`, { method: 'GET' }) as Promise<DotPermissions>

export const writeToBot = (
    connection: SharedConnection,
    id: string,
    message: { readonly text: string; readonly language: string }
) =>
    sharedJson(connection, `${of(id)}/messages`, { method: 'POST', body: message }) as Promise<{
        readonly lineId: number
    }>

export const answerBotCard = (
    connection: SharedConnection,
    id: string,
    cardId: string,
    answer: DotCardAnswer
) => changeBot(connection, id, 'POST', `/cards/${encodeURIComponent(cardId)}`, answer)

/**
 * Forgets a fact, and with `messages` erases what was said of it too. The older pages this phone
 * keeps would still hold those: they are read again from the newest.
 */
export async function forgetBotFact(
    connection: SharedConnection,
    id: string,
    factId: string,
    messages: boolean
) {
    const path = `/memory/${encodeURIComponent(factId)}`
    await changeBot(connection, id, 'DELETE', messages ? `${path}?messages=true` : path)
    if (messages)
        queryCache.set(
            queryKeys.botLines(id),
            mergeNewest(undefined, await readBotLines(connection, id))
        )
}

/** What a bot says is on the screen. */
export async function markBotRead(connection: SharedConnection, id: string, lineId: number) {
    await sharedJson(connection, `${of(id)}/read`, { method: 'POST', body: { lineId } })
    queryCache.invalidate(queryKeys.bots())
}

const pictureFace = 'picture:'
export const hasOwnPicture = ({ face }: Pick<Dot, 'face'>) => face.startsWith(pictureFace)

/** The picture its person gave it, or null for one of the drawn faces. */
export function botPictureSource(
    connection: SharedConnection | null,
    bot: Pick<Dot, 'id' | 'face'>
): MediaThumbnailSource | null {
    if (connection === null || !hasOwnPicture(bot)) return null
    const version = encodeURIComponent(bot.face.slice(pictureFace.length))
    return {
        uri: `${connection.serverUrl}${of(bot.id)}/picture?v=${version}`,
        headers: { ...authHeaders(connection.credentials) },
    }
}

/** Gives a bot a picture of the phone, as the bytes the server asks for. */
export async function setBotPicture(connection: SharedConnection, id: string, base64: string) {
    return changeBot(connection, id, 'PUT', '/picture', { base64 })
}

/** Something waits for the person there. */
export const botCalls = ({ unread, waitingCards }: Pick<Dot, 'unread' | 'waitingCards'>) =>
    unread !== null || waitingCards > 0

/** What a bot has to say, in a word beside its name. */
export function botState(bot: Dot, say: Say): string | null {
    if (bot.waitingCards > 0) return say('dot_state_card_label')
    if (bot.unread !== null) return say('dot_state_unread_label')
    if (bot.working !== null) return say('dot_state_working_label')
    return bot.state === 'paused' ? say('dot_state_paused_label') : null
}

export const newBotLabel = (say: Say) => say('dot_new_label', { bot: botWords(say).bot })
export function yourBotsLabel(say: Say): string {
    const label = say('dot_list_label', { bots: botWords(say).bots })
    return label.charAt(0).toLocaleUpperCase() + label.slice(1)
}
export const botLimitMessage = (say: Say, most = botsPerPersonDefault) =>
    say('dot_limit_message', { count: most, bots: botWords(say).bots })

const dayOf = (at: number) => dayKeyInTimeZone(at, deviceTimeZone())

/** "Today", "Yesterday", then the full date, in the language of the app. */
export function dayLabel(locale: MobileLocale, at: number, say: Say, now = Date.now()): string {
    const days = Math.round((Date.parse(dayOf(at)) - Date.parse(dayOf(now))) / 86_400_000)
    if (days === 0) return say('notifications_today')
    if (days === -1) return say('notifications_yesterday')
    const label =
        dayOf(at).slice(0, 4) === dayOf(now).slice(0, 4)
            ? formatDay(locale, at)
            : new Intl.DateTimeFormat(localeTag(locale), {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  year: 'numeric',
                  timeZone: deviceTimeZone(),
                  numberingSystem: numberingSystemForLocale(locale),
              }).format(at)
    return label.charAt(0).toLocaleUpperCase(localeTag(locale)) + label.slice(1)
}

export const shortDay = (locale: MobileLocale, at: number) =>
    new Intl.DateTimeFormat(localeTag(locale), {
        day: 'numeric',
        month: 'long',
        timeZone: deviceTimeZone(),
        numberingSystem: numberingSystemForLocale(locale),
    }).format(at)

/** A day to come, as one says it: "Saturday" this week, "12 March" later. */
const comingDay = (locale: MobileLocale, at: number, timeZone: string, now = Date.now()) =>
    new Intl.DateTimeFormat(localeTag(locale), {
        ...(at >= now && at - now < 6 * 86_400_000
            ? { weekday: 'long' }
            : { day: 'numeric', month: 'long' }),
        timeZone,
        numberingSystem: numberingSystemForLocale(locale),
    }).format(at)

export const percent = (locale: MobileLocale, value: number) =>
    new Intl.NumberFormat(localeTag(locale), {
        style: 'percent',
        maximumFractionDigits: 0,
        numberingSystem: numberingSystemForLocale(locale),
    }).format(value)

/** Why a bot speaks when nobody had written to it. */
export function causeText(
    { kind, what, at }: NonNullable<DotLine['cause']>,
    saidAt: number,
    locale: MobileLocale,
    say: Say
): string | null {
    switch (kind) {
        case 'reminder':
            return at === undefined
                ? say('dot_reminder_label')
                : say('dot_cause_reminder_label', {
                      // The day is above it, unless Postdot was stopped and it comes later.
                      time:
                          dayOf(at) === dayOf(saidAt)
                              ? formatTimeOnly(locale, at)
                              : formatDateTime(locale, at),
                  })
        case 'wake':
            return what === '' ? null : what
        case 'comment':
            return say('dot_cause_comment_label', { what })
        case 'published':
            return say('dot_cause_published_label', { what })
        case 'failed':
            return say('dot_cause_failed_label', { what })
        case 'results':
            return say('dot_cause_results_label', { what })
        case 'article':
            return say('dot_cause_article_label', { what })
        case 'source':
            return say('dot_cause_source_label', { what })
        case 'card_failed':
            return say('dot_cause_card_label')
        default:
            // A newer server may know more reasons: the message matters, not its reason.
            return null
    }
}
/** A line as the page shows it, with what stands above and under it. */
/** What a line shows, and whether the person wrote it. */
export const blockOfLine = (line: DotLine) => ({
    block: line.block ?? null,
    theirs: line.author === 'person' && line.kind === 'said',
})

export interface BotRow {
    readonly key: string
    readonly line: DotLine
    /** The day, on its first line. */
    readonly day: string | null
    /** Said once above lines that come from the same thing. */
    readonly cause: string | null
    /** A message of the person that got no word back. */
    readonly silent: boolean
    /** Named when the bot takes care of several projects. */
    readonly projectName: string | null
    readonly card: DotCard | null
    /** Where what it shows stands in the conversation. */
    readonly place: BlockPlace
}

export function botRows(
    { lines, cards }: DotConversation,
    projects: readonly { readonly id: string; readonly name: string }[],
    locale: MobileLocale,
    say: Say
): readonly BotRow[] {
    const shown = shownLines(lines)
    const names = new Map(projects.map(({ id, name }) => [id, name]))
    const places = placesOf(shown, blockOfLine, lines)
    return shown.map((line, index) => {
        const before = shown[index - 1]
        const first = before === undefined || dayOf(before.saidAt) !== dayOf(line.saidAt)
        const { block, cause } = line
        const project = (block && 'projectId' in block ? block.projectId : null) ?? line.projectId
        return {
            key: String(line.id),
            line,
            day: first ? dayLabel(locale, line.saidAt, say) : null,
            cause:
                cause !== null && (first || !sameCause(cause, before.cause))
                    ? causeText(cause, line.saidAt, locale, say)
                    : null,
            silent: wentSilent(shown, index),
            projectName:
                projects.length > 1 && project !== null ? (names.get(project) ?? null) : null,
            card: line.cardId === null ? null : (cards.get(line.cardId) ?? null),
            place: places.of(index),
        }
    })
}

/** What a card is called above what it touches, when its button does not say it all. */
export function cardTitle(
    card: { readonly tool: string; readonly snapshot: AssistantApprovalSnapshot },
    locale: MobileLocale,
    say: Say,
    actionName: (tool: string) => string
): string | null {
    if (card.tool in cardButtons) return null
    if (card.tool === 'create_project' && card.snapshot.targets[0]?.id !== 'new')
        return say('dot_card_join_project_label')
    if (card.tool !== 'edit_draft') return actionName(card.tool)
    // What changes for the person, not which record is edited.
    const at = card.snapshot.targets.find(target => target.scheduledAt != null)?.scheduledAt
    return at == null
        ? say('dot_card_new_text_label')
        : say('dot_card_new_text_day_label', {
              day: comingDay(locale, at, card.snapshot.project.timeZone),
          })
}

/** Actions whose button says it all. */
export const cardButtons: Readonly<Record<string, (say: Say) => string>> = {
    schedule_publications: say => say('dot_card_schedule_button'),
    publish_manual_publication: say => say('dot_card_publish_button'),
    reply_to_comment: say => say('dot_card_reply_button'),
}

/** The clock time of a minute of the day, in the digits of the language. */
export function minuteLabel(locale: MobileLocale, minute: number): string {
    return new Intl.DateTimeFormat(localeTag(locale), {
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'UTC',
        numberingSystem: numberingSystemForLocale(locale),
    }).format(minute * 60_000)
}

/** When it wakes by itself, in words. */
export function wakeupLabel(
    { rhythm, minute, weekday, nextAt }: DotWaking['wakeups'][number],
    locale: MobileLocale,
    say: Say
): string {
    if (rhythm === 'once') return formatDateTime(locale, nextAt)
    const time = minuteLabel(locale, minute)
    if (rhythm === 'daily') return say('dot_wakeup_daily_label', { time })
    return say('dot_wakeup_weekly_label', {
        time,
        weekday: new Intl.DateTimeFormat(localeTag(locale), {
            weekday: 'long',
            timeZone: 'UTC',
            // 4 January 2026 is a Sunday.
        }).format(Date.UTC(2026, 0, 4 + (weekday ?? 0))),
    })
}

export function watchLabel(
    { kind, afterHours }: DotWaking['watches'][number],
    locale: MobileLocale,
    say: Say
): string {
    switch (kind) {
        case 'comment':
            return say('dot_watch_comment_label')
        case 'published':
            return say('dot_watch_published_label')
        case 'failed':
            return say('dot_watch_failed_label')
        case 'results':
            return say('dot_watch_results_label', {
                hours: formatLocaleNumber(locale, afterHours ?? 0),
            })
        case 'article':
            return say('dot_watch_article_label')
    }
}
