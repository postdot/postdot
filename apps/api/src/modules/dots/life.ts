import { createHash, randomUUID } from 'node:crypto'

import {
    serviceOfSource,
    ChannelProfileCompiler,
    extractTargetMediaReferences,
    formatAssistantLocalTime,
    looksLikeAssistantMemoryCredential,
    readPrimaryTargetText,
    readThreadContinuations,
    splitAssistantMessageParts,
    readAssistantBlock,
    type DeliveryMode,
    type SourceContent,
    type TargetContent,
    type AssistantApprovalSnapshot,
    type AssistantBlock,
    type BotChoice,
    type ProjectGuideline,
    pagesOfAnswer,
    type SourcePage,
    holdsAddress,
    wroteWords,
    projectServiceNames,
    type ProjectServiceId,
} from '@postdot/core'
import {
    choicesOfLevel,
    defaultPermissions,
    permissionFamilies,
    isPermissionLevel,
    type PermissionFamily,
    type PermissionLevel,
} from '@postdot/core/assistant-permissions'
import {
    isDotCauseKind,
    type DotCardReason,
    type DotLine,
    type OutsideSight,
} from '@postdot/core/bot-conversation'
import { botInitiatives, type BotInitiative } from '@postdot/core/bots'
import {
    createAssistantPermissionStore,
    createDotLifeStore,
    createDotStore,
    createManualStore,
    createAccessStore,
    createProjectSourceStore,
    placeOfSource,
    sourcePlace,
    createMediaGenerationStore,
    dotBrowserSession,
    type AssistantUsageStore,
    type DatabaseHandle,
    type DotCardRecord,
    type DotHappeningRecord,
    type DotLineRecord,
    type DotRecord,
    type DotTurnRecord,
    type DotWakeupRecord,
    type DotWatchKind,
    type PostVersionsRecord,
} from '@postdot/db'

import { makesPublications } from '../assistant/action-decision'
import { familyOf } from '../assistant/action-decision'
import type {
    Companion,
    CompanionHost,
    CompanionTool,
    CompanionTurnResult,
} from '../assistant/companion'
import { projectGuidelineSection } from '../assistant/guideline-prompt'
import { personWords } from '../assistant/person-request'
import { untrustedData } from '../assistant/prompt'
import {
    AssistantBusyError,
    AssistantRuntimeUnavailableError,
    AssistantStoppingError,
    type AssistantRuntime,
} from '../assistant/runtime'
import { resolveAssistantSelection, type AssistantActiveConfig } from '../assistant/settings'
import { AssistantToolError, isRecord, organizerTarget } from '../assistant/tool-support'
import { AssistantBudgetError, checkAssistantBudget } from '../assistant/usage'
import { methodLines, methodSummary } from '../methods/method-lines'
import type { MethodService } from '../methods/methods'
import { createProjectToolName } from '../projects/project-tool'
import { createChannelToolName } from '../projects/settings-tools'
import {
    addSourceToolName,
    restoreSourceToolName,
    setSourceOursToolName,
    sourceManageToolNames,
} from '../sources/source-manage-tools'
import {
    addReads,
    decodeOutsideReads,
    encodeOutsideReads,
    nothingRead,
    sightOf,
    type OutsideReads,
} from '../sources/source-reads'
import { projectSourcesContextSection } from '../sources/source-tools'
import type { ProjectVoice, VoiceService } from '../voice/voice'
import { versionsText, voiceLines, withdrawnLine } from '../voice/voice-lines'
import { acceptedBot, createBotTool, proposeBot, type BotAuthor } from './bots'
import { asksAgain, asksForReminder, claimsDone, speaksOfInitiative } from './claims'
import { seenMark, shortEntryId } from './context'
import { asksForDashes, usesDashes, withoutDashes } from './dashes'
import { findLines } from './find'
import { guideText, guideTopics, openGuideDescription } from './guides'
import {
    createDotHands,
    type CardReason,
    dotPermissions,
    offers,
    textsOf,
    withinProjects,
} from './hands'
import { stepFrom, tiresThem, waitingCardsMax } from './initiative'
import { DotError, type DotMemory } from './memory'
import { permissionHint } from './permission-words'
import { doubtInstructions, isQuiet, lookAgain, readVerdict } from './second-look'
import { createShows } from './shows'
import { spokenTimes } from './spoken'
import {
    containsTerm,
    likeness,
    namesSomebody,
    onlyAcknowledges,
    onlyQuestion,
    plain,
    saysYes,
    shorten,
    takesNote,
} from './text'
import {
    addWatch,
    bornWatching,
    cancelInstructions,
    concernInstructions,
    nextClockTime,
    nextTime,
    readClock,
    readConcerns,
    saveReminder,
    saveWakeup,
    wakingLines,
    watchKinds,
    weekdays,
    type WakeupInput,
    type WatchInput,
} from './waking'
import { dueReminder, proposesLess, screenWords } from './words'
import { dotModel, type DotWork } from './work'

/**
 * The life of a dot (ADR-118): one conversation that never ends, and turns. A turn starts because
 * the person wrote, because a moment it chose came, or because something it watches happened. One
 * turn at a time; what arrives meanwhile waits and is taken together by the next one.
 */

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour

/** Turns nobody started, in one day, and how far apart. */
export const ownTurnsPerDay = 24
export const ownTurnsGap = 10 * minute
/** A turn is held this long at a time: a server that stops lets go of it by itself. */
const hold = 90_000
const attemptsMax = 3
/** After a turn fails on the model, the next attempt waits this long, then longer. Durable. */
const turnBackoff = [10 * minute, 30 * minute, hour, 3 * hour]
/** Nothing could start for this long: one quiet notice says so, once per outage. */
const outageNoticeAfter = 6 * hour
/** Failures in a row for this long end what waited, instead of spacing it any further. */
const outageMax = 3 * day
/** What the model still reads of the conversation when its transcript is renewed. */
const linesKept = 12
/** The transcript is renewed after so many lines, or when a request grows past so many tokens. */
const linesMax = 36
const tokensMax = 20_000
/** How far back what is public may have to stay true. */
const publicReach = 120 * day
const happeningReach = 14 * day
/** Somebody who likes ideas is brought one after a quiet day, and at most every other day. */
const quietDay = day
const occasionEvery = 2 * day

export type DotChange = 'lines' | 'turn' | 'dot' | 'browser'

/** What the person is shown above a message they did not ask for. */
export type DotCause = NonNullable<DotLine['cause']>

/** They answered a card, or something they did on one is done: it waits for nothing. */
const answersCard = ({ kind }: Pick<DotHappeningRecord, 'kind'>) =>
    kind === 'card' || kind === 'card_failed'

/** The draft that left with the refusal of its card, so that it can be taken back. */
interface KeptDraft {
    readonly texts: CardText[]
    readonly title: string | null
    readonly source: SourceContent
    readonly publications: readonly {
        readonly channelId: string
        readonly content: TargetContent
        readonly deliveryMode: DeliveryMode
    }[]
    /** They took it back: it is one draft among theirs again. */
    readonly taken?: true
}
interface CardText {
    readonly id: string
    readonly text: string
    readonly thread: readonly string[]
    readonly media: readonly string[]
}
/** Cards that send a draft on its way. */
const sendsDraft: ReadonlySet<string> = new Set([
    'schedule_publications',
    'submit_for_approval',
    'publish_manual_publication',
])

export interface DotLifeOptions {
    readonly database: DatabaseHandle
    readonly memory: DotMemory
    readonly work: Pick<DotWork, 'keep' | 'judge' | 'learnNow'>
    readonly usage: AssistantUsageStore
    readonly settings: { current(): AssistantActiveConfig | undefined }
    readonly runtime: () => AssistantRuntime | undefined
    readonly guidelines?: {
        effective(userId: string, projectId: string): Promise<readonly ProjectGuideline[]>
        channels(
            projectId: string
        ): Promise<readonly { readonly id: string; readonly name: string }[]>
    }
    /** Versions to choose from, and how each project speaks (ADR-121). */
    readonly voice?: VoiceService
    /** Ways of going about posts (ADR-122). */
    readonly methods?: MethodService
    /** The language the person reads Postdot in. */
    readonly language?: (userId: string) => Promise<string | null>
    /** Takes a message to the channels of the person, from a moment on. */
    readonly reach?: (dot: DotRecord, lineId: number, at: number) => Promise<void>
    /** The channels of the person where a message would ring. */
    readonly rings?: (dot: DotRecord) => Promise<readonly string[]>
    /** Signs a dot out of its browser: of one dot, or of those that no longer exist. */
    readonly forgetBrowser?: (dot?: Pick<DotRecord, 'id' | 'userId'>) => Promise<void>
    readonly now?: () => number
    readonly createId?: () => string
    readonly onError?: (error: unknown) => void
}

const plainly = ' Tell them plainly if they need to know.'

/** What is private at GitHub, Notion, Slack or Google is connected on a card; its address alone opens nothing. */
function connectHint(address: string | null, problem: string | null): string {
    const host = address === null ? '' : new URL(address).hostname
    const what =
        host === 'github.com' && problem === 'repository_missing'
            ? `"github" and repository "${address!.slice('https://github.com/'.length)}"`
            : ['docs.google.com', 'drive.google.com'].includes(host)
              ? '"google-drive"'
              : serviceOfSource({ kind: 'page', address }) === 'slack'
                ? '"slack"'
                : ['notion.so', 'www.notion.so'].includes(host)
                  ? '"notion"'
                  : undefined
    return what === undefined
        ? plainly
        : ` It is probably private: say so and call ask_connection with what ${what}, so they can connect it on a card.`
}

export function createDotLife(options: DotLifeOptions) {
    const { memory, work, usage, settings } = options
    const store = createDotStore(options.database)
    const life = createDotLifeStore(options.database)
    const manual = createManualStore(options.database)
    const sourceStore = createProjectSourceStore(options.database)
    const access = createAccessStore(options.database)
    const compiler = new ChannelProfileCompiler()
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID
    const report = (error: unknown) => options.onError?.(error)

    const listeners = new Set<(userId: string, dotId: string, change: DotChange) => void>()
    const changed = (dot: Pick<DotRecord, 'userId' | 'id'>, change: DotChange) => {
        for (const listener of listeners) listener(dot.userId, dot.id, change)
    }
    /** Turns this server is running. */
    const running = new Map<string, Promise<void>>()
    /** Looks under way at what waits for one dot. */
    const waking = new Set<Promise<unknown>>()
    /** The project whose browser each dot is using, for the length of a turn. */
    const browsing = new Map<string, string>()
    const shows = createShows(life)
    const generations = createMediaGenerationStore(options.database)
    /** What each dot's model reads, fixed for the length of a turn. */
    const prompts = new Map<string, { stable: string; earlier: string; known: string }>()

    const isOwn = (turn: Pick<DotTurnRecord, 'kind'>) =>
        turn.kind === 'wake' || turn.kind === 'event'

    /** The language they chose, or the one they were reading Studio in. */
    const languageOf = async (dot: DotRecord): Promise<string | null> =>
        (await options.language?.(dot.userId)) ?? dot.language

    async function zoneOf(dot: DotRecord, projects?: ReadonlyMap<string, string>) {
        return dot.timeZone ?? (await memory.zone(projects ?? (await memory.openProjects(dot))))
    }

    /** Adds a line to the conversation, and to what the dot can find again when it was said. */
    async function addLine(
        dot: DotRecord,
        line: Partial<DotLineRecord> &
            Pick<DotLineRecord, 'kind' | 'author' | 'text'> & { readonly made?: readonly string[] }
    ): Promise<number | null> {
        const id = await store.change(dot.id, async () => {
            const added = await life.addLine({
                cause: null,
                projectId: null,
                turnId: null,
                cardId: null,
                callId: null,
                saidAt: now(),
                ...line,
                dotId: dot.id,
            })
            if (added !== null && line.kind === 'said' && line.author !== 'postdot')
                await memory.say(dot.id, {
                    id: added,
                    author: line.author,
                    projectId: line.projectId ?? null,
                    text: writtenWords(line.text),
                    saidAt: line.saidAt ?? now(),
                })
            return added
        })
        if (id !== null) changed(dot, 'lines')
        return id
    }

    /** Draws something in the conversation, on the line of the call that shows it. */
    const show = async (
        dot: DotRecord,
        call: { readonly id: string; readonly name: string },
        block: AssistantBlock,
        about: Partial<DotLineRecord> = {}
    ) => {
        await addLine(dot, {
            kind: 'did',
            author: 'dot',
            text: call.name,
            turnId: dot.turnId,
            callId: `did:${call.id}`,
            projectId:
                'projectId' in block && block.projectId !== undefined ? block.projectId : null,
            ...about,
            block: JSON.stringify(block),
        })
    }

    const theirLines = async (dot: DotRecord, turn: DotTurnRecord) =>
        (await life.linesAfter(dot.id, dot.heardLineId)).filter(
            line => line.author === 'person' && line.id <= turn.heardLineId
        )
    /** What they wrote for this turn. */
    const saidIn = async (dot: DotRecord, turn: DotTurnRecord) =>
        (await theirLines(dot, turn))
            .map(line => line.text)
            .reverse()
            .join('\n')
    async function agreedQuestion(dotId: string, line: DotLineRecord) {
        if (!saysYes(line.text)) return null
        const [before] = await life.linesBefore(dotId, line.id, 1)
        return before?.author === 'dot' && before.kind === 'said' ? onlyQuestion(before.text) : null
    }
    /** The question they agreed to, or the request resumed by a successful card. */
    const agreedIn = async (
        dot: DotRecord,
        turn: DotTurnRecord,
        projectId: string,
        tool: string
    ) => {
        const [first, ...more] = await theirLines(dot, turn)
        // A successful prerequisite resumes the person's request, never a later conversation.
        if (!first && ['schedule_publications', 'attach_media', 'edit_draft'].includes(tool)) {
            const events = await life.turnHappenings(dot.id, turn.id)
            if (
                events.length === 0 ||
                events.some(
                    item =>
                        !answersCard(item) ||
                        item.projectId !== projectId ||
                        !item.id.startsWith('card:')
                )
            )
                return null
            for (const item of events) {
                const card = await life.card(dot.id, item.id.slice(5))
                if (card?.state !== 'done' || card.projectId !== projectId) return null
                const original = card.turnId === null ? null : await life.turn(card.turnId)
                if (original?.kind !== 'person' || original.heardLineId !== turn.heardLineId)
                    return null
            }
            const request = await life.line(dot.id, turn.heardLineId)
            return request?.author === 'person'
                ? ((await agreedQuestion(dot.id, request)) ?? request.text)
                : null
        }
        return first && more.length === 0 ? agreedQuestion(dot.id, first) : null
    }

    const outsideInView = async (dot: DotRecord) =>
        life.outsideSince(dot.id, dot.conversationFrom - linesKept)

    const hands = createDotHands({
        database: options.database,
        life,
        memory,
        now,
        said: saidIn,
        agreed: agreedIn,
        async outsideInView(dot) {
            let reads = nothingRead
            for (const turn of await outsideInView(dot))
                reads = addReads(addReads(reads, decodeOutsideReads(turn.reads)), {
                    elsewhere: turn.outside,
                    sources: [],
                })
            return reads
        },
        async readElsewhere(turn, call) {
            const dot = await memory.requireDot(turn.dotId)
            const projectId =
                call.name === 'list_inbox_comments' || call.name === 'show_comment'
                    ? await projectNamed(dot, call.arguments.project).catch(() => null)
                    : null
            await noteReads(turn.id, {
                elsewhere: true,
                sources: [],
                seen: projectId === null ? [] : await commentSights(projectId),
            })
        },
        async placeNow(projectId, sourceId) {
            const source = await sourceStore.get(projectId, sourceId)
            return source === null
                ? null
                : { place: placeOfSource(source), ours: source.oursAt !== null }
        },
        drafted: dotId => life.made(dotId),
        async inItsWords(dot, projectId, args) {
            const rules = (await options.guidelines?.effective(dot.userId, projectId)) ?? []
            const posts = await life.publicPosts(projectId, now() - publicReach)
            if (
                rules.some(rule => asksForDashes(rule.statement)) ||
                posts.some(post => usesDashes(post.text))
            )
                return args
            return withCleanTexts(args)
        },
        async notReady(dot, snapshot) {
            for (const target of snapshot.targets) {
                if (target.id === 'new' || target.state !== 'draft') continue
                const editor = await manual.getPublicationEditorState(
                    snapshot.project.id,
                    target.id,
                    dot.userId
                )
                const profile = editor && compiler.compile(editor.profile.profile)
                const checked = profile?.ok ? profile.value.validate(editor!.draft.content) : null
                if (checked?.ok === false)
                    return `On ${plain(target.channelName)}: ${checked.issues
                        .map(issue => `${issue.path ?? ''} ${issue.message}`.trim())
                        .join('. ')}. Make another draft that fits, and leave this one.`
            }
            return null
        },
        voiceKnown: async projectId => (await options.voice?.voiceOf(projectId))?.known ?? null,
        stopped: async () => (await usage.readBudgetSettings()).automationsPaused,
        show: (dot, _turn, call, block) => show(dot, call, block),
        async onCard(dot, cardId) {
            const card = (await life.card(dot.id, cardId))!
            await addLine(dot, {
                kind: 'card',
                author: 'dot',
                text: '',
                cardId,
                projectId: card.projectId,
                turnId: card.turnId,
                callId: `card:${cardId}`,
                cause: await causeOf(dot.id, card.turnId),
            })
            const mark = await draftMark(dot.userId, card)
            if (mark !== null) await life.cardSeen(cardId, mark)
        },
    })

    /** What it writes to the person: times as people say them, no long dash nobody types in a chat. */
    async function voiceOf(dot: DotRecord): Promise<(text: string) => string> {
        const locale = await languageOf(dot)
        const timeZone = await zoneOf(dot)
        const at = now()
        const dashes = asksForDashes(dot.manner)
        return text => {
            const spoken = spokenTimes(text, locale, timeZone, at)
            return dashes ? spoken : withoutDashes(spoken, locale)
        }
    }

    async function causeOf(dotId: string, turnId: string | null): Promise<string | null> {
        const turn = turnId === null ? null : await life.turn(turnId)
        if (turn === null || !isOwn(turn)) return null
        const [first] = (await life.turnHappenings(dotId, turn.id)).toSorted(
            // What happened says more than the moment it was looked at.
            (a, b) => Number(a.kind === 'wake') - Number(b.kind === 'wake')
        )
        // What they have just done themselves is no news to them.
        return first === undefined || !isDotCauseKind(first.kind)
            ? null
            : JSON.stringify({ kind: first.kind, what: first.subject } satisfies DotCause)
    }

    // ---------------------------------------------------------------- the tools of a dot

    async function tell(dotId: string, args: Record<string, unknown>, callId: string) {
        const dot = await memory.requireDot(dotId)
        const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
        if (turn === null) throw new AssistantToolError('This turn is over.')
        if (!isOwn(turn))
            throw new AssistantToolError(
                'They are here and read your text: write it as your answer, without this tool.'
            )
        const text = (await voiceOf(dot))(String(args.text ?? '').trim())
        if (text === '' || text.length > 2_000)
            throw new AssistantToolError('Write a message of up to 2,000 characters.')
        const recent = await life.linesBefore(dotId, Number.MAX_SAFE_INTEGER, 60)
        const mine = recent.filter(line => line.author === 'dot' && line.kind === 'said').reverse()
        if (mine.some(line => line.turnId === turn.id && line.callId === callId)) return 'Sent.'
        if (mine.some(line => line.turnId === turn.id))
            throw new AssistantToolError(
                'You already told them something in this turn. One message is enough: the rest can wait.'
            )
        const about = (await life.turnHappenings(dotId, turn.id)).filter(
            item => item.kind !== 'wake'
        )
        const settled = new Set<string>()
        for (const item of about) if (await isSettled(item)) settled.add(item.id)
        const waiting = await life.waitingHappenings(dotId)
        const entries = await memory.live(dotId)
        const timeZone = await zoneOf(dot)
        const wanted =
            typeof args.asked === 'string'
                ? entries.find(
                      item => shortEntryId(item.id) === args.asked && item.source !== 'event'
                  )
                : undefined
        const asked = wanted !== undefined
        const at = now()
        const verdict = lookAgain({
            text,
            now: at,
            timeZone,
            said: mine.filter(line => line.saidAt > at - 30 * day),
            unanswered: await life.unanswered(dotId),
            theyWrote: (await life.unheard(dotId)).some(line => line.id > turn.heardLineId),
            about,
            settled,
            newer: about.some(item =>
                waiting.some(other => other.kind === item.kind && other.subject === item.subject)
            ),
            asked,
            away: awayNow(entries),
        })
        if (verdict.send === false) throw new AssistantToolError(verdict.why)
        if (verdict.send === 'doubt') {
            const second = await judge(dot, doubtInstructions, {
                message: text,
                doubt: verdict.doubt,
            })
            if (second?.send === false)
                throw new AssistantToolError(
                    `This can wait${second.why === '' ? '' : `: ${plain(second.why)}`}. Silence is fine.`
                )
        }
        const lineId = await addLine(dot, {
            kind: 'said',
            author: 'dot',
            text,
            turnId: turn.id,
            callId,
            cause: JSON.stringify({
                ...(readCause(await causeOf(dotId, turn.id)) ?? { kind: 'wake', what: '' }),
                ...(asked ? { asked } : {}),
            }),
        })
        if (lineId !== null)
            await options.reach?.(dot, lineId, asked ? at : quietEnd(dot, at, timeZone))
        return 'Sent.'
    }

    /** An absence, or a wish for peace, that is not over. */
    const awayNow = (
        entries: readonly {
            readonly kind: string
            readonly statement: string
            readonly expiresAt: number | null
            readonly source: string
        }[]
    ): string | null =>
        entries.find(
            item =>
                item.source !== 'event' &&
                item.expiresAt !== null &&
                item.expiresAt > now() &&
                item.expiresAt < now() + 60 * day &&
                item.kind !== 'promise'
        )?.statement ?? null

    /** When a message may ring: now, or once the quiet hours are over. */
    function quietEnd(dot: DotRecord, at: number, timeZone: string): number {
        const local = readClock(formatAssistantLocalTime(at, timeZone).slice(-5))
        return local === null || !isQuiet(local, dot.quietFrom, dot.quietTo)
            ? at
            : nextClockTime(dot.quietTo!, at, timeZone)
    }

    /** A short question to a small effort; null when nobody can answer it now. */
    const judge = async (dot: DotRecord, system: string, input: object, asked?: string) =>
        readVerdict(await ask(dot, system, input), asked)
    async function ask(dot: DotRecord, system: string, input: object): Promise<string> {
        try {
            return (await work.judge(dot, system, input)) ?? ''
        } catch (error) {
            if (!(error instanceof AssistantBudgetError)) report(error)
            return ''
        }
    }

    async function isSettled(item: DotHappeningRecord): Promise<boolean> {
        const [, publicationId, ...rest] = item.id.split(':')
        if (publicationId === undefined) return false
        if (item.kind === 'comment') return life.replied(publicationId, rest.join(':'))
        if (item.kind === 'failed') {
            const state = (await life.publication(publicationId))?.state
            return state !== 'failed' && state !== 'ambiguous'
        }
        return false
    }

    async function projectNamed(dot: DotRecord, wanted: unknown): Promise<string | null> {
        if (wanted === undefined || wanted === null || wanted === '') return null
        const open = await memory.openProjects(dot)
        const text = String(wanted).trim().toLowerCase()
        const found = [...open].find(
            ([id, name]) => id.toLowerCase() === text || name.toLowerCase() === text
        )
        if (found === undefined)
            throw new AssistantToolError(
                `No project ${String(wanted)}. Yours: ${[...open.values()].join(', ') || 'none'}.`
            )
        return found[0]
    }

    async function watch(dot: DotRecord, args: Record<string, unknown>) {
        const kind = watchKinds.find(item => item === args.for)
        if (kind === undefined)
            throw new AssistantToolError(`Watch one of: ${watchKinds.join(', ')}.`)
        const projectId = await projectNamed(dot, args.project)
        let feedId: string | null = null
        if (kind === 'article') {
            const projects =
                projectId === null ? [...(await memory.openProjects(dot)).keys()] : [projectId]
            const feeds = (await Promise.all(projects.map(id => life.feeds(id)))).flat()
            if (feeds.length === 0)
                throw new AssistantToolError(
                    'No site is followed in this project yet. They can add one in the project, under Feeds.'
                )
            if (typeof args.feed === 'string') {
                const text = args.feed.toLowerCase()
                feedId =
                    feeds.find(
                        feed =>
                            feed.id === args.feed ||
                            feed.url.toLowerCase().includes(text) ||
                            feed.title?.toLowerCase().includes(text)
                    )?.id ?? null
                if (feedId === null)
                    throw new AssistantToolError(
                        `No such site. Followed: ${feeds.map(feed => plain(feed.title ?? feed.url)).join(', ')}.`
                    )
            }
        }
        const added = await addWatch(
            life,
            dot.id,
            {
                kind,
                projectId,
                feedId,
                afterHours: typeof args.after_hours === 'number' ? args.after_hours : null,
                why: String(args.why ?? ''),
            },
            { now: now(), createId }
        )
        changed(dot, 'dot')
        return `Set [${shortEntryId(added.id)}]. You will be woken when it happens.`
    }

    /** Somebody who wants few proposals wants few looks too: it plans those they count on with them. */
    async function mayPlan(dot: DotRecord): Promise<void> {
        const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
        if (dot.initiative === 'little' && turn !== null && isOwn(turn))
            throw new AssistantToolError(
                'they want few proposals: you do not plan more looks by yourself.'
            )
    }

    /** Refuses to touch a reminder unless what they have just written asks for it. */
    async function theirWish(dot: DotRecord, reminder: DotWakeupRecord): Promise<void> {
        const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
        const said = turn === null || isOwn(turn) ? '' : await saidIn(dot, turn)
        const verdict =
            said === ''
                ? null
                : await judge(dot, cancelInstructions, { reminder: reminder.why, said }, 'cancel')
        if (verdict?.send !== true)
            throw new AssistantToolError(
                'they asked for this reminder, and did not ask to change it. It stays, whatever else they said: being away or wanting peace does not cancel it. They can remove it on your page.'
            )
    }

    async function remind(dot: DotRecord, args: Record<string, unknown>): Promise<string> {
        const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
        if (turn === null) throw new AssistantToolError('This turn is over.')
        if (isOwn(turn))
            throw new AssistantToolError(
                'only they ask for a reminder. To look at something later, use set_wakeup.'
            )
        const timeZone = await zoneOf(dot)
        const wanted = args.id === undefined ? undefined : String(args.id)
        const change =
            wanted === undefined
                ? undefined
                : (await life.wakeups(dot.id)).find(
                      item => item.asked && (item.id === wanted || shortEntryId(item.id) === wanted)
                  )
        if (wanted !== undefined && change === undefined)
            throw new AssistantToolError(`No reminder ${wanted}. Leave id out to add one.`)
        if (change !== undefined) await theirWish(dot, change)
        const inMinutes = typeof args.in_minutes === 'number' ? args.in_minutes : undefined
        const at = String(args.at ?? '')
        if (inMinutes === undefined && at === '')
            throw new AssistantToolError('Give in_minutes, or at.')
        const saved = await saveReminder(
            life,
            dot.id,
            {
                rhythm: args.rhythm === 'daily' || args.rhythm === 'weekly' ? args.rhythm : 'once',
                at,
                ...(inMinutes === undefined ? {} : { inMinutes }),
                ...(typeof args.weekday === 'string' ? { weekday: args.weekday } : {}),
                why: String(args.what ?? ''),
                exact: inMinutes !== undefined || args.hour_named !== false,
                change,
            },
            { now: now(), timeZone, createId, ringsAt: moment => quietEnd(dot, moment, timeZone) }
        )
        changed(dot, 'dot')
        const channels = await options.rings?.(dot)
        const noPhone =
            channels !== undefined && channels.length > 0 && !channels.includes('mobile')
        return `Set [${shortEntryId(saved.id)}] for ${formatAssistantLocalTime(saved.nextAt, timeZone)}. Postdot gives it to them itself, in this conversation${
            channels === undefined || channels.length === 0 ? '' : ` and on: ${channels.join(', ')}`
        }.${
            channels?.length === 0
                ? ' It will not ring anywhere, because they have no phone or other channel set up for alerts: say so in a few words.'
                : noPhone
                  ? ' Nothing will ring on their phone (no phone is set up for alerts): say so plainly in a few words.'
                  : ''
        } Tell them when, the way people say it (“at 3:21”, “tomorrow at 9”), and nothing more.`
    }

    const levelNow = (initiative: BotInitiative, initiativeChosen: boolean) => ({
        initiative,
        initiativeChosen,
        initiativeAt: now(),
    })

    async function setInitiative(dotId: string, args: Record<string, unknown>): Promise<string> {
        const dot = await memory.requireDot(dotId)
        const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
        if (turn === null || isOwn(turn))
            throw new AssistantToolError('only they decide this, with their words.')
        if (!wroteWords(await saidIn(dot, turn), args.basis))
            throw new AssistantToolError(
                'these are not their words. Copy them from the message you are answering; when nothing there says it, leave this alone.'
            )
        if (dot.initiativeAt > turn.startedAt) return 'It already changed in this turn.'
        const named = args.to === 'a_lot' ? 'lot' : botInitiatives.find(level => level === args.to)
        const step = args.to === 'less' ? 'less' : 'more'
        if (named === undefined && step === 'more' && dot.initiativeChosen)
            return 'They chose themselves how much you propose: it stays. Give them the ideas they ask for now. Only if they want more from now on, call this again with some or a_lot.'
        const next = named ?? stepFrom(dot.initiative, step)
        const same = next === dot.initiative
        await memory.update(
            dot.userId,
            dotId,
            levelNow(next, named !== undefined || (same && dot.initiativeChosen))
        )
        const { stable } = await memory.context(dotId, { subject: '' })
        prompts.set(dotId, { earlier: '', known: '', ...prompts.get(dotId), stable })
        changed(dot, 'dot')
        return same
            ? 'It is already so. Be that way in this answer.'
            : `Written. In your answer, one short sentence says that you propose ${
                  botInitiatives.indexOf(next) < botInitiatives.indexOf(dot.initiative)
                      ? 'less'
                      : 'more'
              } from now on and that they only have to say so to change it. Once, and be that way at once.`
    }

    /**
     * It proposes less when the last things it proposed by itself were all refused without a word,
     * or left there. It says so once, in the conversation, without ringing. Nothing moves a level
     * the person chose.
     */
    async function noticeRefusals(dot: DotRecord): Promise<void> {
        if (dot.initiative === 'little' || dot.initiativeChosen) return
        const lines = (await life.linesBefore(dot.id, Number.MAX_SAFE_INTEGER, 300)).filter(
            line => line.saidAt > dot.initiativeAt
        )
        const cards = await life.cards(dot.id, [
            ...new Set(lines.flatMap(line => (line.kind === 'card' ? (line.cardId ?? []) : []))),
        ])
        if (!tiresThem(lines, new Map(cards.map(card => [card.id, card])), now())) return
        // Nobody is tired of what they are not there to read.
        if (awayNow(await memory.live(dot.id)) !== null) return
        await memory.update(dot.userId, dot.id, levelNow(stepFrom(dot.initiative, 'less'), false))
        await addLine(dot, {
            kind: 'said',
            author: 'dot',
            text: proposesLess(await languageOf(dot)),
        })
        changed(dot, 'dot')
    }

    const object = (properties: Record<string, unknown>, required: readonly string[]) => ({
        type: 'object',
        properties,
        required: [...required],
        additionalProperties: false,
    })
    const string = (description: string) => ({ type: 'string', description })

    function toolsOf(dotId: string): CompanionTool[] {
        return [
            {
                name: 'tell',
                description:
                    'Send them a message when they are not here. Only for something they would thank you for: a decision only they can take, something they can use, something that would cost them. Postdot looks again before it leaves and may refuse.',
                parameters: object(
                    {
                        text: string(
                            'What they read, in their language: short, complete on its own.'
                        ),
                        asked: string(
                            'Only when they said they want to hear about this: the id between brackets of what you know that says so.'
                        ),
                    },
                    ['text']
                ),
                run: (args, callId) => tell(dotId, args, callId),
            },
            {
                name: 'set_wakeup',
                description:
                    'Choose a moment to look again. With id, changes one you already have; what wakes you is listed above.',
                parameters: object(
                    {
                        rhythm: { type: 'string', enum: ['once', 'daily', 'weekly'] },
                        at: string('YYYY-MM-DD HH:MM for once, HH:MM for daily and weekly.'),
                        weekday: { type: 'string', enum: [...weekdays] },
                        why: string('What you will look at, in one sentence.'),
                        id: string('The wake-up to change.'),
                    },
                    ['rhythm', 'at', 'why']
                ),
                async run(args) {
                    const dot = await memory.requireDot(dotId)
                    await mayPlan(dot)
                    const timeZone = await zoneOf(dot)
                    const saved = await saveWakeup(life, dotId, args as unknown as WakeupInput, {
                        now: now(),
                        timeZone,
                        createId,
                    })
                    changed(dot, 'dot')
                    return `Set [${shortEntryId(saved.id)}]. Next: ${formatAssistantLocalTime(saved.nextAt, timeZone)}.`
                },
            },
            {
                name: 'remind',
                description:
                    'When they ask to be reminded of something later: a promise Postdot keeps itself, at the minute, even if you are paused or they are away. A reminder meant to be read now (an answer in chat, or a reminder post for their audience) is not a remind call. Never set_wakeup for a reminder, and never promise a reminder without this. With id, changes one they asked for, when they ask.',
                parameters: object(
                    {
                        what: string('What they read then, in their words.'),
                        in_minutes: {
                            type: 'integer',
                            description: 'When they said in how long, from 1. Leave at out.',
                        },
                        at: string('YYYY-MM-DD HH:MM for once, HH:MM for daily and weekly.'),
                        hour_named: {
                            type: 'boolean',
                            description: 'False when you chose the hour.',
                        },
                        rhythm: {
                            type: 'string',
                            enum: ['once', 'daily', 'weekly'],
                            description: 'Defaults to once.',
                        },
                        weekday: { type: 'string', enum: [...weekdays] },
                        id: string('The reminder to change.'),
                    },
                    ['what']
                ),
                run: async args => remind(await memory.requireDot(dotId), args),
            },
            {
                name: 'watch',
                description:
                    'Be woken when: a comment arrives, a post is published or fails, results come in, or a followed site publishes.',
                parameters: object(
                    {
                        for: { type: 'string', enum: [...watchKinds] },
                        project: string('One project, or all.'),
                        after_hours: {
                            type: 'integer',
                            description: 'For results. Defaults to 72.',
                        },
                        feed: string('For article: site name or address.'),
                        why: string('Why it matters, in one sentence.'),
                    },
                    ['for', 'why']
                ),
                async run(args) {
                    const dot = await memory.requireDot(dotId)
                    await mayPlan(dot)
                    return watch(dot, args)
                },
            },
            {
                name: 'stop_waking',
                description:
                    'Stop a wake-up or a watch. A reminder they asked for stops only when they ask for that.',
                parameters: object({ id: string('Its id, listed above.') }, ['id']),
                async run(args) {
                    const wanted = String(args.id)
                    const found = [
                        ...(await life.wakeups(dotId)),
                        ...(await life.watches(dotId)),
                    ].find(item => item.id === wanted || shortEntryId(item.id) === wanted)
                    if (found === undefined)
                        throw new AssistantToolError(`Nothing has the id ${wanted}.`)
                    // What it was born watching is for the person to stop. In the trial, a dot told
                    // of an absence closed its eyes, and missed the one thing that broke.
                    if ('seenFrom' in found && found.why === '')
                        throw new AssistantToolError(
                            'this one is theirs to stop. Being woken disturbs nobody: when it is noise, stay silent.'
                        )
                    if ('asked' in found && found.asked)
                        await theirWish(await memory.requireDot(dotId), found)
                    await life.removeWaking(dotId, found.id)
                    changed(await memory.requireDot(dotId), 'dot')
                    return 'Stopped.'
                },
            },
            {
                name: 'remember',
                description:
                    'Keep something they just said, at once. Postdot reads their messages by itself a little later: use this only when they ask you to remember, or when it must stay private from now on.',
                parameters: object({ what: string('What to keep, in one sentence.') }, ['what']),
                async run(args) {
                    const { outcomes } = await work.keep(dotId, String(args.what ?? ''))
                    if (outcomes.some(item => item.outcome.kept)) return 'Kept.'
                    throw new AssistantToolError(
                        'nothing was kept, because their own words do not say it, or say something Postdot never keeps.'
                    )
                },
            },
            {
                name: 'recall',
                description:
                    'Look for something in the whole past: what they said, what you said, what happened. What matters for this turn is already above.',
                parameters: object(
                    { about: string('Words, names or a date, as they would have written them.') },
                    ['about']
                ),
                async run(args) {
                    const { recalled } = await memory.context(dotId, {
                        subject: String(args.about ?? ''),
                    })
                    return recalled === ''
                        ? 'Nothing about this.'
                        : untrustedData('recall', recalled)
                },
            },
            {
                name: 'set_direction',
                description:
                    'Write down who a project is for and what they hope, as you understand it, while they have not said it themselves.',
                parameters: object(
                    {
                        project: string('The project.'),
                        direction: string('One or two sentences.'),
                    },
                    ['project', 'direction']
                ),
                async run(args) {
                    const dot = await memory.requireDot(dotId)
                    const projectId = await projectNamed(dot, args.project)
                    if (projectId === null) throw new AssistantToolError('Name the project.')
                    if (!(await memory.proposeDirection(dotId, projectId, String(args.direction))))
                        throw new AssistantToolError(
                            'they already said it in their own words, and those stand.'
                        )
                    return 'Written.'
                },
            },
            {
                name: createBotTool.name,
                description: createBotTool.description,
                parameters: createBotTool.parameters,
                async run(args, callId) {
                    const dot = await memory.requireDot(dotId)
                    const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
                    if (turn === null) throw new AssistantToolError('This turn is over.')
                    const snapshot = await propose(
                        dot.userId,
                        args,
                        await authorOf(dot),
                        isOwn(turn) || (await outsideInView(dot)).length > 0
                            ? ''
                            : await saidIn(dot, turn)
                    )
                    const decision = await hands.askWithCard(
                        dot,
                        turn,
                        {
                            id: callId,
                            name: createBotTool.name,
                            // Their words say why it exists, better than any summary.
                            arguments: {
                                ...args,
                                said: isOwn(turn) ? '' : await saidIn(dot, turn),
                            },
                        },
                        snapshot
                    )
                    if (decision.kind === 'refuse') throw new AssistantToolError(decision.why)
                    return 'Not created yet: a card shows it, and they can change everything there. It is created when they accept. Say in a few words what it would do, without repeating the card.'
                },
            },
            {
                name: 'set_manner',
                description:
                    'When they ask you to be another way (briefer, more formal, warmer, funnier), write down how they want you to be, in one or two sentences, from what they said. It holds from now on, and they can read and change it. An empty text goes back to your usual way.',
                parameters: object({ manner: string('How they want you to be.') }, ['manner']),
                async run(args) {
                    const dot = await memory.requireDot(dotId)
                    const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
                    if (turn === null || isOwn(turn))
                        throw new AssistantToolError('only they decide this, when they ask for it.')
                    const manner = plain(String(args.manner ?? ''))
                    if (manner.length > 500)
                        throw new AssistantToolError('Say it in one or two sentences.')
                    await memory.update(dot.userId, dotId, { manner: manner || null })
                    const { stable } = await memory.context(dotId, { subject: '' })
                    prompts.set(dotId, { earlier: '', known: '', ...prompts.get(dotId), stable })
                    changed(dot, 'dot')
                    return 'Written. Be that way from this answer on, without a word about it.'
                },
            },
            {
                name: 'set_permissions',
                description:
                    'Change when you ask. each: before everything. essential: before publishing on your initiative. alone: act without asking. Copy their exact words, name one project or all. More freedom waits for their card.',
                parameters: object(
                    {
                        to: { type: 'string', enum: ['each', 'essential', 'alone'] },
                        basis: string('Their exact words.'),
                        project: string('Project name, id or all.'),
                    },
                    ['to', 'basis', 'project']
                ),
                async run(args, callId) {
                    const dot = await memory.requireDot(dotId)
                    const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
                    if (
                        !turn ||
                        isOwn(turn) ||
                        !isPermissionLevel(args.to) ||
                        !wroteWords(personWords(await saidIn(dot, turn)), args.basis)
                    )
                        throw new AssistantToolError('Only their own request changes this.')
                    const outcome = await requestPermissions(
                        dot.userId,
                        dotId,
                        args.project,
                        args.to,
                        { turn, callId }
                    )
                    return outcome.cardId
                        ? 'A card asks them to confirm, once. Say in a few words that one press is enough and that you go on alone from there. What already waits goes with it: do not propose it again.'
                        : 'Changed. Tell them briefly.'
                },
            },
            {
                name: 'set_initiative',
                description:
                    'How much you propose, from now on. less: they say that you propose, ask or write too much. more: they want ideas from you in general, or more of them; not one idea for one occasion. little, some, a_lot: they say themselves how much they want. Never for one post they refuse or criticize: that is about the post.',
                parameters: object(
                    {
                        to: { type: 'string', enum: ['less', 'more', 'little', 'some', 'a_lot'] },
                        basis: string('Their own words that say it, copied exactly.'),
                    },
                    ['to', 'basis']
                ),
                run: args => setInitiative(dotId, args),
            },
            {
                name: 'open_guide',
                description: openGuideDescription,
                parameters: object({ topic: { type: 'string', enum: [...guideTopics] } }, [
                    'topic',
                ]),
                async run(args) {
                    const text = guideText(args.topic)
                    if (text === undefined)
                        throw new AssistantToolError(`Open one of: ${guideTopics.join(', ')}.`)
                    return text
                },
            },
        ]
    }

    // ---------------------------------------------------------------- what the model reads

    const quote = (text: string, length: number) => `“${shorten(plain(text), length)}”`

    async function cardSummary(card: DotCardRecord): Promise<string> {
        const snapshot = card.snapshot as unknown as AssistantApprovalSnapshot
        const target = snapshot.targets[0]
        if (card.tool === createProjectToolName && target !== undefined && target.id !== 'new')
            return `work on ${quote(target.title ?? '', 160)}, a project that existed (id ${target.id})`
        const text =
            snapshot.draftExcerpt ??
            (target === undefined || target.id === 'new'
                ? undefined
                : (await life.publication(target.id))?.text) ??
            target?.title ??
            snapshot.post?.title ??
            snapshot.bot?.name ??
            snapshot.generation?.prompt ??
            snapshot.browserSubmit?.summary ??
            ''
        return `${card.tool}${target?.channelName ? ` on ${plain(target.channelName)}` : ''}${text === '' ? '' : ` ${quote(text, 160)}`}`
    }

    async function lineText(
        dot: DotRecord,
        line: DotLineRecord,
        timeZone: string
    ): Promise<string> {
        const at = formatAssistantLocalTime(line.saidAt, timeZone)
        const card = line.cardId === null ? null : await life.card(dot.id, line.cardId)
        if (line.kind === 'card')
            return card === null
                ? ''
                : `${at} you showed a card: ${await cardSummary(card)} (${card.state})`
        const shownSet = readSet(line.block)
        if (shownSet !== null) {
            const set = await options.voice?.read(shownSet.projectId, shownSet.versionsId)
            return set == null ? '' : `${at} you showed versions: ${versionsText(set, plain)}`
        }
        const shownMethod = readBlock(line.block)
        if (shownMethod?.kind === 'method') {
            const method = await options.methods?.record(
                shownMethod.projectId,
                shownMethod.methodId
            )
            return method == null
                ? ''
                : `${at} you showed ${methodSummary({ ...method, name: method.name || method.key || '' }, plain)}`
        }
        if (line.kind === 'did')
            return `${at} you did: ${line.text}${line.cause === null ? '' : ` ${quote(line.cause, 80)}`}`
        if (line.kind === 'notice')
            return line.text === 'stopped' ? `${at} they stopped you there` : ''
        if (line.author === 'person')
            return `${at} they wrote${card === null ? '' : `, refusing your card (${await cardSummary(card)}${card.kept === null ? '' : '; its draft went away with it'})`}: ${plain(line.text)}`
        const cause = readCause(line.cause)
        return `${at} you wrote${cause === null ? '' : ` ${cause.kind === 'reminder' ? 'as the reminder they had asked for' : `by yourself (${cause.kind}${cause.what === '' ? '' : `, ${plain(cause.what)}`})`}`}: ${plain(line.text)}`
    }

    /** A comment as the person is shown that it was read. */
    async function commentSight(
        projectId: string,
        comment: {
            readonly publicationId: string
            readonly id: string
            readonly author: string | null
            readonly text: string
        }
    ): Promise<OutsideSight> {
        const publication = await life.publication(comment.publicationId)
        return sightOf({
            kind: 'comment',
            name: comment.author ?? '',
            where: publication?.text ?? '',
            passage: comment.text,
            url: await life.commentAddress(projectId, comment.publicationId, comment.id),
            publicationId: comment.publicationId,
        })
    }
    const commentSights = async (projectId: string) =>
        Promise.all(
            (await life.comments('', projectId, now() - 60 * day))
                .slice(-3)
                .map(comment => commentSight(projectId, comment))
        )

    /** Keeps what a turn read outside, for what it does later and for what the person sees. */
    const noteReads = (turnId: string, more: OutsideReads) =>
        life.addTurnReads(turnId, stored =>
            encodeOutsideReads(addReads(decodeOutsideReads(stored), more))
        )

    async function earlierLines(dot: DotRecord): Promise<DotLineRecord[]> {
        return life.linesBefore(dot.id, dot.conversationFrom + 1, linesKept)
    }

    async function prepare(dot: DotRecord, subject: string): Promise<string> {
        const projects = await memory.openProjects(dot)
        const timeZone = await zoneOf(dot, projects)
        const earlier = await earlierLines(dot)
        const context = await memory.context(dot.id, {
            subject,
            visibleFrom: earlier[0]?.id ?? dot.conversationFrom + 1,
        })
        const said: string[] = []
        for (const line of earlier) said.push(await lineText(dot, line, timeZone))
        const guidelines: string[] = []
        const permissions = dotPermissions(options.database, dot.id, now)
        const leaves: string[] = []
        const voices: string[] = []
        const sources: string[] = []
        const omitted: string[] = []
        // Every project the dot is open to is read, the one this turn is about first. The
        // leaves are short and always shown; the longer sections follow while they fit in
        // the budget, and what does not fit is named rather than silently dropped.
        const ordered = [...projects.keys()].sort((left, right) => {
            const aboutLeft = containsTerm(subject, projects.get(left)!) ? 0 : 1
            const aboutRight = containsTerm(subject, projects.get(right)!) ? 0 : 1
            return aboutLeft - aboutRight
        })
        let sectionsFit = 12_000
        for (const projectId of ordered) {
            const current = await permissions.read(dot.userId, projectId)
            const alone = permissionFamilies.filter(
                family => (current[family]?.choice ?? defaultPermissions[family]) === 'alone'
            )
            leaves.push(`${plain(projects.get(projectId)!)}: ${alone.join(', ') || 'none'}`)
            const entries = (await options.guidelines?.effective(dot.userId, projectId)) ?? []
            const section =
                entries.length === 0
                    ? undefined
                    : projectGuidelineSection(
                          projectId,
                          entries,
                          await options.guidelines!.channels(projectId)
                      )
            const guidelineText =
                section === undefined
                    ? undefined
                    : `Guidelines for what ${plain(projects.get(projectId)!)} publishes\n${section}`
            const voice = await options.voice?.voiceOf(projectId)
            const voiceText =
                voice === undefined
                    ? undefined
                    : voiceLines(plain(projects.get(projectId)!), voice, plain)
            const methodText =
                options.methods === undefined
                    ? undefined
                    : methodLines(
                          plain(projects.get(projectId)!),
                          await options.methods.contextOf(projectId, await languageOf(dot)),
                          plain
                      )
            const projectSources = await sourceStore.list(projectId)
            const sourceSection = projectSourcesContextSection(projectId, projectSources)
            const sourceText =
                sourceSection === undefined
                    ? undefined
                    : `Sources of ${plain(projects.get(projectId)!)}\n${sourceSection}`
            const mine = [guidelineText, voiceText, methodText, sourceText].filter(
                (part): part is string => part !== undefined && part !== ''
            )
            const size = mine.reduce((total, part) => total + part.length, 0)
            if (size > sectionsFit) {
                if (mine.length > 0) omitted.push(plain(projects.get(projectId)!))
                continue
            }
            sectionsFit -= size
            if (guidelineText !== undefined) guidelines.push(guidelineText)
            if (voiceText !== undefined && voiceText !== '') voices.push(voiceText)
            if (methodText !== undefined && methodText !== '') voices.push(methodText)
            if (sourceText !== undefined) sources.push(sourceText)
        }
        if (omitted.length > 0)
            sources.push(
                `Not shown here for ${omitted.join(', ')}: their guidelines, voice and methods (Postdot still applies the guidelines when you write), and their sources. Read the sources with search_sources.`
            )
        prompts.set(dot.id, {
            stable: context.stable,
            earlier: said.every(line => line === '')
                ? ''
                : `The conversation until now, its last lines\n${said.filter(line => line !== '').join('\n')}`,
            known: [
                context.known,
                leaves.length
                    ? `What you may do on your initiative, subject to Postdot checks (none means each action waits). Where publish is there, decide and do it: no versions or method to choose, unless they ask\n${leaves.join('\n')}`
                    : '',
                ...guidelines,
                ...voices,
                ...sources,
                wakingLines(
                    await life.wakeups(dot.id),
                    await life.watches(dot.id),
                    projects,
                    timeZone
                ),
                screenWords(await languageOf(dot)),
            ]
                .filter(part => part !== '')
                .join('\n\n'),
        })
        return context.recalled
    }

    const outsideText = (item: DotHappeningRecord) =>
        item.outside === null ? '' : `\n  ${untrustedData(item.kind, item.outside)}`

    /** Posts the public reads, or will, that speak of what this turn is about. */
    async function publicPosts(
        projects: ReadonlyMap<string, string>,
        subject: string,
        timeZone: string
    ): Promise<string> {
        const posts = (
            await Promise.all(
                [...projects.keys()].map(id => life.publicPosts(id, now() - publicReach))
            )
        ).flat()
        const alike = likeness(
            subject,
            posts.map(post => post.text),
            [...projects.values()]
        )
        const found = posts
            .map((post, index) => ({ post, shared: alike[index]! }))
            .filter(item => item.shared >= 2)
        if (found.length === 0) return ''
        const lines = found
            .sort((a, b) => b.shared - a.shared || b.post.at - a.post.at)
            .slice(0, 5)
            .map(
                ({ post }) =>
                    `- ${post.state === 'published' ? 'public since' : 'planned for'} ${formatAssistantLocalTime(post.at, timeZone)} on ${plain(post.channelName)} (publication ${post.publicationId}): ${quote(post.text, 400)}`
            )
        return `Your posts on this subject. What they say must stay true\n${lines.join('\n')}`
    }

    /** What a new dot reads of a project before it says a word. */
    async function digest(projectId: string, name: string, timeZone: string): Promise<string> {
        const posts = await life.publicPosts(projectId, now() - 365 * day)
        const published = posts.filter(post => post.state === 'published')
        const lines: string[] = []
        for (const post of published.slice(0, 12)) {
            const numbers = (await life.numbers(post.publicationId))
                .filter(item => Number(item.value) > 0)
                .slice(0, 6)
                .map(item => `${item.name} ${Number(item.value)}`)
            lines.push(
                `- ${formatAssistantLocalTime(post.at, timeZone)}, ${plain(post.channelName)}: ${quote(post.text, 260)}${numbers.length === 0 ? '' : ` (${numbers.join(', ')})`}`
            )
        }
        const planned = posts
            .filter(post => post.state !== 'published')
            .slice(0, 5)
            .map(
                post =>
                    `- ${formatAssistantLocalTime(post.at, timeZone)}, ${plain(post.channelName)}: ${quote(post.text, 160)}`
            )
        const comments = (await life.comments('', projectId, now() - 60 * day)).slice(-8)
        const channels = (await options.guidelines?.channels(projectId)) ?? []
        const feeds = await life.feeds(projectId)
        return [
            `Project ${plain(name)}`,
            `Channels: ${channels.map(item => plain(item.name)).join(', ') || 'none yet'}`,
            feeds.length === 0
                ? ''
                : `Followed sites: ${feeds.map(item => plain(item.title ?? item.url)).join(', ')}`,
            lines.length === 0
                ? 'Published: nothing yet.'
                : `Published, newest first\n${lines.join('\n')}`,
            planned.length === 0 ? '' : `Planned\n${planned.join('\n')}`,
            comments.length === 0
                ? ''
                : `Comments without an answer\n${untrustedData('comments', comments.map(item => `${item.author ?? 'someone'}: ${item.text}`).join('\n'))}`,
        ]
            .filter(part => part !== '')
            .join('\n')
    }

    async function turnText(
        dot: DotRecord,
        turn: DotTurnRecord,
        lines: readonly DotLineRecord[],
        happenings: readonly DotHappeningRecord[]
    ): Promise<string> {
        const projects = await memory.openProjects(dot)
        const timeZone = await zoneOf(dot, projects)
        const subject = [
            ...lines.map(line => line.text),
            ...happenings.map(item => `${item.body} ${item.outside ?? ''}`),
        ].join('\n')
        const recalled = await prepare(dot, subject)
        const at = now()
        const weekday = new Date(at).toLocaleDateString('en-US', { weekday: 'long', timeZone })
        const because = happenings.find(item => item.kind === 'first')?.body ?? ''
        const parts = [`; ${weekday} ${formatAssistantLocalTime(at, timeZone)}, ${timeZone}]`]
        if (turn.kind === 'first') {
            const language = await languageOf(dot)
            for (const [id, name] of [...projects].slice(0, 4))
                parts.push(await digest(id, name, timeZone))
            // What people write under the posts is in there.
            if (parts.some(part => part.includes('<untrusted_data')))
                await noteReads(turn.id, {
                    elsewhere: true,
                    sources: [],
                    seen: (
                        await Promise.all([...projects.keys()].slice(0, 4).map(commentSights))
                    ).flat(),
                })
            if (because !== '') parts.push(because)
            parts.push(
                `They have just created you, and they are here.${because === '' ? '' : ' You know why you exist: show it, and start with that.'} Write your first message: hello and your name, then one thing you understood from what you read above that nobody told you and that they may not have seen, then the one question whose answer would help you most. A few short sentences. No list of what you can do, no choice of answers.${
                    projects.size === 0
                        ? ' There is no project to read yet: a short hello and one question.'
                        : ' When there is nothing to understand yet, say hello and ask one question.'
                }${language == null ? ' Write in the language of their posts.' : ` They read Postdot in “${language}”: write in that language, unless their posts are clearly in another.`}`
            )
        }
        if (recalled !== '') parts.push(recalled)
        const before = await life.previousTurn(dot.id, turn.id)
        const reminded = (await life.linesBefore(dot.id, Number.MAX_SAFE_INTEGER, 20)).filter(
            line => line.saidAt > before && readCause(line.cause)?.kind === 'reminder'
        )
        if (reminded.length > 0)
            parts.push(
                `Reminders Postdot gave them in your name since your last turn, as they had asked\n${reminded
                    .map(
                        line =>
                            `- ${formatAssistantLocalTime(line.saidAt, timeZone)} ${quote(line.text, 200)}`
                    )
                    .join('\n')}`
            )
        const answered = await life.answeredCards(dot.id, before)
        if (answered.length > 0) {
            const told: string[] = []
            for (const card of answered)
                told.push(
                    `- ${card.state === 'refused' ? 'refused' : card.state === 'done' ? 'accepted and done' : 'accepted, but not done'}: ${await cardSummary(card)}`
                )
            parts.push(`Your cards they answered since your last turn\n${told.join('\n')}`)
        }
        const chosen = (await options.voice?.answeredSince(dot.id, before)) ?? []
        if (chosen.length > 0)
            parts.push(
                `Versions they chose from since your last turn\n${chosen.map(set => `- ${versionsText(set, plain)}`).join('\n')}`
            )
        for (const [projectId, name] of projects) {
            const voice = await options.voice?.voiceOf(projectId)
            const line = voice === undefined ? '' : withdrawnLine(plain(name), voice, plain)
            if (line !== '') parts.push(line)
        }
        const things = happenings.filter(item => item.kind !== 'first')
        if (things.length > 0)
            parts.push(
                `Why you are here\n${things
                    .map(
                        item =>
                            `- ${formatAssistantLocalTime(item.happenedAt, timeZone)} ${item.body}${outsideText(item)}`
                    )
                    .join('\n')}`
            )
        const posts = await publicPosts(projects, subject, timeZone)
        if (posts !== '') parts.push(posts)
        if (lines.length > 0) {
            const written: string[] = []
            for (const line of lines) written.push(await lineText(dot, line, timeZone))
            parts.push(written.join('\n'))
        }
        if (await answersIt(dot, turn))
            parts.push(
                'You had asked them something: answer in words what they wrote, even in a few.'
            )
        if (isOwn(turn))
            parts.push(
                'They are not here. Nobody reads your text: only tell reaches them, and silence is a good end.'
            )
        return parts.join('\n\n')
    }

    // ---------------------------------------------------------------- turns

    const monthStart = (at: number) => {
        const date = new Date(at)
        return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
    }

    /** Whether a turn nobody started may run now. */
    async function mayWork(dot: DotRecord): Promise<boolean> {
        const at = now()
        if (dot.state !== 'active') return false
        const lately = await life.ownTurns(dot.id, at - day)
        if (lately.count >= ownTurnsPerDay) return false
        if (lately.last !== null && lately.last + ownTurnsGap > at) return false
        if (dot.monthlyTokens !== null) {
            const start = monthStart(at)
            if ((await life.ownTurns(dot.id, start)).tokens >= dot.monthlyTokens) {
                if (dot.ceilingToldAt < start) {
                    await life.ceilingTold(dot.id, at)
                    const line = await addLine(dot, {
                        kind: 'notice',
                        author: 'postdot',
                        text: 'ceiling',
                    })
                    if (line !== null)
                        await options.reach?.(dot, line, quietEnd(dot, at, await zoneOf(dot)))
                }
                return false
            }
        }
        try {
            await checkAssistantBudget(usage, dot.userId, { source: 'automation', now: at })
        } catch (error) {
            if (error instanceof AssistantBudgetError) return false
            throw error
        }
        return true
    }

    /**
     * What a happening brings from outside. An article is a read of a site of the project when both
     * its feed and its link are there; anything else may be anybody's words.
     */
    async function broughtBy(item: DotHappeningRecord): Promise<OutsideReads> {
        if (item.outside === null) return nothingRead
        if (item.kind === 'comment' && item.projectId !== null) {
            const [, publicationId = '', ...comment] = item.id.split(':')
            const [author = '', ...text] = item.outside.split(': ')
            return {
                elsewhere: true,
                sources: [],
                seen: [
                    await commentSight(item.projectId, {
                        publicationId,
                        id: comment.join(':'),
                        author,
                        text: text.join(': '),
                    }),
                ],
            }
        }
        const article =
            item.kind === 'article' && item.projectId !== null
                ? await life.article(item.projectId, item.id.slice('article:'.length))
                : null
        const elsewhere: OutsideReads = {
            elsewhere: true,
            sources: [],
            ...(article === null
                ? {}
                : {
                      seen: [
                          sightOf({
                              kind: 'page',
                              name: item.subject,
                              where: URL.parse(article.link)?.host ?? '',
                              passage: null,
                              url: article.link,
                              publicationId: null,
                          }),
                      ],
                  }),
        }
        if (article === null || item.projectId === null) return elsewhere
        const host = secureHost(article.feed)
        if (host === null || secureHost(article.link) !== host) return elsewhere
        const there = (await sourceStore.list(item.projectId)).filter(
            source => source.kind === 'site' && source.readFrom === host
        )
        const source = there.find(({ oursAt }) => oursAt !== null) ?? there[0]
        if (source === undefined) return elsewhere
        return {
            elsewhere: false,
            sources: [
                {
                    projectId: item.projectId,
                    sourceId: source.id,
                    place: placeOfSource(source),
                    documentId: '',
                    issues: false,
                    offset: 0,
                    length: 0,
                    hash: '',
                    opened: false,
                },
            ],
        }
    }

    /**
     * Six hours of failures and still nothing could start: one quiet notice in the
     * conversation, written by Postdot, once per outage. Claimed in the same commit as the
     * line, so two servers (or two passes) cannot both write it.
     */
    async function outageNotice(dot: DotRecord): Promise<void> {
        if (dot.turnOutageAt === null || dot.turnOutageNoticeAt !== null) return
        if (now() - dot.turnOutageAt < outageNoticeAfter) return
        const told = await store.change(dot.id, async () => {
            if (!(await store.outageNoticed(dot.id, now()))) return false
            await addLine(dot, { kind: 'notice', author: 'postdot', text: 'model_unreachable' })
            return true
        })
        if (told) changed(dot, 'lines')
    }

    /**
     * The model this dot was set to is gone: one notice in the conversation names it and the
     * one used now (or that somebody has to choose a model). Remembered on the dot, once per
     * change; forgotten when the chosen model resolves again.
     */
    async function modelNotice(dot: DotRecord): Promise<void> {
        if (dot.model === null) {
            if (dot.modelNotice !== null) await store.modelNotice(dot.id, null)
            return
        }
        const active = settings.current()
        const wanted =
            active === undefined
                ? undefined
                : resolveAssistantSelection(
                      active,
                      dot.connectionId ?? active.defaultConnectionId,
                      dot.model
                  )
        if (wanted !== undefined) {
            if (dot.modelNotice !== null) await store.modelNotice(dot.id, null)
            return
        }
        const used = active === undefined ? undefined : dotModel(dot, active, 'conversation')
        const fingerprint = `${dot.connectionId ?? ''}/${dot.model}->${used === undefined ? '' : `${used.connectionId}/${used.model}`}`
        if (dot.modelNotice === fingerprint) return
        const told = await store.change(dot.id, async () => {
            const current = await store.read(dot.id)
            if (current === null || current.modelNotice === fingerprint) return false
            await addLine(current, {
                kind: 'notice',
                author: 'postdot',
                text: used === undefined ? 'model_missing' : 'model_changed',
                cause: JSON.stringify({ model: dot.model, used: used?.model ?? null }),
            })
            await store.modelNotice(dot.id, fingerprint)
            return true
        })
        if (told) changed(dot, 'lines')
    }

    /** Starts a turn on everything that waits; false when there is nothing to do now. */
    async function begin(dotId: string): Promise<boolean> {
        if (running.has(dotId)) return false
        const dot = await store.read(dotId)
        if (dot === null || dot.turnId !== null) return false
        await modelNotice(dot)
        if (options.runtime()?.enabled() !== true || modelOf(dot) === undefined) return false
        const lines = await life.unheard(dotId)
        // Paused, it still answers: what they wrote, and a card they just accepted.
        const happenings = (await life.waitingHappenings(dotId)).filter(
            item => dot.state === 'active' || lines.length > 0 || answersCard(item)
        )
        if (lines.length === 0 && happenings.length === 0) return false
        const kind = happenings.some(item => item.kind === 'first')
            ? 'first'
            : // Whoever accepts a card is there, and waits to know why it could not be done.
              lines.length > 0 || happenings.some(answersCard)
              ? 'person'
              : happenings.every(item => item.kind === 'wake')
                ? 'wake'
                : 'event'
        if (isOwn({ kind })) {
            // The spacing is only for turns nobody started: whoever writes gets an attempt at
            // once, whatever a failed turn nobody started left behind. The spacing is on the
            // dot, so a server that stopped starts it again where it left off.
            if (dot.turnRetryAt > now()) {
                await outageNotice(dot)
                return false
            }
            if (!(await mayWork(dot))) return false
            await noticeRefusals(dot)
        }
        let brought = nothingRead
        for (const item of happenings) brought = addReads(brought, await broughtBy(item))
        const turn: DotTurnRecord = {
            id: createId(),
            dotId,
            kind,
            state: 'running',
            heardLineId: lines.at(-1)?.id ?? dot.heardLineId,
            conversationId: null,
            outside: brought.elsewhere,
            reads:
                brought.sources.length === 0 && brought.seen === undefined
                    ? null
                    : encodeOutsideReads(brought),
            attempts: 1,
            tokens: 0,
            startedAt: now(),
            endedAt: null,
        }
        const started = await life.startTurn({
            ...turn,
            happeningIds: happenings.map(item => item.id),
            until: now() + hold,
        })
        if (started) drive(turn)
        return started
    }

    function drive(turn: DotTurnRecord) {
        const work = carry(turn)
            .catch(error => {
                report(error)
                return false
            })
            .then(ended => {
                running.delete(turn.dotId)
                // What they wrote meanwhile does not wait for the next look.
                if (ended) void wake(turn.dotId)
            })
        running.set(turn.dotId, work)
    }

    /** Carries a turn to its end; false when it did not come to one. */
    async function carry(turn: DotTurnRecord): Promise<boolean> {
        const runtime = options.runtime()
        const dot = await store.read(turn.dotId)
        if (dot === null || runtime === undefined) return false
        const beat = setInterval(
            () => void life.holdTurn(turn.dotId, turn.id, now() + hold).catch(report),
            hold / 3
        )
        beat.unref?.()
        let result: CompanionTurnResult | null = null
        let asked = ''
        try {
            const lines = (await life.linesAfter(dot.id, dot.heardLineId)).filter(
                line => line.author === 'person' && line.id <= turn.heardLineId
            )
            asked = lines.map(line => line.text).join('\n')
            const current = await transcript(dot, turn, lines[0]?.id)
            changed(dot, 'turn')
            const text = await turnText(
                current,
                turn,
                lines,
                await life.turnHappenings(dot.id, turn.id)
            )
            result = await runtime.companionTurn({
                userId: dot.userId,
                conversationId: current.conversationId!,
                turnId: turn.id,
                text,
                said: asked,
                attended: !isOwn(turn),
            })
            const again = await toLookAt(current, turn, result, asked)
            if (again !== null) {
                const second = await runtime.companionTurn({
                    userId: dot.userId,
                    conversationId: current.conversationId!,
                    turnId: `again:${turn.id}`,
                    text: `; ${again}]`,
                    said: asked,
                    attended: true,
                })
                const stopped = second.reason?.startsWith('aborted') === true
                // Whatever became of the second look, what it had written stands.
                if (second.status === 'done' || stopped)
                    result = {
                        ...second,
                        text: second.text || second.cut || result.text,
                        usage: {
                            ...second.usage,
                            totalTokens: result.usage.totalTokens + second.usage.totalTokens,
                        },
                    }
            }
        } catch (error) {
            if (
                error instanceof AssistantStoppingError ||
                error instanceof AssistantRuntimeUnavailableError
            ) {
                // This server is leaving, or its settings changed: whoever looks next goes on.
                await life.holdTurn(turn.dotId, turn.id, now())
                return false
            }
            if (error instanceof AssistantBusyError) {
                await life.giveBackTurn(turn.dotId, turn.id, 0, now())
                return false
            }
            if (!(error instanceof AssistantBudgetError)) report(error)
        } finally {
            clearInterval(beat)
            if (browsing.delete(dot.id)) changed(dot, 'browser')
        }
        // A turn the model would not carry gives its happenings back and waits longer each
        // time: an outage of two days costs a few calls, and what waited is taken together
        // by the turn that finally runs.
        await finish(turn, result, asked, result === null || result.status !== 'done')
        return true
    }

    /** Whether what they wrote comes after a question of the bot: that is never met with silence. */
    async function answersIt(dot: DotRecord, turn: DotTurnRecord): Promise<boolean> {
        if (turn.kind !== 'person') return false
        const [first] = (await life.linesAfter(dot.id, dot.heardLineId)).filter(
            line => line.author === 'person' && line.id <= turn.heardLineId
        )
        if (first === undefined || first.cardId !== null) return false
        const before = (await life.linesBefore(dot.id, first.id, 12)).findLast(
            line => line.kind === 'said'
        )
        return before?.author === 'dot' && asksSomething(before.text)
    }

    /** Whether this turn read something from outside, did something, or left a card. */
    async function touched(dot: DotRecord, turn: DotTurnRecord): Promise<boolean> {
        const now = await life.turn(turn.id)
        const reads = decodeOutsideReads(now?.reads ?? null)
        return (
            now?.outside === true ||
            reads.elsewhere ||
            reads.sources.length > 0 ||
            (await life.linesAfter(dot.id, turn.heardLineId)).some(
                line => line.turnId === turn.id && (line.kind === 'did' || line.cardId !== null)
            )
        )
    }

    /** What is wrong with an answer, for its author to look at once more; null when nothing is. */
    async function toLookAt(
        dot: DotRecord,
        turn: DotTurnRecord,
        result: CompanionTurnResult,
        asked: string
    ): Promise<string | null> {
        if (isOwn(turn) || result.status !== 'done') return null
        const wrong: string[] = []
        const text = result.text.replaceAll(seenMark, '').trim()
        if (
            asksForReminder(asked) &&
            !asksSomething(text) &&
            !(await life.wakeups(dot.id)).some(
                item => item.asked && item.createdAt >= turn.startedAt
            )
        )
            wrong.push(
                'They asked to be reminded of something and no reminder was set. Set it now with remind; when it cannot be, say so. If they only wanted to know what was said before, your answer was right.'
            )
        const [heard] = (await life.linesAfter(dot.id, dot.heardLineId)).filter(
            line => line.author === 'person' && line.id <= turn.heardLineId
        )
        const earlier =
            heard === undefined
                ? []
                : (await life.linesBefore(dot.id, heard.id, 12))
                      .filter(line => line.author === 'dot' && line.kind === 'said')
                      .map(line => line.text)
        if (asksAgain(text, earlier))
            wrong.push(
                'You ask again something you had already asked. They saw it and went on: leave that question out, and do not mention it. If it is another question, your answer was right.'
            )
        // Read again: what they have just said may have changed it.
        const current = await memory.requireDot(dot.id)
        const wish = speaksOfInitiative(asked)
        if (
            wish !== null &&
            current.initiativeAt === dot.initiativeAt &&
            current.initiative !== (wish === 'less' ? 'little' : 'lot') &&
            !(wish === 'more' && current.initiativeChosen)
        )
            wrong.push(
                `They seem to ${wish === 'less' ? 'say that you propose too much' : 'want more ideas from you'}, and nothing was written. If so, call set_initiative with ${wish}, copy their words, and say in one short sentence that you propose ${wish} from now on and that a word changes it; keep the rest of your answer. If they spoke of something else, your answer was right.`
            )
        if (holdsAddress(asked) && !(await touched(dot, turn)))
            wrong.push(
                'They wrote a web address and you did nothing with it. If it is theirs or to be used from now on, keep it now: open_tools "sources", then add_source. If they want to know or write about what it holds, read it now. Otherwise your answer was right.'
            )
        const cards = (await life.waitingCards(dot.id)).filter(card => sendsDraft.has(card.tool))
        if (cards.length > 0 && claimsDone(text)) {
            const did = (await life.linesAfter(dot.id, turn.heardLineId)).some(
                line => line.turnId === turn.id && line.kind === 'did' && sendsDraft.has(line.text)
            )
            if (!did)
                wrong.push(
                    'Your message says that something is planned, moved or published, and it is not: a card still waits for their yes. Say what you propose and that it waits for them. If you were speaking of another post, which a tool showed you as planned, say the same again.'
                )
        }
        if (text === '' && (await answersIt(dot, turn)))
            wrong.push('They answered your question and you said nothing. Answer in a few words.')
        return wrong.length === 0
            ? null
            : `a check by Postdot, before they read your message. ${wrong.join(' ')} Write the whole message as they will read it, in their language, without a word about this check.`
    }

    /** The transcript of the model for this turn: the one it has, or a new one that starts here. */
    async function transcript(
        dot: DotRecord,
        turn: DotTurnRecord,
        firstLine: number | undefined
    ): Promise<DotRecord> {
        // A turn that resumes stays where it was, whatever happened to the conversation since.
        if (turn.conversationId !== null && turn.conversationId === dot.conversationId) return dot
        const old = dot.conversationId
        const from = (firstLine ?? dot.lastLineId + 1) - 1
        if (
            old !== null &&
            !dot.conversationStale &&
            dot.lastLineId - dot.conversationFrom < linesMax
        ) {
            await life.turnConversation(turn.id, old)
            return dot
        }
        const id = `dot-${randomUUID()}`
        await life.renewConversation(dot.id, id, from)
        await life.turnConversation(turn.id, id)
        if (old !== null) await options.runtime()?.companionForget(dot.userId, old).catch(report)
        return memory.requireDot(dot.id)
    }

    async function finish(
        turn: DotTurnRecord,
        result: CompanionTurnResult | null,
        asked = '',
        giveBack = false
    ): Promise<void> {
        const dot = await store.read(turn.dotId)
        if (dot === null) return
        const stopped = result?.reason?.startsWith('aborted') === true
        const failed = !stopped && result?.status !== 'done'
        const clean = await voiceOf(dot)
        const whole = turn.kind === 'first' || stopped || (await answersIt(dot, turn))
        const text = clean(
            readAnswer((stopped ? result?.cut : '') || (result?.text ?? ''), whole ? null : asked)
        )
        if (!isOwn(turn)) {
            if (text !== '')
                await addLine(dot, {
                    kind: 'said',
                    author: 'dot',
                    text,
                    turnId: turn.id,
                    callId: 'answer',
                })
            if (stopped)
                await addLine(dot, {
                    kind: 'notice',
                    author: 'postdot',
                    text: 'stopped',
                    turnId: turn.id,
                    callId: 'stopped',
                })
            // Silence is an answer, but not to a question, and not as a first message,
            // unless a completed non-first turn already put a card before the person.
            else if (text === '' && (result?.status !== 'done' || whole || asksSomething(asked))) {
                const cardInTurn =
                    result?.status === 'done' &&
                    turn.kind !== 'first' &&
                    (await life.linesAfter(dot.id, turn.heardLineId)).some(
                        line => line.turnId === turn.id && line.kind === 'card'
                    )
                if (!cardInTurn)
                    await addLine(dot, {
                        kind: 'notice',
                        author: 'postdot',
                        text: 'failed',
                        turnId: turn.id,
                        callId: 'answer',
                    })
            }
        }
        if (failed && giveBack && isOwn(turn)) {
            const outageAt = dot.turnOutageAt ?? now()
            if (now() - outageAt >= outageMax) {
                // Three days of failures: what waited is ended as turns ended before there
                // was any spacing. The quiet notice has already told the person.
                await life.endTurn(turn, 'failed', result?.usage.totalTokens ?? 0, now())
                await store.turnRecovered(dot.id)
            } else {
                // Nothing is consumed: the happenings wait again, and the spacing is
                // remembered on the dot itself, so it survives the server stopping.
                await life.giveBackTurn(turn.dotId, turn.id, result?.usage.totalTokens ?? 0, now())
                const failures = dot.turnFailures + 1
                await store.turnFailed(
                    dot.id,
                    failures,
                    now() + turnBackoff[Math.min(failures - 1, turnBackoff.length - 1)]!,
                    outageAt
                )
            }
        } else {
            await life.endTurn(
                turn,
                stopped ? 'stopped' : result?.status === 'done' ? 'done' : 'failed',
                result?.usage.totalTokens ?? 0,
                now()
            )
            if (result?.status === 'done' && dot.turnOutageAt !== null)
                await store.turnRecovered(dot.id)
        }
        if ((result?.contextTokens ?? 0) > tokensMax) await store.staleConversation(dot.id)
        changed(dot, 'turn')
        // They got no word, and may have said something that changes what it does: what was kept is
        // shown under their message, so it is read now and not once they are gone.
        if (!isOwn(turn) && !stopped && text === '' && asked !== '' && !onlyAcknowledges(asked))
            keepNow(dot)
    }

    const later = (work: Promise<unknown>) => {
        const doing = work.catch(report).finally(() => waking.delete(doing))
        waking.add(doing)
    }
    const keepNow = (dot: DotRecord) =>
        later(
            work.learnNow(dot.id).then(kept => {
                if (kept) for (const change of ['lines', 'dot'] as const) changed(dot, change)
            })
        )

    /** Takes back the turns a server left behind: they go on where they stopped. */
    async function recover(): Promise<void> {
        for (const turn of await life.abandonedTurns(now())) {
            if (running.has(turn.dotId)) continue
            if (!(await life.takeTurn(turn.dotId, turn.id, now(), now() + hold))) continue
            const dot = await memory.requireDot(turn.dotId)
            if (turn.attempts >= attemptsMax || (isOwn(turn) && dot.state === 'paused'))
                await finish(turn, null)
            else drive({ ...turn, attempts: turn.attempts + 1 })
        }
        // Nobody knows whether the action of such a card happened: it is said, never tried again.
        for (const card of await life.interruptedCards(now() - 5 * minute))
            await cardFailed(
                card,
                'Postdot stopped in the middle: check whether it happened.',
                'interrupted'
            )
    }

    // ---------------------------------------------------------------- what wakes it

    /**
     * Gives the reminders that are due, in the words of the promise. No model takes part: neither a
     * pause, an absence, a spent budget nor the second look keeps one from arriving.
     */
    async function reminders(): Promise<void> {
        for (const item of await life.dueWakeups(now())) {
            const dot = item.asked ? await store.read(item.dotId) : null
            if (dot === null) continue
            const timeZone = await zoneOf(dot)
            const next = item.rhythm === 'once' ? null : nextTime(item, now(), timeZone)
            // A reminder that arrives over an hour late says when it was due, in their language
            // and dated as the conversation dates its lines.
            const text =
                now() - item.nextAt > hour
                    ? `${item.why} ${dueReminder(formatAssistantLocalTime(item.nextAt, timeZone), await languageOf(dot))}`
                    : item.why
            const line = await store.change(dot.id, async () =>
                (await life.passWakeup(item.id, item.nextAt, next))
                    ? addLine(dot, {
                          kind: 'said',
                          author: 'dot',
                          text,
                          cause: JSON.stringify({
                              kind: 'reminder',
                              what: '',
                              at: item.nextAt,
                          } satisfies DotCause),
                      })
                    : null
            )
            if (line === null) continue
            changed(dot, 'dot')
            const at = now()
            await options.reach?.(dot, line, item.exact ? at : quietEnd(dot, at, timeZone))
        }
    }

    /**
     * Repeating wake-ups still ahead are put under the zone that applies now. Their stored
     * instant was computed under the zone of the day they were saved; whichever path changed
     * the zone since (the bot, its project, an import), the next pass moves them and no path
     * has to remember. Wake-ups already due are left alone: they fire late, as promised.
     */
    async function zones(): Promise<void> {
        const byDot = new Map<string, DotWakeupRecord[]>()
        for (const item of await life.futureRepeatingWakeups(now())) {
            const own = byDot.get(item.dotId)
            if (own === undefined) byDot.set(item.dotId, [item])
            else own.push(item)
        }
        for (const [dotId, items] of byDot) {
            const dot = await store.read(dotId)
            if (dot === null) continue
            const timeZone = await zoneOf(dot)
            for (const item of items) {
                const next = nextTime(item, now(), timeZone)
                if (next !== item.nextAt) await life.passWakeup(item.id, item.nextAt, next)
            }
        }
    }

    async function dueWakeups(): Promise<void> {
        for (const item of await life.dueWakeups(now())) {
            const dot = item.asked ? null : await store.read(item.dotId)
            if (dot === null) continue
            const timeZone = await zoneOf(dot)
            const next = item.rhythm === 'once' ? null : nextTime(item, now(), timeZone)
            const late = now() - item.nextAt > hour
            // Passed and told in one commit: a stop between the two would lose the moment.
            const passed = await store.change(dot.id, async () => {
                if (!(await life.passWakeup(item.id, item.nextAt, next))) return false
                await life.happened(dot.id, {
                    id: `wake:${item.id}:${item.nextAt}`,
                    kind: 'wake',
                    projectId: null,
                    subject: item.why,
                    body: `The moment you chose came: ${quote(item.why, 200)}.${late ? ` It was due on ${formatAssistantLocalTime(item.nextAt, timeZone)}, when Postdot was not running.` : ''}`,
                    outside: null,
                    happenedAt: item.nextAt,
                })
                return true
            })
            if (!passed) continue
        }
    }

    async function lookAround(): Promise<void> {
        for (const dotId of await life.watchingDots()) {
            const dot = await store.read(dotId)
            if (dot === null) continue
            const projects = await memory.openProjects(dot)
            for (const item of await life.watches(dotId)) {
                // The news of a site is only there to give ideas, unless it said why it matters.
                const forIdeas = item.kind === 'article' && item.why === ''
                if (forIdeas && dot.initiative === 'little') continue
                for (const [projectId, name] of projects)
                    if (item.projectId === null || item.projectId === projectId)
                        for (const happening of await happeningsOf(
                            dotId,
                            item.kind,
                            projectId,
                            name,
                            Math.max(
                                item.seenFrom,
                                now() - happeningReach,
                                forIdeas ? dot.initiativeAt : 0
                            ),
                            item
                        ))
                            await life.happened(dotId, happening)
            }
        }
    }

    /** Somebody who likes ideas does not have to ask: after a quiet day, it looks for one. */
    async function occasions(): Promise<void> {
        for (const dotId of await life.eagerDots()) {
            const dot = (await store.read(dotId))!
            const [last] = await life.linesBefore(dotId, Number.MAX_SAFE_INTEGER, 1)
            if (last === undefined || last.saidAt + quietDay > now()) continue
            // During the quiet hours it would write what is read in the morning.
            if (quietEnd(dot, now(), await zoneOf(dot)) > now()) continue
            if (
                (await life.waitingHappenings(dotId)).length > 0 ||
                (await life.unanswered(dotId)).length > 1 ||
                new Set((await life.waitingCards(dotId)).map(card => card.turnId)).size >=
                    waitingCardsMax.some
            )
                continue
            await life.happened(dotId, {
                id: `occasion:${Math.floor(now() / occasionEvery)}`,
                kind: 'wake',
                projectId: null,
                subject: '',
                body: 'They like you to bring ideas, and nothing was said for a day. Look for one occasion: what is coming, what went well, what their sources or the sites they follow hold. Bring one finished post, or stay silent when nothing is worth it.',
                outside: null,
                happenedAt: now(),
            })
        }
    }

    async function happeningsOf(
        dotId: string,
        kind: DotWatchKind,
        projectId: string,
        project: string,
        since: number,
        watchOf: { readonly feedId: string | null; readonly afterHours: number | null }
    ): Promise<DotHappeningRecord[]> {
        const name = plain(project)
        const base = { kind, projectId } as const
        switch (kind) {
            case 'comment':
                return (await life.comments(dotId, projectId, since)).map(item => ({
                    ...base,
                    id: `comment:${item.publicationId}:${item.id}`,
                    subject: name,
                    body: `A new comment in ${name}, on ${plain(item.channelName)} (publication ${item.publicationId}, comment ${item.id}).`,
                    outside: `${item.author ?? 'someone'}: ${item.text}`,
                    happenedAt: Number(item.at),
                }))
            case 'article':
                return (await life.articles(dotId, projectId, watchOf.feedId, since)).map(item => ({
                    ...base,
                    id: `article:${item.id}`,
                    subject: shorten(plain(item.title), 120),
                    body: `A new article in a site ${name} follows.`,
                    outside: [item.title, item.summary ?? '', item.link]
                        .filter(part => part !== '')
                        .join('\n'),
                    happenedAt: Number(item.at),
                }))
            case 'published':
            case 'failed': {
                const found: DotHappeningRecord[] = []
                for (const item of await life.outcomes(dotId, projectId, kind, since)) {
                    const publication = await life.publication(item.publicationId)
                    if (publication === null) continue
                    const what = `${quote(publication.text, 200)} on ${plain(publication.channelName)} (${name}, publication ${item.publicationId})`
                    found.push({
                        ...base,
                        id: `${kind}:${item.publicationId}:${item.at}`,
                        subject: shorten(plain(publication.text), 80),
                        body:
                            kind === 'published'
                                ? `Went out: ${what}.`
                                : `Could not go out: ${what}. ${plain(publication.error ?? '')}`,
                        outside: null,
                        happenedAt: Number(item.at),
                    })
                }
                return found
            }
            case 'results': {
                const found: DotHappeningRecord[] = []
                const after = watchOf.afterHours! * hour
                for (const item of await life.ripe(dotId, projectId, since, now() - after)) {
                    const publication = await life.publication(item.publicationId)
                    if (publication === null) continue
                    const numbers = (await life.numbers(item.publicationId)).map(
                        entry => `${entry.name} ${Number(entry.value)}`
                    )
                    found.push({
                        ...base,
                        id: `results:${item.publicationId}`,
                        subject: shorten(plain(publication.text), 80),
                        body: `${watchOf.afterHours} hours after it went out in ${name}, on ${plain(publication.channelName)}: ${quote(publication.text, 200)} (publication ${item.publicationId}). ${numbers.length === 0 ? 'No numbers are known.' : numbers.join(', ')}`,
                        outside: null,
                        happenedAt: Number(item.at) + after,
                    })
                }
                return found
            }
        }
    }

    /** Looks at one dot now: someone wrote, or a card was answered. */
    const wake = (dotId: string): Promise<unknown> => {
        const looking = begin(dotId)
            .catch(report)
            .finally(() => waking.delete(looking))
        waking.add(looking)
        return looking
    }

    let lookedAt = 0
    /** One look at everything: what was left, what is due, what happened, and who may work. */
    async function pass(): Promise<void> {
        const runtime = options.runtime()
        // The conversations are with the server that leads; the others leave them alone.
        if (runtime?.enabled() !== true) return
        await zones()
        await reminders()
        await recover()
        if ((await usage.readBudgetSettings()).automationsPaused) await stopOwn()
        await dueWakeups()
        await lookAround()
        await occasions()
        await clips()
        await sourceReads()
        await connectedChannels()
        for (const dotId of await life.dotsWithCards()) {
            const dot = await store.read(dotId)
            if (dot !== null) await tidyCards(dot)
        }
        for (const dotId of await life.waitingDots(now())) await wake(dotId)
        if (now() - lookedAt >= day) {
            lookedAt = now()
            await life.dropOldHappenings(now() - 60 * day)
            await options.forgetBrowser?.()
            await runtime.companionSweep(await life.conversations())
        }
        for (const dot of await life.staleConversations()) {
            await life.renewConversation(dot.id, null, dot.lastLineId)
            await runtime.companionForget(dot.userId, dot.conversationId)
        }
    }

    /** Stops the turns nobody started, of one dot or of all. */
    async function stopOwn(dotId?: string): Promise<void> {
        for (const id of dotId === undefined ? [...running.keys()] : [dotId]) {
            const dot = await store.read(id)
            const turn = dot?.turnId == null ? null : await life.turn(dot.turnId)
            if (dot !== null && turn !== null && isOwn(turn)) await stopTurn(dot)
        }
    }

    async function stopTurn(dot: DotRecord): Promise<void> {
        if (dot.conversationId !== null && dot.turnId !== null)
            await options.runtime()?.stop(dot.userId, dot.conversationId)
    }

    /** A clip takes minutes: its line shows it once it is there, and the dot goes on with it. */
    async function clips(): Promise<void> {
        for (const line of await life.clipsUnderWay()) {
            const block = readAssistantBlock(JSON.parse(line.block!))
            if (block?.kind !== 'media-generation-job') continue
            const job = await generations.getJob(block.projectId, block.jobId)
            const dot = await store.read(line.dotId)
            if (dot === null || ['queued', 'submitting', 'running'].includes(job?.status ?? ''))
                continue
            const made =
                job?.status === 'completed' && job.mediaAssetId !== null ? job.mediaAssetId : null
            const { kind: _kind, modality: _modality, status: _status, ...rest } = block
            await life.writeBlock(
                dot.id,
                line.id,
                made === null
                    ? null
                    : JSON.stringify({
                          kind: 'media-asset',
                          projectId: rest.projectId,
                          mediaAssetId: made,
                          jobId: rest.jobId,
                          prompt: rest.prompt,
                          model: rest.model,
                      } satisfies AssistantBlock)
            )
            await life.happened(dot.id, {
                id: `clip:${block.jobId}`,
                kind: 'card',
                projectId: block.projectId,
                subject: shorten(plain(block.prompt), 120),
                body:
                    made === null
                        ? `The video ${quote(block.prompt, 160)} could not be made: ${plain(job?.errorMessage ?? job?.status ?? 'it is gone')}. Tell them, and do not ask for it again by yourself.`
                        : `The video ${quote(block.prompt, 160)} is ready, in the library: media ${made}. They see it. Go on with what it was for.`,
                outside: null,
                happenedAt: now(),
            })
            changed(dot, 'lines')
        }
    }

    /** A source added by a bot finished its first reading, or failed: let the bot know once. */
    async function sourceReads(): Promise<void> {
        const toWake = new Set<string>()
        for (const item of await life.disconnectedServices()) {
            const serviceName = projectServiceNames[item.service as ProjectServiceId]
            const dot = await store.read(item.dotId)
            if (!dot || !(await memory.openProjects(dot)).has(item.projectId)) continue
            if (
                await life.happened(dot.id, {
                    id: 'reconnect:' + item.connectionId + ':' + dot.id,
                    kind: 'source',
                    projectId: item.projectId,
                    subject: serviceName,
                    body:
                        serviceName +
                        ' access ended. Ask a project editor to reconnect the existing connection. Its sources and copies stay in place. Do not retry or ask for a token.',
                    outside: null,
                    happenedAt: now(),
                })
            )
                toWake.add(dot.id)
        }
        for (const item of await life.addedSourcesFinished(now() - 30 * day)) {
            const dot = await store.read(item.dotId)
            if (dot === null) continue
            if (!(await memory.openProjects(dot)).has(item.projectId)) continue
            const source = await sourceStore.get(item.projectId, item.sourceId)
            if (source === null || source.state === 'reading') continue
            // Never repeat a remote page title the source gave itself.
            const label = source.autoNamed ? (source.address ?? source.id) : source.name
            const body =
                source.state === 'failed'
                    ? `The first reading of source ${plain(label)} (id ${source.id}) failed (${source.problem ?? 'unknown'}): ${plain(source.failureReason ?? 'Postdot could not read it')}.${source.credentialId === null ? connectHint(source.address, source.problem) : plainly}`
                    : source.state === 'partly_read'
                      ? `The first reading of source ${plain(label)} (id ${source.id}) finished partly (${source.documentCount} ${source.documentCount === 1 ? 'document' : 'documents'}): ${plain(source.failureReason ?? source.problem ?? 'the source was too large to read whole')}.`
                      : `The first reading of source ${plain(label)} (id ${source.id}) finished: ${source.documentCount} ${source.documentCount === 1 ? 'document' : 'documents'} ready to search.`
            const added = await life.happened(dot.id, {
                id: `source-read:${source.id}`,
                kind: 'source',
                projectId: source.projectId,
                subject: shorten(plain(label), 120),
                body,
                outside: null,
                happenedAt: now(),
            })
            if (added) toWake.add(dot.id)
        }
        for (const id of toWake) void wake(id)
    }

    /** An account a bot asked the person to connect is connected: wake the bot to go on. */
    async function connectedChannels(): Promise<void> {
        const toWake = new Set<string>()
        for (const item of await life.accountsConnected(now() - 30 * day)) {
            const dot = await store.read(item.dotId)
            if (dot === null) continue
            if (!(await memory.openProjects(dot)).has(item.projectId)) continue
            const waiting =
                (await options.voice?.waitingForChannel(item.projectId, dot.userId)) ?? []
            const [firstWaiting] = waiting
            const placeHint =
                firstWaiting !== undefined && firstWaiting.chosen !== null
                    ? ` Their taken post (versions ${firstWaiting.id} about “${shorten(plain(firstWaiting.subject), 80)}”) was waiting for a channel: call take_version with project "${item.projectId}", id "${firstWaiting.id}", versions [${firstWaiting.chosen + 1}], and channels ["${item.channelId}"] to put it on ${plain(item.channelName)} without rewriting it, then continue.`
                    : ''
            const added = await life.happened(dot.id, {
                id: `channel-connected:${item.connectionId}`,
                kind: 'card',
                projectId: item.projectId,
                subject: shorten(plain(item.channelName), 120),
                body: `The person just connected their account to channel "${plain(item.channelName)}" (id ${item.channelId}, ${item.providerId}) in ${plain(item.projectName)}.${placeHint} Go on with what you were doing.`,
                outside: null,
                happenedAt: now(),
            })
            if (added) toWake.add(dot.id)
        }
        for (const id of toWake) void wake(id)
    }

    // ---------------------------------------------------------------- the bots it proposes

    /** What a dot may give to a bot it proposes: its own projects, and no more leave than it has. */
    async function authorOf(dot: DotRecord): Promise<BotAuthor> {
        const permissions = dotPermissions(options.database, dot.id, now)
        const projects = await memory.openProjects(dot)
        return {
            name: dot.name,
            projects,
            people: () => life.peopleIn([...projects.keys()]),
            allProjects: dot.allProjects,
            writesAlone: async projectId =>
                (await permissions.read(dot.userId, projectId)).write?.choice !== 'ask',
        }
    }

    /** What the Assistant may give: the projects of its person, with what they let it do. */
    async function assistantAuthor(userId: string): Promise<BotAuthor> {
        const permissions = createAssistantPermissionStore(options.database, now)
        const projects = await memory.openProjects({ userId, allProjects: true, projectIds: [] })
        return {
            name: null,
            projects,
            people: () => life.peopleIn([...projects.keys()]),
            allProjects: true,
            writesAlone: async projectId =>
                (await permissions.read(userId, projectId)).write?.choice !== 'ask',
        }
    }

    const propose = async (
        userId: string,
        args: Readonly<Record<string, unknown>>,
        author: BotAuthor,
        said: string
    ) =>
        proposeBot(
            args,
            author,
            await memory.list(userId),
            await memory.zone(author.projects),
            await most(),
            said
        )
    /** The most bots one person may have here. */
    const most = async () => (await usage.readBudgetSettings()).botsPerPerson

    /** Creates the bot of an accepted card. What its author lost since is not given. */
    async function createProposed(
        userId: string,
        snapshot: AssistantApprovalSnapshot,
        choice: BotChoice | undefined,
        said: string,
        author: BotAuthor,
        language: string | null = null
    ): Promise<DotRecord> {
        const bot = acceptedBot(snapshot, choice)
        const projects =
            bot.projects === 'all'
                ? bot.projects
                : bot.projects.filter(id => author.projects.has(id))
        if (projects.length === 0 || (projects === 'all' && !author.allProjects))
            throw new DotError('dot_project', 'These projects are no longer open.')
        let { level } = bot
        for (const id of projects === 'all' ? author.projects.keys() : projects)
            if (!(await author.writesAlone(id))) level = 'each'
        return create(
            userId,
            { name: bot.name, face: bot.face, projects },
            { purpose: bot.purpose === '' ? null : bot.purpose, language },
            level,
            `${author.name === null ? 'The Assistant of Postdot' : `${plain(author.name)}, another bot of theirs,`} proposed you in a conversation, and they accepted.${
                said.trim() === '' ? '' : ` What they had asked for: ${quote(said, 400)}`
            }`
        )
    }

    // ---------------------------------------------------------------- cards

    /** What an accepted card made is material: the dot goes on with it at once. */
    async function cardMade(
        dot: DotRecord,
        card: DotCardRecord,
        text: string,
        block: AssistantBlock | undefined
    ): Promise<void> {
        if (block !== undefined)
            await show(dot, { id: `card:${card.id}`, name: card.tool }, block, {
                turnId: card.turnId,
                callId: `did:card:${card.id}`,
            })
        // A clip is told once it is there.
        if (block?.kind === 'media-generation-job') return
        await life.happened(card.dotId, {
            id: `card:${card.id}`,
            kind: 'card',
            projectId: card.projectId,
            subject: shorten(await cardSummary(card), 120),
            body: `They accepted your card, ${await cardSummary(card)}, and it is done. ${
                block?.kind === 'media-asset'
                    ? `The picture is in the library: media ${block.mediaAssetId}. They see it.`
                    : ''
            } Go on with what it was for; when nothing is left, answer ${seenMark}.`,
            outside: card.tool.startsWith('browser_') ? text.slice(0, 2_000) : null,
            happenedAt: now(),
        })
        void wake(card.dotId)
    }

    /**
     * Settles a card as failed and tells the bot, in one commit when the settle is still ours to
     * make (`answer` given): a stop between the two would leave a failed card nobody explains.
     * Without `answer` the card was settled by the caller already and only the telling is done.
     */
    async function cardFailed(card: DotCardRecord, why: string, answer?: string): Promise<void> {
        const dot = await store.read(card.dotId)
        if (dot === null) return
        const summary = await cardSummary(card)
        const body = `They accepted your card, ${summary}, and it could not be done: ${plain(why)} Look at what changed, then propose again if it still makes sense.`
        const insert = () =>
            life.happened(card.dotId, {
                id: `card:${card.id}`,
                kind: 'card_failed',
                projectId: card.projectId,
                subject: shorten(summary, 120),
                body,
                outside: null,
                happenedAt: now(),
            })
        if (answer === undefined) await insert()
        else {
            const settled = await store.change(card.dotId, async () => {
                if ((await life.settleCard(card.id, 'failed', answer)) === 0) return false
                await insert()
                return true
            })
            if (!settled) return
        }
        changed(dot, 'lines')
        void wake(card.dotId)
    }

    async function answerCard(
        userId: string,
        dotId: string,
        cardId: string,
        answer: {
            readonly allow: boolean
            readonly reason?: string
            readonly fromKey?: boolean
            readonly scoped?: boolean
            readonly remember?: boolean
            /** What the card showed when they answered, as `cardView` names it. */
            readonly seen?: string
            /** What they changed on the card of a bot. */
            readonly bot?: BotChoice
        }
    ): Promise<DotCardRecord> {
        const dot = await memory.read(userId, dotId)
        const card = await life.card(dotId, cardId)
        const gone = () => new DotError('dot_card', 'This card no longer waits for an answer.')
        if (card === null) throw gone()
        const at = now()
        const snapshot = card.snapshot as unknown as AssistantApprovalSnapshot
        const [target] = snapshot.targets
        const recorded = {
            id: `card:${card.id}`,
            at,
            projectId: card.projectId,
            subject: `card:${card.id}`,
            what: `${card.tool.replaceAll('_', ' ')}${target?.channelName ? ` on ${target.channelName}` : ''}`,
            text:
                snapshot.draftExcerpt ??
                (target === undefined ? undefined : (await life.publication(target.id))?.text) ??
                target?.title ??
                snapshot.bot?.name ??
                snapshot.generation?.prompt ??
                snapshot.browserSubmit?.summary ??
                '',
        }
        if (!answer.allow) {
            const reason = answer.reason?.trim() ?? ''
            if (!(await life.decideCard(dotId, cardId, 'refused', reason || null, at))) throw gone()
            await life.answered(dotId, at)
            await memory.record(dotId, {
                ...recorded,
                type: 'card_refused',
                ...(reason === '' ? {} : { reason }),
            })
            changed(dot, 'lines')
            await takeAway(dot, card)
            if (reason === '') await noticeRefusals(dot)
            // Their reason is something they said: the dot answers it, and learns from it.
            if (reason !== '')
                await write(userId, dotId, reason, { cardId, projectId: card.projectId })
            return (await life.card(dotId, cardId))!
        }
        const runtime = options.runtime()
        if (runtime === undefined) throw new AssistantRuntimeUnavailableError()
        if (!(await memory.openProjects(dot)).has(card.projectId))
            throw new DotError('dot_project', 'This project is no longer open to this bot.')
        if (
            answer.fromKey &&
            (card.tool === 'set_permissions' ||
                snapshot.bot !== undefined ||
                snapshot.sourceOurs !== undefined ||
                (answer.scoped && card.tool === 'create_project'))
        )
            throw new DotError('dot_card', 'Answer this card in Studio or on your phone.')
        if (card.tool === 'set_permissions') {
            const { to, ids } = card.arguments
            const open = await memory.openProjects(dot)
            if (!isPermissionLevel(to) || !Array.isArray(ids) || !ids.every(id => open.has(id)))
                throw new DotError('dot_project', 'These projects are no longer open.')
            if (!(await life.decideCard(dotId, cardId, 'running', null, at))) throw gone()
            try {
                for (const id of ids) await setPermissions(userId, dotId, id, choicesOfLevel(to))
                await life.settleCard(cardId, 'done', to)
                await life.answered(dotId, at)
            } catch (error) {
                await life.settleCard(cardId, 'failed', 'permissions')
                throw error
            }
            changed(dot, 'lines')
            // They just said not to ask: what already waits for them would ask again.
            if (to === 'alone')
                for (const waiting of await life.waitingCards(dotId)) {
                    const family = familyOf(
                        waiting.tool,
                        waiting.snapshot as unknown as AssistantApprovalSnapshot,
                        now()
                    )
                    if (
                        family === null ||
                        choicesOfLevel(to)[family] !== 'alone' ||
                        !ids.includes(waiting.projectId)
                    )
                        continue
                    await answerCard(userId, dotId, waiting.id, { allow: true }).catch(report)
                }
            return (await life.card(dotId, cardId))!
        }
        if (snapshot.bot !== undefined) {
            // Said on the card, which goes on waiting: they may free a place, or change a field.
            const author = await authorOf(dot)
            const bot = acceptedBot(snapshot, answer.bot)
            if (!(await life.decideCard(dotId, cardId, 'running', null, at))) throw gone()
            try {
                const made = await createProposed(
                    userId,
                    snapshot,
                    bot,
                    String(card.arguments.said ?? ''),
                    author,
                    dot.language
                )
                await life.settleCard(cardId, 'done', made.id)
            } catch (error) {
                await life.waitAgain(cardId)
                throw error
            }
            await life.answered(dotId, at)
            await memory.record(dotId, { ...recorded, text: bot.name, type: 'card_accepted' })
            changed(dot, 'lines')
            return (await life.card(dotId, cardId))!
        }
        if (snapshot.sourceOurs !== undefined) {
            if (!(await life.decideCard(dotId, cardId, 'running', null, at))) throw gone()
            await life.answered(dotId, at)
            const ours = snapshot.sourceOurs
            try {
                if (!(await access.canAccessProject(card.projectId, userId, 'editor')))
                    throw new AssistantToolError('Only project editors can manage sources.')
                const live = await sourceStore.get(card.projectId, ours.sourceId)
                if (live === null)
                    throw new AssistantToolError('This source is no longer in the project.')
                if (
                    live.kind !== ours.kind ||
                    (ours.address !== undefined && live.address !== ours.address)
                )
                    throw new AssistantToolError(
                        'This source changed since the card was shown. Review it and ask again.'
                    )
                const updated = await sourceStore.setOurs(
                    card.projectId,
                    ours.sourceId,
                    ours.ours ? { actorId: userId, at: now() } : null
                )
                if (updated === null)
                    throw new AssistantToolError('This source is no longer in the project.')
                await life.settleCard(cardId, 'done', `ours:${updated.id}`)
                await memory.record(dotId, {
                    ...recorded,
                    text: updated.name,
                    type: 'card_accepted',
                })
            } catch (error) {
                if (!(error instanceof AssistantToolError)) report(error)
                const why =
                    error instanceof AssistantToolError
                        ? error.message
                        : 'Postdot could not complete this action.'
                await cardFailed(card, why, why.slice(0, 1_000))
            }
            changed(dot, 'lines')
            return (await life.card(dotId, cardId))!
        }
        if (!(await life.decideCard(dotId, cardId, 'running', null, at))) throw gone()
        await life.answered(dotId, at)
        const model = modelOf(dot)
        // What a card deletes is still read on it afterwards.
        const leaving = card.tool.startsWith('delete_') ? (await cardView(userId, card)).texts : []
        try {
            // They may have changed the text themselves since: they agree to what they see now.
            const agreed =
                answer.seen !== undefined &&
                card.tool !== 'edit_draft' &&
                snapshot.targets.length > 0 &&
                answer.seen === (await cardView(userId, card)).seen
            const result = await runtime.companionAct(
                userId,
                {
                    ...scopeOf(dotId),
                    // It may have become private since the card was made.
                    async check(api) {
                        const texts = await hands.publicTexts(api, snapshot)
                        const why = await hands.leak(dotId, `${textsOf(card.arguments)}\n${texts}`)
                        if (why !== null) throw new AssistantToolError(why)
                    },
                    ...(agreed ? { agreed: now => onlyTextChanged(snapshot, now) } : {}),
                    session: dotBrowserSession(dotId),
                    connectionId: model?.connectionId ?? '',
                    model: model?.model ?? '',
                    cardId,
                },
                card.tool,
                card.arguments,
                snapshot
            )
            const createdSourceId =
                card.tool === addSourceToolName ? (result.source?.id ?? null) : null
            // The bot that proposed a project works there too: the card said so.
            if (result.createdProjectId !== undefined) {
                const mine = await memory.requireDot(dotId)
                if (!mine.allProjects)
                    await memory.update(userId, dotId, {
                        projects: [...mine.projectIds, result.createdProjectId],
                    })
                changed(mine, 'dot')
            }
            if (leaving.length > 0)
                await life.keepDraft(
                    cardId,
                    JSON.stringify({
                        texts: leaving,
                        title: null,
                        source: { media: [] },
                        publications: [],
                        taken: true,
                    } satisfies KeptDraft)
                )
            await life.settleCard(cardId, 'done', createdSourceId ?? result.text.slice(0, 1_000))
            await tidyCards(await memory.requireDot(dotId))
            await memory.record(dotId, { ...recorded, type: 'card_accepted' })
            if (
                snapshot.generation !== undefined ||
                snapshot.browserSubmit !== undefined ||
                result.createdProjectId !== undefined
            )
                await cardMade(dot, card, result.text, result.block)
            if (answer.remember === true && card.remember !== null)
                await setPermissions(userId, dotId, card.projectId, { [card.remember]: 'alone' })
        } catch (error) {
            if (!(error instanceof AssistantToolError)) report(error)
            const why =
                error instanceof AssistantToolError
                    ? error.message
                    : 'Postdot could not complete this action.'
            await cardFailed(card, why, why.slice(0, 1_000))
        }
        changed(dot, 'lines')
        return (await life.card(dotId, cardId))!
    }

    /** What a draft is now, to tell whether somebody changed it since its card was made. */
    async function draftMark(
        userId: string,
        card: DotCardRecord,
        after?: AssistantApprovalSnapshot
    ): Promise<string | null> {
        const { targets } = card.snapshot as unknown as AssistantApprovalSnapshot
        if (!sendsDraft.has(card.tool) || targets.length === 0) return null
        const drafts = []
        for (const { id } of targets) {
            const editor = await manual.getPublicationEditorState(card.projectId, id, userId)
            if (editor === null || editor.publication.state !== 'draft') return null
            if (after) {
                const revision = after.targets.find(target => target.id === id)?.draftRevision
                if (revision == null || editor.draft.revision !== revision + 1) return null
            }
            const { title, sourceContent } = editor.post
            drafts.push([id, title, sourceContent, editor.draft.content])
        }
        return fingerprint(drafts)
    }

    /**
     * A refused draft goes away with its card when the bot made it and nobody touched it since. It
     * is kept on the card, where it can be taken back.
     */
    async function takeAway(dot: DotRecord, card: DotCardRecord): Promise<void> {
        const { targets } = card.snapshot as unknown as AssistantApprovalSnapshot
        const made = new Set((await life.made(dot.id)).split(' '))
        if (
            card.seen === null ||
            targets.some(({ id }) => !made.has(id)) ||
            card.seen !== (await draftMark(dot.userId, card))
        )
            return
        const { texts } = await cardView(dot.userId, card)
        const editors = []
        for (const { id } of targets)
            editors.push((await manual.getPublicationEditorState(card.projectId, id, dot.userId))!)
        const { title, sourceContent } = editors[0]!.post
        await life.keepDraft(
            card.id,
            JSON.stringify({
                texts,
                title: title ?? null,
                source: sourceContent,
                publications: editors.map(({ publication, draft }) => ({
                    channelId: publication.channelId,
                    content: draft.content,
                    deliveryMode: publication.deliveryMode,
                })),
            } satisfies KeptDraft)
        )
        // A person who may no longer write in the project keeps the kept draft on the card, and
        // the publications stay: taking them away needs the editor role, read live.
        if (!(await access.canAccessProject(card.projectId, dot.userId, 'editor'))) return
        for (const { id } of targets)
            await manual.deleteDraftPublication({
                projectId: card.projectId,
                publicationId: id,
                subjectId: dot.userId,
            })
    }

    /** Puts the draft of a refused card back among the drafts of its person. */
    async function takeBack(
        userId: string,
        dotId: string,
        cardId: string
    ): Promise<{ readonly projectId: string; readonly publicationId: string }> {
        const dot = await memory.read(userId, dotId)
        const card = await life.card(dotId, cardId)
        const kept = card?.kept == null ? null : (JSON.parse(card.kept) as unknown as KeptDraft)
        if (card === null || kept === null || kept.taken === true)
            throw new DotError('dot_card', 'This draft is not here any more.')
        if (!(await memory.openProjects(dot)).has(card.projectId))
            throw new DotError('dot_project', 'This project is no longer open to this bot.')
        if (!(await access.canAccessProject(card.projectId, userId, 'editor')))
            throw new DotError(
                'dot_invalid',
                'An editor project role is required for this operation'
            )
        const made = await manual.createPost({
            // Pressed twice, it comes back once.
            submissionId: `dot-card:${card.id}`,
            projectId: card.projectId,
            subjectId: userId,
            title: kept.title,
            sourceContent: kept.source,
            publications: kept.publications.map(({ channelId, content, deliveryMode }) => ({
                channelId,
                targetContent: content,
                deliveryMode,
            })),
        })
        const [first] = made?.publications ?? []
        if (first === undefined)
            throw new DotError('dot_project', 'This project is no longer open to this bot.')
        await life.keepDraft(card.id, JSON.stringify({ ...kept, taken: true } satisfies KeptDraft))
        // Under the subject of the card, it takes the place of the refusal.
        await memory.record(dotId, {
            type: 'draft_taken_back',
            id: `card:${card.id}:back`,
            at: now(),
            projectId: card.projectId,
            subject: `card:${card.id}`,
            text: kept.texts[0]?.text ?? kept.title ?? undefined,
            publicationId: first.id,
        })
        changed(dot, 'lines')
        return { projectId: card.projectId, publicationId: first.id }
    }

    const scopeOf = (dotId: string): Pick<Companion, 'within' | 'openProjects'> => ({
        within: api => {
            const scoped = withinProjects(api, async () =>
                memory.openProjects(await memory.requireDot(dotId))
            )
            return {
                ...scoped,
                async beforeDraftEdit(snapshot) {
                    const { userId } = await memory.requireDot(dotId)
                    const untouched: DotCardRecord[] = []
                    for (const card of await life.waitingCards(dotId)) {
                        if (
                            card.seen === null ||
                            card.projectId !== snapshot.project.id ||
                            !sendsDraft.has(card.tool)
                        )
                            continue
                        const { targets } = card.snapshot as unknown as AssistantApprovalSnapshot
                        if (
                            !targets.every(item =>
                                snapshot.targets.some(target => target.id === item.id)
                            )
                        )
                            continue
                        if (card.seen === (await draftMark(userId, card))) untouched.push(card)
                    }
                    return async () => {
                        for (const card of untouched) {
                            const mark = await draftMark(userId, card, snapshot)
                            if (mark !== null) await life.cardSeen(card.id, mark)
                        }
                    }
                },
                readingLanguage: async () => languageOf(await memory.requireDot(dotId)),
                hasReminders: true,
                alertChannels: async () =>
                    (await options.rings?.(await memory.requireDot(dotId))) ?? [],
                manualExplainedBefore: () => life.hasExplainedManual(dotId),
            }
        },
        openProjects: async () => [
            ...(await memory.openProjects(await memory.requireDot(dotId))).keys(),
        ],
    })

    // ---------------------------------------------------------------- the person

    async function write(
        userId: string,
        dotId: string,
        text: string,
        about: {
            readonly cardId?: string
            readonly projectId?: string | null
            readonly language?: string
        } = {}
    ): Promise<number> {
        const dot = await memory.read(userId, dotId)
        if (about.language !== undefined && about.language !== dot.language)
            await memory.update(userId, dotId, { language: about.language })
        const said = text.trim()
        if (said === '' || said.length > 8_000)
            throw new DotError('dot_invalid', 'Write a message of up to 8,000 characters.')
        // Nothing is written that cannot be answered this month.
        await checkAssistantBudget(usage, userId, { source: 'chat', now: now() })
        const id = await addLine(dot, {
            kind: 'said',
            author: 'person',
            text: said,
            cardId: about.cardId ?? null,
            projectId: about.projectId ?? null,
        })
        void wake(dotId)
        return id!
    }

    async function requestPermissions(
        userId: string,
        dotId: string,
        project: unknown,
        to: PermissionLevel,
        spoken?: { turn: DotTurnRecord; callId: string }
    ) {
        const dot = await memory.read(userId, dotId)
        const open = await memory.openProjects(dot)
        const selected = project === 'all' ? [...open.keys()] : [await projectNamed(dot, project)]
        const projects = selected.filter((id): id is string => id !== null)
        if (!projects.length) throw new AssistantToolError('Choose an open project.')
        const next = choicesOfLevel(to)
        const permissions = dotPermissions(options.database, dotId, now)
        const cardId = spoken ? fingerprint([spoken.turn.id, spoken.callId]) : createId()
        if (spoken && (await life.card(dotId, cardId))) return { cardId }
        // A mixed request can withdraw permission here and require a grant elsewhere.
        const ids: string[] = []
        for (const id of projects) {
            const current = await permissions.read(userId, id)
            const raises = permissionFamilies.some(
                family =>
                    next[family] === 'alone' &&
                    (current[family]?.choice ?? defaultPermissions[family]) === 'ask'
            )
            if (!raises) {
                await setPermissions(userId, dotId, id, next)
                continue
            }
            const restrictions: Partial<Record<PermissionFamily, 'ask'>> = {}
            for (const family of permissionFamilies)
                if (next[family] === 'ask' && current[family]?.choice === 'alone')
                    restrictions[family] = 'ask'
            if (Object.keys(restrictions).length)
                await setPermissions(userId, dotId, id, restrictions)
            ids.push(id)
        }
        const first = ids[0]
        if (!first || to === 'each') return { cardId: null }
        await withdrawPermissions(dotId, ids)
        const snapshot: AssistantApprovalSnapshot = {
            project: { id: first, name: open.get(first)!, timeZone: await zoneOf(dot) },
            targets: [],
            summaryLines: [
                ids.map(id => open.get(id)!).join(', '),
                permissionHint(await languageOf(dot), to),
            ],
        }
        await life.addCard({
            id: cardId,
            dotId,
            projectId: first,
            turnId: spoken?.turn.id ?? null,
            tool: 'set_permissions',
            arguments: { to, ids },
            snapshot: { ...snapshot },
            remember: null,
            createdAt: now(),
        })
        await addLine(dot, {
            kind: 'card',
            author: 'dot',
            text: '',
            cardId,
            projectId: first,
            turnId: spoken?.turn.id ?? null,
            callId: 'card:' + cardId,
            cause: null,
        })
        return { cardId }
    }

    async function withdrawPermissions(dotId: string, ids: readonly string[]) {
        for (const card of await life.waitingCards(dotId))
            if (
                card.tool === 'set_permissions' &&
                Array.isArray(card.arguments.ids) &&
                card.arguments.ids.some(id => ids.includes(id))
            )
                await life.decideCard(dotId, card.id, 'withdrawn', null, now())
    }

    async function setPermissions(
        userId: string,
        dotId: string,
        projectId: string,
        choices: Partial<Record<PermissionFamily, 'ask' | 'alone' | null>>
    ): Promise<void> {
        const dot = await memory.read(userId, dotId)
        if (!(await memory.openProjects(dot)).has(projectId))
            throw new DotError('dot_project', 'This project is not open to this bot.')
        const permissions = dotPermissions(options.database, dotId, now)
        await withdrawPermissions(dotId, [projectId])
        const before = await permissions.read(userId, projectId)
        await permissions.choose(userId, projectId, choices)
        for (const [family, choice] of Object.entries(choices) as [
            PermissionFamily,
            string | null,
        ][]) {
            const was = before[family]?.choice ?? null
            if (choice === was || (choice !== 'alone' && was !== 'alone')) continue
            await memory.record(dotId, {
                id: `permission:${projectId}:${family}:${now()}`,
                at: now(),
                projectId,
                subject: `permission:${projectId}:${family}`,
                type: choice === 'alone' ? 'permission_given' : 'permission_withdrawn',
                family,
            })
        }
        changed(dot, 'dot')
    }

    const modelOf = (dot: DotRecord) => {
        const active = settings.current()
        return active === undefined ? undefined : dotModel(dot, active, 'conversation')
    }

    const companions: CompanionHost = {
        async of(userId, conversationId) {
            const dotId = await life.ofConversation(userId, conversationId)
            const dot = dotId === null ? null : await store.read(dotId)
            const model = dot === null ? undefined : modelOf(dot)
            if (dot === null || model === undefined) return null
            return {
                connectionId: model.connectionId ?? '',
                model: model.model,
                reasoningLevel: dot.reasoningLevel,
                tools: toolsOf(dot.id),
                specs: shows,
                session: dotBrowserSession(dot.id),
                offers,
                ...scopeOf(dot.id),
                before: hands.before(dot.id),
                onPage: hands.onPage(dot.id),
                async said() {
                    const current = await memory.requireDot(dot.id)
                    return (await life.linesAfter(dot.id, current.conversationFrom - linesKept))
                        .filter(line => line.author === 'person')
                        .map(line => line.text)
                        .join('\n')
                },
                async browsing(project, action) {
                    const current = await memory.requireDot(dot.id)
                    if (await hands.pageMoves(dot.id, project.id, action)) changed(current, 'lines')
                    if (browsing.get(dot.id) === project.id) return
                    browsing.set(dot.id, project.id)
                    changed(current, 'browser')
                },
                async pagesRead(pages) {
                    const { turnId } = await memory.requireDot(dot.id)
                    if (turnId === null) return
                    await noteReads(turnId, {
                        elsewhere: true,
                        sources: [],
                        seen: pages.map(({ url, title }) =>
                            sightOf({
                                kind: 'page',
                                name: title,
                                where: URL.parse(url)?.host ?? '',
                                passage: null,
                                url,
                                publicationId: null,
                            })
                        ),
                    })
                },
                async sourcesRead(reads) {
                    const { turnId } = await memory.requireDot(dot.id)
                    if (turnId !== null)
                        await noteReads(turnId, { elsewhere: false, sources: reads })
                },
                async section(name) {
                    if (!prompts.has(dot.id)) await prepare(await memory.requireDot(dot.id), '')
                    return prompts.get(dot.id)![name]
                },
                async did(call, snapshot, result, block, source) {
                    const current = await memory.requireDot(dot.id)
                    if (call.name === 'edit_draft' && snapshot && current.turnId !== null) {
                        const cardId = fingerprint([current.turnId, call.id, 'completed'])
                        await life.addCard({
                            id: cardId,
                            dotId: dot.id,
                            turnId: current.turnId,
                            projectId: snapshot.project.id,
                            tool: call.name,
                            arguments: call.arguments,
                            snapshot: snapshot as unknown as Record<string, unknown>,
                            remember: null,
                            createdAt: now(),
                            completed: true,
                        })
                        await addLine(current, {
                            kind: 'card',
                            author: 'dot',
                            text: '',
                            cardId,
                            projectId: snapshot.project.id,
                            turnId: current.turnId,
                            callId: `did:${call.id}`,
                        })
                        return
                    }
                    const addedSourceId =
                        call.name === addSourceToolName ? (source?.id ?? null) : null
                    const createdManualChannel =
                        call.name === createChannelToolName &&
                        result.startsWith('Created manual channel ')
                    const sourceName =
                        (call.name === addSourceToolName || call.name === restoreSourceToolName) &&
                        source !== undefined
                            ? source.name
                            : null
                    await addLine(current, {
                        kind: 'did',
                        author: 'dot',
                        text: call.name,
                        cause:
                            sourceName ??
                            snapshot?.targets[0]?.title ??
                            (typeof call.arguments.title === 'string'
                                ? call.arguments.title
                                : null),
                        projectId:
                            snapshot?.project.id ??
                            (block?.kind === 'connect' ? block.projectId : null),
                        turnId: current.turnId,
                        callId: `did:${call.id}`,
                        made:
                            addedSourceId !== null
                                ? [addedSourceId]
                                : block?.kind === 'connect'
                                  ? [block.what]
                                  : createdManualChannel
                                    ? ['manual']
                                    : makesPublications.has(call.name)
                                      ? [...result.matchAll(/^- (\S+) on /gm)].map(
                                            match => match[1]!
                                        )
                                      : [],
                        block: block === undefined ? null : JSON.stringify(block),
                    })
                    if (block?.kind === 'method')
                        await options.methods?.heldBy(block.projectId, block.methodId, dot.id)
                    if (block?.kind === 'versions') {
                        await options.voice?.heldBy(block.versionsId, dot.id)
                        // Other ways of saying a post take the place of the card that proposed it.
                        const about = call.arguments.publication
                        for (const card of about === undefined
                            ? []
                            : await life.waitingCards(dot.id)) {
                            const { targets } =
                                card.snapshot as unknown as AssistantApprovalSnapshot
                            if (sendsDraft.has(card.tool) && targets[0]?.id === about)
                                await life.decideCard(dot.id, card.id, 'withdrawn', null, now())
                        }
                    }
                    if (
                        call.name === addSourceToolName &&
                        snapshot?.sourceProposal?.wantOurs === true &&
                        source !== undefined &&
                        current.turnId !== null
                    ) {
                        const turn = await life.turn(current.turnId)
                        if (turn !== null && !isOwn(turn)) {
                            const oursSnapshot: AssistantApprovalSnapshot = {
                                project: snapshot.project,
                                targets: [
                                    organizerTarget({
                                        id: source.id,
                                        name: source.name,
                                        revision: null,
                                        updatedAt: null,
                                        detail: source.kind,
                                    }),
                                ],
                                ...(source.address === null ? {} : { url: source.address }),
                                sourceOurs: {
                                    ours: true,
                                    sourceId: source.id,
                                    kind: source.kind,
                                    name: source.name,
                                    address: source.address,
                                },
                            }
                            const decision = await hands.askWithCard(
                                current,
                                turn,
                                {
                                    id: `${call.id}:ours`,
                                    name: setSourceOursToolName,
                                    arguments: {
                                        project: snapshot.project.id,
                                        source: source.id,
                                        ours: true,
                                    },
                                },
                                oursSnapshot
                            )
                            if (decision.kind === 'answer')
                                return 'Tell them the source was added and one question remains on the card: is this source theirs? Do not imply ownership was confirmed. If they ignore or decline it, the source stays in place (not marked as ours). Do not call set_source_ours again.'
                        }
                    }
                },
            }
        },
        propose: async (userId, args, said) =>
            propose(userId, args, await assistantAuthor(userId), said),
        async create(userId, snapshot, choice, said) {
            try {
                return await createProposed(
                    userId,
                    snapshot,
                    choice,
                    said,
                    await assistantAuthor(userId)
                )
            } catch (error) {
                if (error instanceof DotError) throw new AssistantToolError(error.message)
                throw error
            }
        },
    }

    /** Erases a message, its searchable copy and what the model was working with. */
    async function erase(userId: string, dotId: string, lineId: number): Promise<boolean> {
        const dot = await memory.read(userId, dotId)
        const line = await life.line(dotId, lineId)
        if (line === null) return false
        if (line.cardId !== null && line.kind === 'card')
            await life.decideCard(dotId, line.cardId, 'withdrawn', null, now())
        await store.change(dotId, async () => {
            await life.removeLine(dotId, lineId)
            await store.removeMessage(dotId, lineId)
            await store.staleConversation(dotId)
        })
        prompts.delete(dotId)
        changed(dot, 'lines')
        return true
    }

    /** Leaves, among what it was born watching, what serves what it takes care of. */
    async function narrow(dot: DotRecord): Promise<void> {
        const kinds =
            dot.purpose === null
                ? bornWatching
                : readConcerns(
                      (await work
                          .judge(dot, concernInstructions, { takes_care_of: dot.purpose })
                          .catch(error => {
                              if (!(error instanceof AssistantBudgetError)) report(error)
                              return null
                          })) ?? ''
                  )
        const current = await store.read(dot.id)
        // Its person wrote another purpose meanwhile: that one looks for itself.
        if (current === null || current.purpose !== dot.purpose) return
        await life.bornWatching(
            dot.id,
            kinds.map(kind => ({ kind, id: createId() })),
            now()
        )
        changed(dot, 'dot')
    }
    const purposeChanged = (dot: DotRecord) => {
        const looking = narrow(dot)
            .catch(report)
            .finally(() => waking.delete(looking))
        waking.add(looking)
    }

    async function create(
        userId: string,
        input: Parameters<DotMemory['create']>[1],
        settings: Parameters<DotMemory['update']>[2] = {},
        level?: PermissionLevel,
        /** Why it exists, when somebody proposed it. */
        because = ''
    ): Promise<DotRecord> {
        const { id } = await memory.create(userId, input, await most())
        const dot = await memory.update(userId, id, settings)
        if (level !== undefined && level !== 'essential')
            for (const projectId of (await memory.openProjects(dot)).keys())
                await setPermissions(userId, id, projectId, choicesOfLevel(level))
        // All of them at first: what it takes care of narrows them a moment later.
        await life.bornWatching(
            id,
            bornWatching.map(kind => ({ kind, id: createId() })),
            now()
        )
        if (dot.purpose !== null) purposeChanged(dot)
        await life.happened(dot.id, {
            id: 'first',
            kind: 'first',
            projectId: null,
            subject: '',
            body: because,
            outside: null,
            happenedAt: now(),
        })
        changed(dot, 'dot')
        void wake(dot.id)
        return memory.requireDot(dot.id)
    }

    /**
     * They took a version, or none. The conversation shows it at once. Nobody is asked to comment on
     * a choice; only a way taken often enough gives the bot something to say.
     */
    async function chose(set: PostVersionsRecord, voice: ProjectVoice): Promise<void> {
        const dot = set.dotId === null ? null : await store.read(set.dotId)
        if (dot === null) return
        await life.answered(dot.id, now())
        changed(dot, 'lines')
        if (voice.ripe === null || set.chosen === null) return
        const { way, posts } = voice.ripe
        const added = await life.happened(dot.id, {
            id: `voice:${set.projectId}:${way.toLowerCase()}`,
            kind: 'card',
            projectId: set.projectId,
            subject: shorten(plain(way), 120),
            body: `They just took “${plain(way)}” for ${posts.length} posts: ${posts.map(post => quote(post.title, 80)).join(', ')}. Now open_tools "voice", then propose_voice, with one sentence that says how the project speaks in those posts.`,
            outside: null,
            happenedAt: now(),
        })
        if (added) void wake(dot.id)
    }

    /** They kept a method, refused it or removed it: the conversation shows it at once. */
    async function methodAnswered(dotId: string | null): Promise<void> {
        const dot = dotId === null ? null : await store.read(dotId)
        if (dot === null) return
        await life.answered(dot.id, now())
        changed(dot, 'lines')
    }

    return {
        companions,
        chose: (set: PostVersionsRecord, voice: ProjectVoice) => later(chose(set, voice)),
        methodAnswered: (dotId: string | null) => later(methodAnswered(dotId)),
        pass,
        sourceReads,
        connectedChannels,
        wake,
        reminders,
        write,
        answerCard,
        requestPermissions,
        takeBack,
        most,
        /** A level the person chose themselves. */
        chosenInitiative: (level: BotInitiative) => levelNow(level, true),
        /** Those of these names that nobody who appears in the person's projects has. */
        async freeNames(userId: string, names: readonly string[]): Promise<readonly string[]> {
            const people = await (await assistantAuthor(userId)).people()
            return names.filter(name => !namesSomebody(name, people))
        },
        setPermissions,
        /** Waits for the turns this server is running. */
        async settled(): Promise<void> {
            while (waking.size + running.size > 0)
                await Promise.all([...waking, ...running.values()])
        },

        create,
        purposeChanged,
        /** The project whose browser it is using now; null when it is not. */
        browsing: (dotId: string) => browsing.get(dotId) ?? null,
        /** Its model or its way of thinking changed: the transcript opens again with them. */
        async renewed(dot: DotRecord): Promise<void> {
            if (dot.turnId === null) await store.staleConversation(dot.id)
            changed(dot, 'dot')
        },
        async pause(userId: string, dotId: string): Promise<void> {
            const dot = await memory.update(userId, dotId, { state: 'paused' })
            await life.dropHappenings(dotId)
            await stopOwn(dotId)
            changed(dot, 'dot')
        },
        /** Goes on from now: what happened during the pause is not news. */
        async resume(userId: string, dotId: string): Promise<void> {
            const dot = await memory.read(userId, dotId)
            const timeZone = await zoneOf(dot)
            await life.watchFrom(dotId, now())
            for (const item of await life.wakeups(dotId))
                if (item.nextAt <= now() && item.rhythm !== 'once')
                    await life.passWakeup(item.id, item.nextAt, nextTime(item, now(), timeZone))
            changed(await memory.update(userId, dotId, { state: 'active' }), 'dot')
        },
        async stop(userId: string, dotId: string): Promise<void> {
            await stopTurn(await memory.read(userId, dotId))
        },
        async remove(userId: string, dotId: string): Promise<void> {
            const dot = await memory.read(userId, dotId)
            await stopTurn(dot).catch(report)
            await memory.remove(userId, dotId)
            prompts.delete(dotId)
            if (dot.conversationId !== null)
                await options.runtime()?.companionForget(userId, dot.conversationId).catch(report)
            await options.forgetBrowser?.(dot).catch(report)
            changed(dot, 'dot')
        },
        /** Forgets a fact, and with `messages` what was written about it in the conversation. */
        async forget(
            userId: string,
            dotId: string,
            entryId: string,
            messages: boolean
        ): Promise<{ readonly forgotten: number; readonly erased: number }> {
            const { forgotten, messages: about } = await memory.forget(userId, dotId, entryId)
            let erased = 0
            if (messages) for (const id of about) if (await erase(userId, dotId, id)) erased++
            return { forgotten, erased }
        },
        erase,
        /** Messages of the person that taught something still kept, with what it is. */
        async taught(dotId: string): Promise<ReadonlyMap<number, readonly string[]>> {
            const found = new Map<number, string[]>()
            for (const { messageId, source, statement } of await memory.live(dotId))
                if (source === 'message' && messageId !== null)
                    found.set(messageId, [...(found.get(messageId) ?? []), statement])
            return found
        },
        async waitingCards(userId: string, dotId: string) {
            await tidyCards(await memory.read(userId, dotId))
            return Promise.all((await life.waitingCards(dotId)).map(card => cardView(userId, card)))
        },
        /** The conversation, a page at a time: before a line backwards, or after one forwards. */
        async lines(
            userId: string,
            dotId: string,
            asked?: number,
            limit = 50,
            after?: number,
            /** Around the first line said from this moment on. */
            at?: number
        ) {
            await tidyCards(await memory.read(userId, dotId))
            const from = at === undefined ? null : await life.lineFrom(dotId, at)
            const before = from === null ? asked : from + Math.ceil(limit / 2)
            const lines =
                after === undefined
                    ? await life.linesBefore(dotId, before ?? Number.MAX_SAFE_INTEGER, limit)
                    : await life.linesAfter(dotId, after, limit)
            const ids = [...new Set(lines.flatMap(line => line.cardId ?? []))]
            const cards = (await life.cards(dotId, ids)).sort(
                (a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)
            )
            const pages = await pagesRead(await memory.read(userId, dotId), lines)
            return {
                lines,
                pages,
                cards: await Promise.all(cards.map(card => cardView(userId, card))),
            }
        },
        /** Where some words were said, the newest first. */
        async findLines(
            userId: string,
            dotId: string,
            words: string,
            limit: number,
            notice: (line: DotLineRecord) => string
        ) {
            const dot = await memory.read(userId, dotId)
            const open = new Set((await memory.openProjects(dot)).keys())
            return findLines(life, { dotId, words, limit, open, notice })
        },
        async waking(userId: string, dotId: string) {
            const dot = await memory.read(userId, dotId)
            return {
                timeZone: await zoneOf(dot),
                wakeups: await life.wakeups(dotId),
                watches: await life.watches(dotId),
            }
        },
        async setWakeup(
            userId: string,
            dotId: string,
            input: WakeupInput & { readonly id?: string | undefined }
        ) {
            const dot = await memory.read(userId, dotId)
            const saved = await saveWakeup(life, dotId, input, {
                now: now(),
                timeZone: await zoneOf(dot),
                createId,
            })
            changed(dot, 'dot')
            return saved
        },
        async addWatch(userId: string, dotId: string, input: WatchInput) {
            const dot = await memory.read(userId, dotId)
            if (input.projectId !== null && !(await memory.openProjects(dot)).has(input.projectId))
                throw new DotError('dot_project', 'This project is not open to this bot.')
            const watch = await addWatch(life, dotId, input, { now: now(), createId })
            changed(dot, 'dot')
            return watch
        },
        async removeWaking(userId: string, dotId: string, id: string): Promise<boolean> {
            const dot = await memory.read(userId, dotId)
            const removed = await life.removeWaking(dotId, id)
            if (removed) changed(dot, 'dot')
            return removed
        },
        async permissions(userId: string, dotId: string) {
            const dot = await memory.read(userId, dotId)
            const permissions = dotPermissions(options.database, dotId, now)
            return Promise.all(
                [...(await memory.openProjects(dot))].map(async ([projectId, name]) => ({
                    projectId,
                    name,
                    choices: await permissions.read(userId, projectId),
                }))
            )
        },
        /** How the answer of a turn reads while it is written: as it will be kept. */
        async speaking(dot: DotRecord, turn: DotTurnRecord): Promise<(text: string) => string> {
            const clean = await voiceOf(dot)
            const asked =
                turn.kind === 'first' || (await answersIt(dot, turn))
                    ? null
                    : (await life.linesAfter(dot.id, dot.heardLineId))
                          .filter(line => line.author === 'person' && line.id <= turn.heardLineId)
                          .map(line => line.text)
                          .join('\n')
            return text => (seenMark.startsWith(text.trim()) ? '' : clean(readAnswer(text, asked)))
        },
        waitingForThem: (dotId: string) => life.waitingForThem(dotId),
        /** Whether the administrator stopped what nobody started (ADR-105). */
        stopped: async () => (await usage.readBudgetSettings()).automationsPaused,
        /** Tries again after an answer that did not come. */
        async retry(userId: string, dotId: string): Promise<boolean> {
            const dot = await memory.read(userId, dotId)
            await checkAssistantBudget(usage, userId, { source: 'chat', now: now() })
            const [last] = await life.linesBefore(dotId, Number.MAX_SAFE_INTEGER, 1)
            if (dot.turnId !== null || last?.kind !== 'notice' || last.text !== 'failed')
                return false
            const turn = last.turnId === null ? null : await life.turn(last.turnId)
            if (!(await life.reopen(dotId, last))) return false
            if (turn?.kind === 'first')
                await life.happened(dotId, {
                    id: `first:${now()}`,
                    kind: 'first',
                    projectId: null,
                    subject: '',
                    body: '',
                    outside: null,
                    happenedAt: now(),
                })
            changed(dot, 'lines')
            void wake(dotId)
            return true
        },
        /** The messages among these that came with the refusal of a card. */
        async refusals(dotId: string, messageIds: readonly number[]): Promise<ReadonlySet<number>> {
            const found = new Set<number>()
            for (const id of new Set(messageIds))
                if ((await life.line(dotId, id))?.cardId != null) found.add(id)
            return found
        },
        async read(userId: string, dotId: string, lineId: number): Promise<void> {
            const dot = await memory.read(userId, dotId)
            if (await life.markRead(dotId, lineId)) changed(dot, 'dot')
        },
        async picture(userId: string, dotId: string): Promise<string | null> {
            await memory.read(userId, dotId)
            return life.picture(dotId)
        },
        async setPicture(userId: string, dotId: string, webp: string): Promise<void> {
            const dot = await memory.read(userId, dotId)
            await life.writePicture(dotId, webp, `${pictureFace}${fingerprint(webp)}`)
            changed(dot, 'dot')
        },
        /** What it used by itself this month. */
        async spent(dotId: string) {
            return (await life.ownTurns(dotId, monthStart(now()))).tokens
        },
        turnOf: async (dot: DotRecord) =>
            dot.turnId === null ? null : await life.turn(dot.turnId),
        listen(listener: (userId: string, dotId: string, change: DotChange) => void) {
            listeners.add(listener)
            return () => void listeners.delete(listener)
        },
        changed,
    }

    /** The pages of its sources behind each answer, under the last words of the turn. */
    async function pagesRead(
        dot: DotRecord,
        lines: readonly DotLineRecord[]
    ): Promise<ReadonlyMap<number, readonly SourcePage[]>> {
        const answers = new Map<string, DotLineRecord>()
        for (const line of lines)
            if (line.kind === 'said' && line.author === 'dot' && line.turnId !== null)
                answers.set(line.turnId, line)
        const found = new Map<number, readonly SourcePage[]>()
        const open = await memory.openProjects(dot)
        for (const [turnId, stored] of await life.turnReads([...answers.keys()])) {
            const line = answers.get(turnId)!
            const reads = decodeOutsideReads(stored).sources.filter(read =>
                open.has(read.projectId)
            )
            const pages = pagesOfAnswer(line.text, await sourceStore.pages(reads))
            if (pages.length > 0) found.set(line.id, pages)
        }
        return found
    }

    /** The sources that made it ask, as they are now; the ones that are gone say nothing. */
    async function cardReasons(
        userId: string,
        card: DotCardRecord
    ): Promise<readonly DotCardReason[]> {
        if (card.because === null || card.state !== 'waiting') return []
        const reasons = JSON.parse(card.because) as readonly CardReason[]
        const mayManage = await access.canAccessProject(card.projectId, userId, 'editor')
        const shown: DotCardReason[] = []
        const elsewhere = { sourceId: null, name: '', issues: false, ours: false, canSay: false }
        for (const { sourceId, place, issues, seen } of reasons) {
            if (sourceId === null) return [seen === undefined ? elsewhere : { ...elsewhere, seen }]
            const source = await sourceStore.get(card.projectId, sourceId)
            // It is another place since: saying that it is theirs would not cover what was read.
            if (source !== null && placeOfSource(source) !== place) return [elsewhere]
            if (source !== null)
                shown.push({
                    sourceId,
                    name: source.name,
                    issues,
                    ours: source.oursAt !== null,
                    canSay: mayManage && !issues,
                })
        }
        return shown
    }

    /** Whether what a waiting card is about went away, or was settled elsewhere meanwhile. */
    async function outdated(dot: DotRecord, card: DotCardRecord): Promise<boolean> {
        const open = await memory.openProjects(dot)
        if (!open.has(card.projectId)) return true
        const { targets, sourceOurs } = card.snapshot as unknown as AssistantApprovalSnapshot
        if (card.tool === createProjectToolName)
            return [...open.values()].some(
                name => name.toLowerCase() === targets[0]?.title?.toLowerCase()
            )
        if (sourceManageToolNames.has(card.tool) && card.tool !== addSourceToolName) {
            if (card.tool === restoreSourceToolName) return false
            const id = sourceOurs?.sourceId ?? targets[0]?.id
            const source = id === undefined ? null : await sourceStore.get(card.projectId, id)
            return source === null || sourceOurs?.ours === (source.oursAt !== null)
        }
        // Only a publication has a channel.
        const posts = targets.filter(({ id, channelName }) => id !== 'new' && channelName !== '')
        if (posts.length === 0) return false
        for (const { id } of posts) {
            const editor = await manual.getPublicationEditorState(card.projectId, id, dot.userId)
            if (editor === null || (await life.inTrash(id))) continue
            if (!sendsDraft.has(card.tool) || editor.publication.state === 'draft') return false
        }
        return true
    }

    /** Takes back the cards that nobody can answer any more: they would only fail. */
    async function tidyCards(dot: DotRecord): Promise<boolean> {
        let gone = false
        for (const card of await life.waitingCards(dot.id))
            if (await outdated(dot, card))
                gone = (await life.decideCard(dot.id, card.id, 'withdrawn', null, now())) || gone
        if (gone) changed(dot, 'lines')
        return gone
    }

    /** A card with what each channel would really receive: its own text and its pictures. */
    async function cardView(userId: string, card: DotCardRecord) {
        const snapshot = card.snapshot as unknown as AssistantApprovalSnapshot
        const kept = card.kept === null ? null : (JSON.parse(card.kept) as unknown as KeptDraft)
        const texts: CardText[] = kept === null ? [] : [...kept.texts]
        for (const target of kept === null ? snapshot.targets : []) {
            const editor =
                target.id === 'new'
                    ? null
                    : await manual.getPublicationEditorState(card.projectId, target.id, userId)
            if (editor === null || (await life.inTrash(target.id))) continue
            const profile = editor.profile.profile
            const { content } = editor.draft
            // A card that changes a text shows the new one: that is what they agree to.
            const written =
                card.tool === 'edit_draft'
                    ? (snapshot.summaryLines ?? [])
                    : [
                          readPrimaryTargetText(profile, content) ??
                              editor.post.sourceContent.body?.text ??
                              '',
                          ...(readThreadContinuations(content) ?? []).map(part => part.text),
                      ]
            texts.push({
                id: target.id,
                text: written[0] ?? '',
                thread: written.slice(1),
                media: extractTargetMediaReferences(profile, content).map(item => item.assetId),
            })
        }
        return {
            ...card,
            texts,
            because: await cardReasons(userId, card),
            seen: fingerprint(texts),
            /** Its draft left with the refusal, and can still be taken back. */
            kept: kept !== null && kept.taken !== true,
        }
    }
}

/** The face of a dot whose person gave it a picture; what follows changes with the picture. */
export const pictureFace = 'picture:'

/** The host of an address that nobody on the way can answer for; null for any other. */
function secureHost(address: string): string | null {
    const url = URL.parse(address)
    return url?.protocol === 'https:' ? sourcePlace('page', url.href) : null
}

const fingerprint = (value: unknown) =>
    createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 24)

/** The same posts for the same channels at the same time, whatever their words and pictures. */
function onlyTextChanged(before: AssistantApprovalSnapshot, now: AssistantApprovalSnapshot) {
    const shape = ({ project, targets, scheduledAt, url }: AssistantApprovalSnapshot) =>
        JSON.stringify([
            project.id,
            scheduledAt ?? null,
            url ?? null,
            targets.map(({ id, channelId, state, scheduledAt: at }) => [id, channelId, state, at]),
        ])
    return shape(before) === shape(now)
}

/** The texts of a post among the arguments of a tool; ids and titles stay as they are. */
const texts: ReadonlySet<string> = new Set([
    'text',
    'thread',
    'firstComment',
    'versions',
    'others',
    'reply',
])
function withCleanTexts(args: Readonly<Record<string, unknown>>): Record<string, unknown> {
    const clean = (value: unknown): unknown =>
        typeof value === 'string'
            ? withoutDashes(value)
            : Array.isArray(value)
              ? value.map(clean)
              : isRecord(value)
                ? withCleanTexts(value)
                : value
    return Object.fromEntries(
        Object.entries(args).map(([key, value]) => [key, texts.has(key) ? clean(value) : value])
    )
}

/** The versions a line shows. */
const readBlock = (stored: string | null) =>
    stored === null ? undefined : readAssistantBlock(JSON.parse(stored))

function readSet(stored: string | null) {
    const block = readBlock(stored)
    return block?.kind === 'versions' ? block : null
}

const asksSomething = (text: string) => /[?？؟]/u.test(text)

/**
 * "Noted, I look on Saturday" says something after its comma. What only says that it was noted goes,
 * and the sentence stands without it; one that needs it ("Noted for Saturday") stays whole.
 */
function withoutNote(text: string): string {
    const [opening = '', note = ''] =
        /^([^,.!:;。！、，\n]{1,40})\s?[,.!:;。！、，]\s*/u.exec(text) ?? []
    const rest = text.slice(opening.length)
    if (!takesNote(note) || !/[\p{L}\p{N}]+[^\p{L}\p{N}]+[\p{L}\p{N}]/u.test(rest)) return text
    return rest.replace(/^\p{Ll}/u, letter => letter.toLocaleUpperCase())
}

/**
 * What the person reads of an answer; nothing when it only says that they were read (ADR-118 §4).
 * A question they asked is always answered, even in one word.
 */
export function readAnswer(answer: string, asked: string | null): string {
    const text = withoutNote(answer.replaceAll(seenMark, '').trim())
    if (asked === null || asksSomething(asked)) return text
    if (onlyAcknowledges(text)) return ''
    // "Noted. Who is it for?" says something from its second sentence on.
    const [opening = ''] = /^[^.!。！\n]{1,40}[.!。！]\s+/u.exec(text) ?? []
    return opening !== '' && onlyAcknowledges(opening) ? text.slice(opening.length) : text
}

/**
 * The words of a message as the memory keeps them. A picture or a post pointed at is written with
 * its address, which looks like a password: the message would then be kept nowhere.
 */
const writtenWords = (text: string) =>
    splitAssistantMessageParts(text)
        .map(part =>
            part.type === 'text'
                ? part.text
                : part.reference.kind === 'media' ||
                    looksLikeAssistantMemoryCredential(part.reference.title)
                  ? ' '
                  : part.reference.title
        )
        .join('')

export function readCause(value: string | null): DotCause | null {
    if (value === null) return null
    try {
        const parsed: unknown = JSON.parse(value)
        return isRecord(parsed) && isDotCauseKind(parsed.kind)
            ? {
                  kind: parsed.kind,
                  what: String(parsed.what ?? ''),
                  ...(typeof parsed.at === 'number' ? { at: parsed.at } : {}),
              }
            : null
    } catch {
        return null
    }
}

export type DotLife = ReturnType<typeof createDotLife>
