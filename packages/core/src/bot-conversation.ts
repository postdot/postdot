import type { AssistantApprovalSnapshot } from './assistant-approval'
import type { AssistantBlock } from './assistant-block'
import type { PermissionChoice, PermissionFamily, PermissionLevel } from './assistant-permissions'
import type { BotChoice, BotInitiative } from './bots'
import type { SourcePage } from './source-pages'

/** The conversation with a bot, as Studio and the phone read it (ADR-118). */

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
    /** How much it proposes by itself; absent on older servers. */
    readonly initiative?: BotInitiative
    readonly learning: boolean
    /** Whether it learns now: an administrator may have switched memory off. */
    readonly learns: boolean
    readonly connectionId: string | null
    readonly model: string | null
    /** The model it uses now; differs from `model` when that one is gone. Null when none resolves. */
    readonly modelUsed?: string | null
    readonly reasoningLevel: string | null
    readonly timeZone: string
    readonly quiet: { readonly from: number; readonly to: number } | null
    readonly monthlyTokens: number | null
    readonly spentTokens: number
    readonly seenLineId: number
    readonly unread: {
        readonly count: number
        /** The first line they did not read. */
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

export const dotCauseKinds = [
    'wake',
    'reminder',
    'comment',
    'published',
    'failed',
    'results',
    'article',
    'source',
    /** What they accepted could not be done. */
    'card_failed',
] as const
export type DotCauseKind = (typeof dotCauseKinds)[number]
export const isDotCauseKind = (kind: unknown): kind is DotCauseKind =>
    (dotCauseKinds as readonly unknown[]).includes(kind)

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
    /** The pages of its sources this answer stands on. */
    readonly pages?: readonly SourcePage[]
    readonly projectId: string | null
    readonly cardId: string | null
    readonly saidAt: number
}

/** Something somebody else wrote, as the bot read it: who, where and the passage. */
export interface OutsideSight {
    readonly kind: 'comment' | 'page'
    /** Who wrote the comment, or the title of the page. */
    readonly name: string
    /** The post it is under, or the site. */
    readonly where: string
    readonly passage: string | null
    readonly url: string | null
    readonly publicationId: string | null
}

/** A bot that may act alone asks because of what it read. */
export interface DotCardReason {
    /** The source; null when it read something else, such as a page or a comment. */
    readonly sourceId: string | null
    readonly name: string
    /** It read the issues of a repository: they are never covered. */
    readonly issues: boolean
    /** Somebody said since that everything in it is theirs. */
    readonly ours: boolean
    /** The person may say it here. */
    readonly canSay: boolean
    /** What it read elsewhere, when that is known; absent on older servers. */
    readonly seen?: readonly OutsideSight[]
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
    /** The sources that made it ask; absent on older servers. */
    readonly because?: readonly DotCardReason[]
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

export interface DotConversation {
    readonly lines: readonly DotLine[]
    readonly cards: ReadonlyMap<string, DotCard>
    /** The first line of the conversation is here. */
    readonly complete: boolean
    /**
     * Lines after the last one here are not read yet: the person jumped to an old
     * page, or the newest end was let go while they read the past. Absent means
     * the newest line is here, as older servers and readers always assumed.
     */
    readonly hasNewer?: boolean
}

export interface DotLinesPage {
    readonly lines: readonly DotLine[]
    readonly cards: readonly DotCard[]
}
export const linesPerPage = 40

const withCards = (known: ReadonlyMap<string, DotCard>, cards: readonly DotCard[]) =>
    new Map([...known, ...cards.map(card => [card.id, card] as const)])

/** The newest page takes the place of what was known of the same lines; older ones stay. */
export function mergeNewest(
    known: DotConversation | undefined,
    page: DotLinesPage
): DotConversation {
    const first = page.lines[0]?.id
    const whole = page.lines.length < linesPerPage
    // Reading a page away from the end: what arrives newest must not take that page away.
    // It joins only when it reaches the end of what is here; until then it is asked again
    // on the way back, line by line.
    if (known?.hasNewer === true) {
        const last = known.lines.at(-1)?.id
        if (first === undefined || last === undefined || first > last + 1)
            return { ...known, hasNewer: true }
        return {
            lines: [...known.lines.filter(line => line.id < first), ...page.lines],
            cards: withCards(known.cards, page.cards),
            complete: known.complete,
            hasNewer: false,
        }
    }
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

export function mergeOlder(known: DotConversation, page: DotLinesPage): DotConversation {
    const first = known.lines[0]?.id ?? Infinity
    return {
        lines: [...page.lines.filter(line => line.id < first), ...known.lines],
        cards: withCards(new Map(page.cards.map(card => [card.id, card])), [
            ...known.cards.values(),
        ]),
        complete: page.lines.length < linesPerPage,
        hasNewer: known.hasNewer ?? false,
    }
}

/**
 * One more page towards the newest. Asked with one line past a page, so a full
 * answer still says whether anything lies beyond it.
 */
export function mergeNewer(known: DotConversation, page: DotLinesPage): DotConversation {
    const last = known.lines.at(-1)?.id ?? -Infinity
    return {
        lines: [...known.lines, ...page.lines.filter(line => line.id > last)],
        cards: withCards(new Map(page.cards.map(card => [card.id, card])), [
            ...known.cards.values(),
        ]),
        complete: known.complete,
        hasNewer: page.lines.length > linesPerPage,
    }
}

/** A page read directly where a line stands, as a link to it asks. What lies after it is read on the way back. */
export function mergeAround(page: DotLinesPage): DotConversation {
    return {
        lines: page.lines,
        cards: withCards(new Map(), page.cards),
        complete: page.lines.length < linesPerPage,
        hasNewer: true,
    }
}

/**
 * Lets go of one end of what was read, keeping at most `most` lines from the other.
 * The end that goes is read again when the person comes back to it; its cards go
 * with it, so neither lines nor cards grow without bound while reading far.
 */
export function trimConversation(
    known: DotConversation,
    most: number,
    keep: 'oldest' | 'newest'
): DotConversation {
    if (known.lines.length <= most) return known
    const lines = keep === 'oldest' ? known.lines.slice(0, most) : known.lines.slice(-most)
    const kept = new Set(lines.flatMap(line => (line.cardId === null ? [] : [line.cardId])))
    return {
        lines,
        cards: new Map([...known.cards].filter(([id]) => kept.has(id))),
        complete: keep === 'oldest' ? known.complete : false,
        hasNewer: keep === 'newest' ? (known.hasNewer ?? false) : true,
    }
}

/** Steps that lead to a card say nothing the card does not show. */
export function shownLines(lines: readonly DotLine[]): readonly DotLine[] {
    return lines.filter((line, index) => {
        if (line.kind !== 'did' || line.block) return true
        // What it wanted to show is gone, or could not be read.
        if (line.block === null || line.text.startsWith('show_')) return false
        const next = lines.slice(index + 1).find(item => item.kind !== 'did' || item.block)
        return next?.kind !== 'card'
    })
}

/** Whether two lines came from the same thing: it is said once above both. */
export const sameCause = (left: DotLine['cause'], right: DotLine['cause']) =>
    left?.kind === right?.kind && left?.what === right?.what && left?.at === right?.at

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

/** What the person decides on a card. */
export interface DotCardAnswer {
    readonly allow: boolean
    readonly reason?: string
    readonly remember?: boolean
    readonly seen?: string
    /** The bot as it is on the card, with what they changed. */
    readonly bot?: BotChoice
}

export type DotCardTarget = DotCard['snapshot']['targets'][number]
export type DotCardText = DotCard['texts'][number]

export const refusedDraftStayed = (card: DotCard) =>
    card.state === 'refused' &&
    !card.kept &&
    card.texts.length > 0 &&
    ['schedule_publications', 'submit_for_approval', 'publish_manual_publication'].includes(
        card.tool
    ) &&
    card.snapshot.targets.every(target => target.state === 'draft')

/** One text for the channels that receive the same one. */
export function versionsOf(card: DotCard) {
    const versions = new Map<
        string,
        { readonly shown: DotCardText; readonly targets: DotCardTarget[] }
    >()
    for (const target of card.snapshot.targets) {
        const shown = card.texts.find(item => item.id === target.id)
        if (shown === undefined) continue
        const key = JSON.stringify([shown.text, shown.thread, shown.media])
        const known = versions.get(key)
        if (known === undefined) versions.set(key, { shown, targets: [target] })
        else known.targets.push(target)
    }
    return [...versions.entries()]
}

/** What a bot may do by itself in a month; its words stand for the numbers. */
export const dotAmounts = [
    { key: 'little', tokens: 600_000 },
    { key: 'normal', tokens: 2_000_000 },
    { key: 'much', tokens: 6_000_000 },
    { key: 'free', tokens: null },
] as const
export type DotAmount = (typeof dotAmounts)[number]['key']

/** The words nearest to a number. */
export function dotAmountOf(tokens: number | null): DotAmount {
    if (tokens === null) return 'free'
    const away = (item: (typeof dotAmounts)[number]) =>
        item.tokens === null ? Infinity : Math.abs(item.tokens - tokens)
    return dotAmounts.reduce((best, item) => (away(item) < away(best) ? item : best)).key
}

/** The names of a language, written in one message. */
export const botNames = (list: string): readonly string[] =>
    list.split(/[,،、]/u).map(name => name.trim())

/** A name no bot has yet, nor anybody who appears in the projects. */
export function proposedBotName(
    list: string,
    taken: readonly string[],
    free: readonly string[] | undefined
): string {
    const names = free === undefined || free.length === 0 ? botNames(list) : free
    return names.find(name => !taken.includes(name)) ?? names[0]!
}
