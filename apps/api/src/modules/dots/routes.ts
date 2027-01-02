import type { PostdotAuth } from '@postdot/auth'
import {
    studioAssistantKeyName,
    botInitiatives,
    botPurposeMax,
    isBotInitiative,
    readAssistantBlock,
    type BotChoice,
    type BotInitiative,
    type SourcePage,
} from '@postdot/core'
import {
    choicesOfLevel,
    isPermissionChoice,
    isPermissionFamily,
    isPermissionLevel,
    type PermissionLevel,
    levelOfChoices,
    permissionFamilies,
    defaultPermissions,
    type PermissionFamily,
} from '@postdot/core/assistant-permissions'
import {
    IdentityImageValidationError,
    processIdentityImage,
    dotBrowserSession,
    type DotCardRecord,
    type DotEntryRecord,
    type DotLineRecord,
    type DotRecord,
} from '@postdot/db'
import { Type } from 'typebox'

import { keepResponseAliveBeyondIdleTimeout } from '../../serving'
import { isValidAutomationTimeZone } from '../assistant/automation-schedule'
import { assistantUnavailable } from '../assistant/relay'
import {
    AssistantModelError,
    AssistantOffError,
    AssistantRuntimeUnavailableError,
    AssistantStoppingError,
    type AssistantRuntime,
} from '../assistant/runtime'
import { assistantUserId } from '../assistant/session'
import {
    isAssistantReasoningLevel,
    resolveAssistantSelection,
    type AssistantActiveConfig,
} from '../assistant/settings'
import { AssistantToolError, isRecord } from '../assistant/tool-support'
import { AssistantBudgetError } from '../assistant/usage'
import { extractUploadedImageBytes } from '../identity-images/shared'
import { capabilitiesForPermissions } from '../projects/api-key-permissions'
import type { AuthenticatedElysia } from '../projects/types'
import { readBotChoice } from './bots'
import { streamed } from './dashes'
import { pictureFace, readCause, type DotLife } from './life'
import { DotError, type DotMemory } from './memory'
import { plain, shorten } from './text'
import { watchKinds, type WakeupInput } from './waking'
import { dotNotice, dotNoticeLocales } from './words'
import type { DotWork } from './work'

export interface DotRoutesOptions {
    readonly auth: PostdotAuth
    readonly life: DotLife
    readonly memory: DotMemory
    readonly work: DotWork
    readonly runtime: () => AssistantRuntime | undefined
    readonly settings: { current(): AssistantActiveConfig | undefined }
    readonly language?: (userId: string) => Promise<string | null>
    readonly requiresTwoFactorSetup?: (userId: string) => Promise<boolean>
    readonly heartbeatMs?: number
}

const hidden = { parse: 'none' as const, auth: true as const, detail: { hide: true } }
const results = {
    listBots: 'Bots in dots, the bot limit and whether the installation has stopped them',
    getBot: 'Bot settings, activity, last message read and number of waiting cards',
    createBot: 'The new bot',
    updateBot: 'The updated bot',
    pauseBot: 'The paused bot',
    resumeBot: 'The active bot',
    removeBot: 'Removal confirmed',
    listBotLines: 'Lines in chronological order and the cards they refer to',
    searchBotLines: 'The number of lines holding the words, and the newest of them',
    sendBotMessage: 'The lineId of the message, before the bot replies',
    listBotCards: 'Waiting cards with the drafts and their seen values',
    answerBotCard: 'The card and its new state',
    listBotWakeups: 'Time zone, wake-ups and watches',
    stopBotWakeup: 'Removal confirmed',
    listBotMemory: 'Remembered entries, directions and whether the bot learns',
    correctBotMemory: 'The corrected entry',
    eraseBotMemory: 'The facts forgotten and number of messages erased',
    requestBotPermissions: 'The cardId for personal approval, or null when already applied',
    getBotPermissions: 'Permission levels and choices by project',
}
const operation = (operationId: keyof typeof results, summary: string, description?: string) => ({
    auth: true as const,
    detail: {
        operationId,
        summary,
        tags: ['Bots'],
        ...(description ? { description } : {}),
        responses: {
            [operationId === 'createBot' ? 201 : 200]: { description: results[operationId] },
            400: { description: 'Invalid bot settings or request' },
            401: { description: 'Sign in or supply a valid API key' },
            403: { description: 'Missing rights or a decision reserved for a person' },
            404: { description: 'Bot unavailable, outside the key’s projects or not found' },
            409: { description: 'The request conflicts with the current bot or card state' },
            422: { description: 'Invalid request fields' },
            429: { description: 'Assistant budget exceeded' },
            503: { description: 'Assistant temporarily unavailable' },
        },
    },
})
const nullableText = Type.Union([Type.String(), Type.Null()])
const minute = Type.Integer({ minimum: 0, maximum: 1439 })
const settings = {
    name: Type.Optional(Type.String()),
    face: Type.Optional(Type.String()),
    projects: Type.Optional(Type.Union([Type.Literal('all'), Type.Array(Type.String())])),
    purpose: Type.Optional(nullableText),
    manner: Type.Optional(nullableText),
    // Keep the existing 400 dot_invalid response from readInitiative.
    initiative: Type.Optional(
        Type.String({ description: `Choose one of ${botInitiatives.join(', ')}.` })
    ),
    timeZone: Type.Optional(nullableText),
    quiet: Type.Optional(
        Type.Union([Type.Null(), Type.Object({ from: minute, to: minute })], {
            description: 'Minutes after midnight in the bot’s time zone.',
        })
    ),
    model: Type.Optional(nullableText),
    connectionId: Type.Optional(nullableText),
    language: Type.Optional(Type.String()),
    learning: Type.Optional(Type.Boolean()),
    reasoningLevel: Type.Optional(nullableText),
    memoryModel: Type.Optional(nullableText),
    memoryConnectionId: Type.Optional(nullableText),
    channels: Type.Optional(Type.Union([Type.Array(Type.String()), Type.Null()])),
    monthlyTokens: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
}
const personal = 'Only a person in Studio or on the phone can change what a bot may do alone.'
function covers(ids: readonly string[] | null | undefined, projects: 'all' | readonly string[]) {
    return (
        ids == null ||
        (projects !== 'all' && projects.length > 0 && projects.every(id => ids.includes(id)))
    )
}

const problem = (status: number, code: string, message: string) =>
    Response.json({ error: { code, message } }, { status })
const invalid = (message: string) => new DotError('dot_invalid', message)
const statusOf = {
    dot_missing: 404,
    dot_project: 404,
    dot_invalid: 400,
    dot_card: 409,
    dot_limit: 409,
} as const

type Body = Record<string, unknown>

async function readBody(request: Request): Promise<Body> {
    const value: unknown = await request.json().catch(() => null)
    if (!isRecord(value)) throw invalid('Send a JSON object.')
    return value
}

const text = (value: unknown, what: string): string => {
    if (typeof value !== 'string') throw invalid(`Expected ${what}.`)
    return value
}
const flag = (value: unknown, what: string): boolean => {
    if (typeof value !== 'boolean') throw invalid(`Expected ${what} to be true or false.`)
    return value
}
const whole = (value: unknown, least: number, most: number, what: string): number => {
    if (!Number.isInteger(value) || (value as number) < least || (value as number) > most)
        throw invalid(`Expected ${what} between ${least} and ${most}.`)
    return value as number
}
const orNull = <T>(value: unknown, read: (value: unknown) => T): T | null =>
    value === null ? null : read(value)

function readInitiative(value: unknown): BotInitiative {
    if (!isBotInitiative(value)) throw invalid(`Choose one of: ${botInitiatives.join(', ')}.`)
    return value
}

/** One of the drawn faces: a picture comes through its own route. */
function drawnFace(value: unknown): string {
    const face = text(value, 'a face')
    if (face.startsWith(pictureFace)) throw invalid('Send the picture itself.')
    return face
}

function readProjects(value: unknown): 'all' | readonly string[] {
    if (value === 'all') return 'all'
    if (!Array.isArray(value) || value.length > 200 || value.some(id => typeof id !== 'string'))
        throw invalid('Choose the projects, or all.')
    return value as string[]
}

/** The language of the screen it was sent from, when Postdot knows it. */
const readLanguage = ({ language }: Body): { readonly language?: string } =>
    typeof language === 'string' && dotNoticeLocales.includes(language) ? { language } : {}

function botChoice(value: unknown): BotChoice {
    const choice = readBotChoice(value)
    if (choice === undefined)
        throw invalid('Give the bot a name, a face, its projects and what it may do alone.')
    return choice
}

const entryView = ({ dotId: _dotId, ...entry }: DotEntryRecord) => entry
const cardView = (
    card: Omit<DotCardRecord, 'kept' | 'because'> & {
        readonly texts?: unknown
        readonly because: unknown
        readonly kept: unknown
    }
) => {
    const { dotId: _dotId, turnId: _turnId, kept, because, ...rest } = card
    // The draft itself stays here: the card says whether it can be taken back.
    const waits =
        typeof kept === 'string' ? (JSON.parse(kept) as { taken?: true }).taken !== true : kept
    return { ...rest, kept: waits === true, because: Array.isArray(because) ? because : [] }
}

/** What a bot can do for its person, and so what a key must hold to direct one. */
const botActs = [
    'project:manage',
    'publication:manage',
    'publication:dispatch',
    'publication:delete',
] as const
const actsForYou = `A bot acts with your rights. This key also needs ${botActs.join(', ')}.`

export function createDotRoutes(app: AuthenticatedElysia, services?: DotRoutesOptions) {
    // Register the same contract even when this installation has no Assistant.
    // Only guarded callbacks access the runtime services.
    const options = services!
    const heartbeatMs = services?.heartbeatMs ?? 15_000

    async function guarded<T extends object>(
        context: {
            user: { id: string }
            authMethod: string
            apiKeyName?: string | null | undefined
            apiKeyProjectIds?: readonly string[] | null | undefined
            apiKeyPermissions?: Parameters<typeof capabilitiesForPermissions>[0] | null | undefined
            params: { id?: string }
            body: unknown
        },
        run: (userId: string) => Promise<T>,
        /** What this asks of a bot, it does with the rights of the person: the key needs them too. */
        through: 'bot' | null = null,
        /**
         * Only accepting a card needs a working model. Reading a bot, its memory, its waking
         * and its cards, writing to it, pausing it and removing it do not: with no assistant
         * configured the person can still see, export, erase and remove what is theirs.
         */
        needsRuntime = false
    ) {
        const userId = context.user.id
        if (!services) return problem(404, 'assistant_off', 'The assistant is not configured')
        if (await options.requiresTwoFactorSetup?.(userId))
            return problem(
                403,
                'two_factor_setup_required',
                'Two-factor authentication must be set up before accessing Postdot'
            )
        if (needsRuntime && options.runtime()?.enabled() !== true)
            return problem(404, 'assistant_off', 'The assistant is not configured')
        try {
            if (context.authMethod === 'user_api_key') {
                const { apiKeyProjectIds: ids, params, body } = context
                if (
                    context.apiKeyName === studioAssistantKeyName ||
                    (isRecord(body) &&
                        ('level' in body ||
                            'remember' in body ||
                            'bot' in body ||
                            'families' in body))
                )
                    return problem(403, 'forbidden', personal)
                if (through === 'bot') {
                    const held = capabilitiesForPermissions(context.apiKeyPermissions ?? null)
                    if (held !== 'all' && !botActs.every(right => held.includes(right)))
                        return problem(403, 'insufficient_api_key_permissions', actsForYou)
                }
                if (ids != null) {
                    if (params?.id !== undefined) {
                        const dot = await options.memory.read(userId, params.id)
                        if (!covers(ids, dot.allProjects ? 'all' : dot.projectIds))
                            return problem(404, 'dot_missing', 'This bot was not found.')
                    }
                    if (
                        isRecord(body) &&
                        (params?.id === undefined || body.projects !== undefined) &&
                        !covers(ids, readProjects(body.projects ?? 'all'))
                    )
                        return problem(404, 'dot_project', 'This project is not available.')
                }
            }
            return await run(userId)
        } catch (error) {
            if (error instanceof DotError)
                return problem(statusOf[error.code], error.code, error.message)
            if (error instanceof AssistantToolError)
                return problem(400, 'dot_invalid', error.message)
            if (error instanceof AssistantBudgetError)
                return problem(429, 'assistant_budget_exceeded', error.message)
            if (error instanceof AssistantModelError)
                return problem(409, 'assistant_model_unavailable', error.message)
            if (error instanceof AssistantOffError)
                return problem(404, 'assistant_off', 'The assistant is not configured')
            if (error instanceof AssistantStoppingError) return assistantUnavailable('handover')
            if (error instanceof AssistantRuntimeUnavailableError)
                return assistantUnavailable('runtime_unavailable')
            throw error
        }
    }

    async function freeNames(userId: string, names: string | null) {
        if (names === null) return {}
        const asked = names.slice(0, 500).split(',').filter(Boolean).slice(0, 20)
        return { free: await options.life.freeNames(userId, asked) }
    }

    /** The model a dot uses now, in the id the settings pages name. */
    function modelUsedOf(dot: DotRecord): string | null {
        const active = options.settings.current()
        if (active === undefined) return null
        const own =
            dot.model === null
                ? undefined
                : resolveAssistantSelection(
                      active,
                      dot.connectionId ?? active.defaultConnectionId,
                      dot.model
                  )
        const fallback = resolveAssistantSelection(
            active,
            active.defaultConnectionId,
            active.defaultModel
        )
        return (own ?? fallback)?.model ?? null
    }

    /** A notice of Postdot as the person reads it, with the values it was written with. */
    function noticeText(line: DotLineRecord, name: string, locale: string | null): string {
        let vars: { readonly model?: string | null; readonly used?: string | null } = {}
        if (line.text === 'model_changed' || line.text === 'model_missing') {
            try {
                const parsed = JSON.parse(line.cause ?? '{}') as {
                    model?: string | null
                    used?: string | null
                }
                vars = { model: parsed.model ?? null, used: parsed.used ?? null }
            } catch {
                vars = {}
            }
        }
        return dotNotice(line.text, name, locale, vars)
    }

    async function view(dot: DotRecord) {
        const turn = await options.life.turnOf(dot)
        const waiting = await options.life.waitingForThem(dot.id)
        const locale = (await options.language?.(dot.userId)) ?? dot.language
        return {
            id: dot.id,
            name: dot.name,
            face: dot.face,
            state: dot.state,
            projects: dot.allProjects ? ('all' as const) : dot.projectIds,
            manner: dot.manner,
            purpose: dot.purpose,
            initiative: dot.initiative,
            learning: dot.learning,
            /** Whether it learns now: the memory switch of the installation counts too. */
            learns: options.memory.learns(dot),
            connectionId: dot.connectionId,
            model: dot.model,
            /** What it uses now: the chosen model, or the default when that one is gone. */
            modelUsed: modelUsedOf(dot),
            reasoningLevel: dot.reasoningLevel,
            memoryConnectionId: dot.memoryConnectionId,
            memoryModel: dot.memoryModel,
            timeZone: (await options.life.waking(dot.userId, dot.id)).timeZone,
            quiet: dot.quietFrom === null ? null : { from: dot.quietFrom, to: dot.quietTo },
            channels: dot.channels,
            monthlyTokens: dot.monthlyTokens,
            spentTokens: await options.life.spent(dot.id),
            /** The last message it read: a turn may end without an answer. */
            seenLineId: dot.heardLineId,
            /** What waits for the person: messages they did not see, and cards without an answer. */
            unread:
                waiting.first === null || waiting.last === null
                    ? null
                    : {
                          count: waiting.unread,
                          lineId: waiting.first.id,
                          at: waiting.last.saidAt,
                          text: shorten(
                              waiting.last.kind === 'notice'
                                  ? noticeText(waiting.last, dot.name, locale)
                                  : waiting.last.text,
                              160
                          ),
                      },
            waitingCards: waiting.cards,
            working: turn === null ? null : { kind: turn.kind, startedAt: turn.startedAt },
            /** Its browser: the session to watch, and the project it works in now. */
            browser: {
                session: dotBrowserSession(dot.id),
                projectId: options.life.browsing(dot.id),
            },
            createdAt: dot.createdAt,
        }
    }

    function lineView(
        line: DotLineRecord,
        name: string,
        locale: string | null,
        taught?: ReadonlyMap<number, readonly string[]>,
        pages?: ReadonlyMap<number, readonly SourcePage[]>
    ) {
        const read = pages?.get(line.id)
        const kept = line.author === 'person' ? taught?.get(line.id) : undefined
        return {
            id: line.id,
            kind: line.kind,
            author: line.author,
            text: line.kind === 'notice' ? noticeText(line, name, locale) : line.text,
            cause: line.kind === 'did' ? null : readCause(line.cause),
            ...(line.kind === 'did' ? { about: line.cause } : {}),
            ...(line.block === null
                ? {}
                : { block: readAssistantBlock(JSON.parse(line.block)) ?? null }),
            /** Which notice of Postdot it is: only some of them can be tried again. */
            ...(line.kind === 'notice' ? { notice: line.text } : {}),
            /** What the bot keeps from this message. */
            ...(kept === undefined ? {} : { kept: kept.slice(0, 5) }),
            /** The pages of its sources this answer stands on. */
            ...(read === undefined ? {} : { pages: read }),
            projectId: line.projectId,
            cardId: line.cardId,
            saidAt: line.saidAt,
        }
    }

    /** The settings in a body, checked; what is not there stays as it is. */
    function readSettings(body: Body) {
        const active = options.settings.current()
        const chosen = (connection: unknown, model: unknown) => {
            if (model === null) return { connectionId: null, model: null }
            const connectionId =
                connection == null
                    ? (active?.defaultConnectionId ?? '')
                    : text(connection, 'a connection')
            const id = text(model, 'a model')
            if (
                active === undefined ||
                resolveAssistantSelection(active, connectionId, id) === undefined
            )
                throw new AssistantModelError('This model is unavailable. Choose an enabled model.')
            return { connectionId, model: id }
        }
        const conversation =
            body.model === undefined ? undefined : chosen(body.connectionId, body.model)
        const reading =
            body.memoryModel === undefined
                ? undefined
                : chosen(body.memoryConnectionId, body.memoryModel)
        const quiet = body.quiet
        return {
            ...(body.name === undefined ? {} : { name: text(body.name, 'a name') }),
            ...(body.face === undefined ? {} : { face: drawnFace(body.face) }),
            ...(body.projects === undefined ? {} : { projects: readProjects(body.projects) }),
            ...(body.learning === undefined ? {} : { learning: flag(body.learning, 'learning') }),
            ...(body.manner === undefined
                ? {}
                : {
                      manner: orNull(body.manner, value => {
                          const manner = text(value, 'a text').trim()
                          if (manner.length > 1_000)
                              throw invalid('Say how it should be in up to 1,000 characters.')
                          return manner === '' ? null : manner
                      }),
                  }),
            ...(body.purpose === undefined
                ? {}
                : {
                      purpose: orNull(body.purpose, value => {
                          const purpose = plain(text(value, 'a sentence'))
                          if (purpose.length > botPurposeMax)
                              throw invalid(
                                  `Say what it takes care of in up to ${botPurposeMax} characters.`
                              )
                          return purpose === '' ? null : purpose
                      }),
                  }),
            ...(body.initiative === undefined
                ? {}
                : { ...options.life.chosenInitiative(readInitiative(body.initiative)) }),
            ...conversation,
            ...(reading === undefined
                ? {}
                : { memoryConnectionId: reading.connectionId, memoryModel: reading.model }),
            ...(body.reasoningLevel === undefined
                ? {}
                : {
                      reasoningLevel: orNull(body.reasoningLevel, value => {
                          if (!isAssistantReasoningLevel(value))
                              throw invalid('Choose a reasoning level.')
                          return value
                      }),
                  }),
            ...(body.timeZone === undefined
                ? {}
                : {
                      timeZone: orNull(body.timeZone, value => {
                          const zone = text(value, 'a time zone')
                          if (!isValidAutomationTimeZone(zone))
                              throw invalid('That time zone is not known. Choose another one.')
                          return zone
                      }),
                  }),
            ...(quiet === undefined
                ? {}
                : quiet === null
                  ? { quietFrom: null, quietTo: null }
                  : {
                        quietFrom: whole(isRecord(quiet) ? quiet.from : null, 0, 1439, 'a minute'),
                        quietTo: whole(isRecord(quiet) ? quiet.to : null, 0, 1439, 'a minute'),
                    }),
            ...(body.channels === undefined
                ? {}
                : {
                      channels: orNull(body.channels, value => {
                          if (
                              !Array.isArray(value) ||
                              value.length > 10 ||
                              value.some(item => typeof item !== 'string')
                          )
                              throw invalid('Choose the channels, or null to follow your alerts.')
                          return value as string[]
                      }),
                  }),
            ...(body.monthlyTokens === undefined
                ? {}
                : {
                      monthlyTokens: orNull(body.monthlyTokens, value =>
                          whole(value, 0, 1_000_000_000, 'a number of tokens')
                      ),
                  }),
        }
    }

    const wakeupInput = (body: Body): WakeupInput => {
        const { rhythm } = body
        if (rhythm !== 'once' && rhythm !== 'daily' && rhythm !== 'weekly')
            throw invalid('Choose once, daily or weekly.')
        return {
            rhythm,
            at: text(body.at, 'a time'),
            ...(body.weekday === undefined ? {} : { weekday: text(body.weekday, 'a weekday') }),
            why: text(body.why, 'a reason'),
        }
    }

    const root = '/api/assistant/dots' as const
    const one = '/api/assistant/dots/:id' as const
    return app
        .get(
            root,
            operation(
                'listBots',
                'List your bots',
                'Use bot:read for reads and bot:write for changes. A key limited to certain projects sees only bots assigned entirely to those projects. Bots assigned to all projects require a key for all projects.'
            ),
            ctx =>
                guarded(ctx, async userId => ({
                    // Which of these names nobody here has: what a new bot may be called.
                    ...(ctx.authMethod === 'session' &&
                        (await freeNames(
                            userId,
                            new URL(ctx.request.url).searchParams.get('names')
                        ))),
                    dots: await Promise.all(
                        (await options.memory.list(userId))
                            .filter(dot =>
                                covers(
                                    ctx.apiKeyProjectIds,
                                    dot.allProjects ? 'all' : dot.projectIds
                                )
                            )
                            .map(view)
                    ),
                    stopped: await options.life.stopped(),
                    /** The most bots one person may have on this installation. */
                    most: await options.life.most(),
                }))
        )
        .post(
            root,
            {
                ...operation('createBot', 'Create a bot', personal),
                body: Type.Object(
                    { ...settings, name: Type.String(), face: Type.String() },
                    { additionalProperties: true }
                ),
            },
            ctx =>
                guarded(
                    ctx,
                    async userId => {
                        const body: Body = ctx.body
                        const { name, face, projects, ...rest } = readSettings(body)
                        let level: PermissionLevel | undefined
                        if (body.level !== undefined) {
                            if (!isPermissionLevel(body.level)) throw invalid('Choose a level.')
                            level = body.level
                        }
                        const dot = await options.life.create(
                            userId,
                            {
                                name: name ?? '',
                                face: face ?? '',
                                projects: projects ?? 'all',
                            },
                            { ...rest, ...readLanguage(body) },
                            level
                        )
                        return Response.json(await view(dot), { status: 201 })
                    },
                    'bot'
                )
        )
        .get(one, operation('getBot', 'Read a bot and its current activity'), ctx =>
            guarded(ctx, async userId => view(await options.memory.read(userId, ctx.params.id)))
        )
        .patch(
            one,
            { ...operation('updateBot', 'Change a bot', personal), body: Type.Object(settings) },
            ctx =>
                guarded(
                    ctx,
                    async userId => {
                        const { purpose } = await options.memory.read(userId, ctx.params.id)
                        const dot = await options.memory.update(
                            userId,
                            ctx.params.id,
                            readSettings(ctx.body)
                        )
                        await options.life.renewed(dot)
                        if (dot.purpose !== purpose) options.life.purposeChanged(dot)
                        return view(await options.memory.read(userId, ctx.params.id))
                    },
                    'bot'
                )
        )
        .delete(one, operation('removeBot', 'Remove a bot'), ctx =>
            guarded(ctx, async userId => {
                await options.life.remove(userId, ctx.params.id)
                return { ok: true }
            })
        )
        .get(`${one}/picture`, hidden, ctx =>
            guarded(ctx, async userId => {
                const picture = await options.life.picture(userId, ctx.params.id)
                return picture === null
                    ? problem(404, 'dot_missing', 'This bot has no picture.')
                    : new Response(Buffer.from(picture, 'base64'), {
                          headers: {
                              'content-type': 'image/webp',
                              'cache-control': 'private, max-age=31536000, immutable',
                              'x-content-type-options': 'nosniff',
                              'content-security-policy':
                                  "default-src 'none'; frame-ancestors 'none'",
                          },
                      })
            })
        )
        .put(`${one}/picture`, hidden, ctx =>
            guarded(ctx, async userId => {
                const sent = await extractUploadedImageBytes(ctx.request)
                if (!sent.ok) return problem(sent.status, sent.code, sent.message)
                try {
                    const { bytes } = await processIdentityImage(sent.bytes)
                    await options.life.setPicture(
                        userId,
                        ctx.params.id,
                        Buffer.from(bytes).toString('base64')
                    )
                } catch (error) {
                    if (error instanceof IdentityImageValidationError)
                        return problem(400, error.code, error.message)
                    throw error
                }
                return view(await options.memory.read(userId, ctx.params.id))
            })
        )
        .post(`${one}/read`, hidden, ctx =>
            guarded(ctx, async userId => {
                const { lineId } = await readBody(ctx.request)
                await options.life.read(
                    userId,
                    ctx.params.id,
                    whole(lineId, 1, Number.MAX_SAFE_INTEGER, 'a line')
                )
                return { ok: true }
            })
        )
        .post(`${one}/pause`, operation('pauseBot', 'Pause a bot'), ctx =>
            guarded(ctx, async userId => {
                await options.life.pause(userId, ctx.params.id)
                return view(await options.memory.read(userId, ctx.params.id))
            })
        )
        .post(`${one}/resume`, operation('resumeBot', 'Resume a bot'), ctx =>
            guarded(ctx, async userId => {
                await options.life.resume(userId, ctx.params.id)
                return view(await options.memory.read(userId, ctx.params.id))
            })
        )
        .post(`${one}/stop`, hidden, ctx =>
            guarded(ctx, async userId => {
                await options.life.stop(userId, ctx.params.id)
                return { ok: true }
            })
        )
        .post(`${one}/retry`, hidden, ctx =>
            guarded(ctx, async userId =>
                (await options.life.retry(userId, ctx.params.id))
                    ? { ok: true }
                    : problem(409, 'dot_card', 'There is nothing to try again.')
            )
        )
        .get(
            `${one}/lines`,
            {
                ...operation('listBotLines', 'Read a page of the conversation with a bot'),
                query: Type.Object({
                    before: Type.Optional(Type.String()),
                    after: Type.Optional(Type.String()),
                    at: Type.Optional(
                        Type.String({
                            description:
                                'A time in milliseconds: the page around the first line said from then on.',
                        })
                    ),
                    limit: Type.Optional(Type.String()),
                }),
            },
            ctx =>
                guarded(ctx, async userId => {
                    const query = new URL(ctx.request.url).searchParams
                    const before = query.get('before')
                    const after = query.get('after')
                    const { lines, cards, pages } = await options.life.lines(
                        userId,
                        ctx.params.id,
                        before === null
                            ? undefined
                            : whole(Number(before), 1, Number.MAX_SAFE_INTEGER, 'a line'),
                        whole(Number(query.get('limit') ?? 50), 1, 100, 'a limit'),
                        after === null
                            ? undefined
                            : whole(Number(after), 0, Number.MAX_SAFE_INTEGER, 'a line'),
                        query.get('at') === null
                            ? undefined
                            : whole(Number(query.get('at')), 0, Number.MAX_SAFE_INTEGER, 'a time')
                    )
                    const { name, language } = await options.memory.read(userId, ctx.params.id)
                    const locale = (await options.language?.(userId)) ?? language
                    const taught = await options.life.taught(ctx.params.id)
                    return {
                        lines: lines.map(line => lineView(line, name, locale, taught, pages)),
                        cards: cards.map(cardView),
                    }
                })
        )
        .get(
            `${one}/lines/search`,
            {
                ...operation(
                    'searchBotLines',
                    'Search the conversation with a bot',
                    'Finds words in messages and in the posts shown, whatever the case and accents. Read around a result with listBotLines and its at parameter.'
                ),
                query: Type.Object({
                    q: Type.String({
                        description: 'The words to find, as they were written.',
                    }),
                    limit: Type.Optional(Type.String()),
                }),
            },
            ctx =>
                guarded(ctx, async userId => {
                    const query = new URL(ctx.request.url).searchParams
                    const words = text(query.get('q'), 'words to find')
                    const limit = whole(Number(query.get('limit') ?? 50), 1, 500, 'a limit')
                    const { name, language } = await options.memory.read(userId, ctx.params.id)
                    const locale = (await options.language?.(userId)) ?? language
                    return options.life.findLines(
                        userId,
                        ctx.params.id,
                        words.slice(0, 200),
                        limit,
                        line => noticeText(line, name, locale)
                    )
                })
        )
        .post(
            `${one}/messages`,
            {
                ...operation(
                    'sendBotMessage',
                    'Send a message to a bot',
                    'Read lines after the returned lineId. When seenLineId reaches it and working is null, the bot has finished and may have stayed silent.'
                ),
                body: Type.Object({ text: Type.String(), language: Type.Optional(Type.String()) }),
            },
            ctx =>
                guarded(
                    ctx,
                    async userId => {
                        const body: Body = ctx.body
                        return {
                            lineId: await options.life.write(
                                userId,
                                ctx.params.id,
                                text(body.text, 'a message'),
                                {
                                    ...readLanguage(body),
                                }
                            ),
                        }
                    },
                    'bot'
                )
        )
        .delete(`${one}/lines/:line`, hidden, ctx =>
            guarded(ctx, async userId => {
                const line = whole(Number(ctx.params.line), 1, Number.MAX_SAFE_INTEGER, 'a line')
                return (await options.life.erase(userId, ctx.params.id, line))
                    ? { ok: true }
                    : problem(404, 'dot_missing', 'This message was not found.')
            })
        )
        .get(`${one}/cards`, operation('listBotCards', 'List cards waiting for your answer'), ctx =>
            guarded(ctx, async userId => ({
                cards: (await options.life.waitingCards(userId, ctx.params.id)).map(cardView),
            }))
        )
        .post(
            `${one}/cards/:card`,
            {
                ...operation(
                    'answerBotCard',
                    'Accept or refuse a card once',
                    'Pass the seen value from the card when approving a draft. A person approves proposed bots. A project-limited key cannot approve a new project. ' +
                        personal
                ),
                body: Type.Object(
                    {
                        allow: Type.Boolean(),
                        reason: Type.Optional(Type.String()),
                        seen: Type.Optional(Type.String()),
                    },
                    { additionalProperties: true }
                ),
            },
            ctx =>
                guarded(
                    ctx,
                    async userId => {
                        const body: Body = ctx.body
                        const card = await options.life.answerCard(
                            userId,
                            ctx.params.id,
                            ctx.params.card,
                            {
                                fromKey: ctx.authMethod === 'user_api_key',
                                scoped: ctx.apiKeyProjectIds != null,
                                allow: flag(body.allow, 'allow'),
                                ...(body.reason === undefined
                                    ? {}
                                    : { reason: text(body.reason, 'a reason').slice(0, 1_000) }),
                                remember: body.remember === true,
                                ...(typeof body.seen === 'string' ? { seen: body.seen } : {}),
                                ...(body.bot === undefined ? {} : { bot: botChoice(body.bot) }),
                            }
                        )
                        return cardView(card)
                    },
                    isRecord(ctx.body) && ctx.body.allow === true ? 'bot' : null,
                    isRecord(ctx.body) && ctx.body.allow === true
                )
        )
        .post(`${one}/cards/:card/restore`, hidden, ctx =>
            guarded(ctx, userId => options.life.takeBack(userId, ctx.params.id, ctx.params.card))
        )
        .get(
            `${one}/waking`,
            operation('listBotWakeups', 'List a bot’s wake-ups and watches'),
            ctx => guarded(ctx, userId => options.life.waking(userId, ctx.params.id))
        )
        .post(`${one}/wakeups`, hidden, ctx =>
            guarded(ctx, async userId =>
                options.life.setWakeup(
                    userId,
                    ctx.params.id,
                    wakeupInput(await readBody(ctx.request))
                )
            )
        )
        .put(`${one}/wakeups/:wakeup`, hidden, ctx =>
            guarded(ctx, async userId =>
                options.life.setWakeup(userId, ctx.params.id, {
                    ...wakeupInput(await readBody(ctx.request)),
                    id: ctx.params.wakeup,
                })
            )
        )
        .post(`${one}/watches`, hidden, ctx =>
            guarded(ctx, async userId => {
                const body = await readBody(ctx.request)
                const kind = watchKinds.find(item => item === body.kind)
                if (kind === undefined) throw invalid('Choose what to watch.')
                return options.life.addWatch(userId, ctx.params.id, {
                    kind,
                    projectId: body.projectId == null ? null : text(body.projectId, 'a project'),
                    feedId: body.feedId == null ? null : text(body.feedId, 'a feed'),
                    afterHours:
                        body.afterHours == null ? null : whole(body.afterHours, 1, 1_440, 'hours'),
                    why: text(body.why, 'a reason'),
                })
            })
        )
        .delete(
            `${one}/waking/:waking`,
            operation('stopBotWakeup', 'Stop a wake-up or watch'),
            ctx =>
                guarded(ctx, async userId =>
                    (await options.life.removeWaking(userId, ctx.params.id, ctx.params.waking))
                        ? { ok: true }
                        : problem(404, 'dot_missing', 'This was not found.')
                )
        )
        .get(`${one}/memory`, operation('listBotMemory', 'Read what a bot remembers'), ctx =>
            guarded(ctx, async userId => {
                const entries = await options.memory.entries(userId, ctx.params.id)
                const refusals = await options.life.refusals(
                    ctx.params.id,
                    entries.flatMap(entry => entry.messageId ?? [])
                )
                return {
                    learns: options.memory.learns(await options.memory.read(userId, ctx.params.id)),
                    directions: await options.memory.directions(userId, ctx.params.id),
                    entries: entries.map(entry => ({
                        ...entryView(entry),
                        onRefusal: entry.messageId !== null && refusals.has(entry.messageId),
                    })),
                }
            })
        )
        .get(`${one}/memory/export`, hidden, ctx =>
            guarded(ctx, async userId =>
                Response.json(await options.memory.export(userId, ctx.params.id), {
                    headers: { 'content-disposition': 'attachment; filename="dot-memory.json"' },
                })
            )
        )
        .delete(`${one}/memory`, hidden, ctx =>
            guarded(ctx, async userId => {
                await options.memory.forgetEverything(userId, ctx.params.id)
                return { ok: true }
            })
        )
        .patch(
            `${one}/memory/:entry`,
            {
                ...operation('correctBotMemory', 'Correct one fact a bot remembers'),
                body: Type.Object({
                    statement: Type.String(),
                    private: Type.Optional(Type.Boolean()),
                    privateTerms: Type.Optional(Type.Array(Type.String())),
                    expiresAt: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
                }),
            },
            ctx =>
                guarded(
                    ctx,
                    async userId => {
                        const body: Body = ctx.body
                        return entryView(
                            await options.memory.correct(userId, ctx.params.id, ctx.params.entry, {
                                statement: text(body.statement, 'a fact'),
                                ...(body.private === undefined
                                    ? {}
                                    : { private: flag(body.private, 'private') }),
                                ...(body.privateTerms === undefined
                                    ? {}
                                    : {
                                          privateTerms: Array.isArray(body.privateTerms)
                                              ? body.privateTerms
                                                    .slice(0, 20)
                                                    .map(term => text(term, 'a word').slice(0, 80))
                                              : [],
                                      }),
                                ...(body.expiresAt === undefined
                                    ? {}
                                    : {
                                          expiresAt: orNull(body.expiresAt, value =>
                                              whole(value, 0, Number.MAX_SAFE_INTEGER, 'a time')
                                          ),
                                      }),
                            })
                        )
                    },
                    'bot'
                )
        )
        .delete(
            `${one}/memory/:entry`,
            operation('eraseBotMemory', 'Erase one fact a bot remembers'),
            ctx =>
                guarded(ctx, userId =>
                    options.life.forget(
                        userId,
                        ctx.params.id,
                        ctx.params.entry,
                        new URL(ctx.request.url).searchParams.get('messages') === 'true'
                    )
                )
        )
        .post(`${one}/memory/:entry/untidy`, hidden, ctx =>
            guarded(ctx, async userId =>
                (await options.work.undoTidy(userId, ctx.params.id, ctx.params.entry))
                    ? { ok: true }
                    : problem(409, 'dot_card', 'There is nothing to put back.')
            )
        )
        .put(`${one}/directions/:project`, hidden, ctx =>
            guarded(ctx, async userId => {
                const { statement } = await readBody(ctx.request)
                await options.memory.setDirection(
                    userId,
                    ctx.params.id,
                    ctx.params.project,
                    orNull(statement, value => text(value, 'a direction'))
                )
                return { ok: true }
            })
        )
        .get(
            `${one}/permissions`,
            operation(
                'getBotPermissions',
                'Read what a bot may do alone in each project',
                personal
            ),
            ctx =>
                guarded(ctx, async userId => ({
                    projects: (await options.life.permissions(userId, ctx.params.id)).map(
                        ({ projectId, name, choices }) => {
                            const effective = Object.fromEntries(
                                permissionFamilies.map(family => [
                                    family,
                                    choices[family]?.choice ?? defaultPermissions[family],
                                ])
                            ) as Record<PermissionFamily, 'ask' | 'alone'>
                            return {
                                projectId,
                                name,
                                level: levelOfChoices(effective),
                                families: permissionFamilies.map(family => ({
                                    family,
                                    choice: effective[family],
                                    chosenAt: choices[family]?.chosenAt ?? null,
                                })),
                            }
                        }
                    ),
                }))
        )
        .post(
            `${one}/permissions`,
            {
                ...operation(
                    'requestBotPermissions',
                    'Request a bot permission level',
                    'Choose one project or all current projects. Tighter limits apply immediately. Only the person can approve more freedom.'
                ),
                body: Type.Object(
                    {
                        project: Type.String({ description: 'Project id, name or all.' }),
                        to: Type.Union([
                            Type.Literal('each'),
                            Type.Literal('essential'),
                            Type.Literal('alone'),
                        ]),
                    },
                    { additionalProperties: false }
                ),
            },
            ctx =>
                guarded(
                    ctx,
                    userId =>
                        options.life.requestPermissions(
                            userId,
                            ctx.params.id,
                            ctx.body.project,
                            ctx.body.to
                        ),
                    'bot'
                )
        )
        .put(`${one}/permissions/:project`, hidden, ctx =>
            guarded(ctx, async userId => {
                const body = await readBody(ctx.request)
                const choices: Partial<Record<PermissionFamily, 'ask' | 'alone' | null>> = {}
                if (body.level !== undefined) {
                    if (!isPermissionLevel(body.level)) throw invalid('Choose a level.')
                    Object.assign(choices, choicesOfLevel(body.level))
                }
                for (const [family, choice] of Object.entries(
                    isRecord(body.families) ? body.families : {}
                )) {
                    if (
                        !isPermissionFamily(family) ||
                        (choice !== null && !isPermissionChoice(choice))
                    )
                        throw invalid('Choose ask or alone.')
                    choices[family] = choice
                }
                await options.life.setPermissions(
                    userId,
                    ctx.params.id,
                    ctx.params.project,
                    choices
                )
                return { ok: true }
            })
        )
        .get(`${one}/stream`, hidden, ctx =>
            guarded(ctx, async userId => {
                await options.memory.read(userId, ctx.params.id)
                return stream(ctx.request, userId, ctx.params.id)
            })
        )

    /**
     * What changes in the conversation, as it happens: `change` says what to read again, `frame`
     * carries an answer being written, and only when the person waits for it.
     */
    function stream(request: Request, userId: string, dotId: string): Response {
        keepResponseAliveBeyondIdleTimeout(request)
        const encoder = new TextEncoder()
        const abort = new AbortController()
        const body = new ReadableStream<Uint8Array>({
            start(controller) {
                const write = (event: string, data: object) => {
                    try {
                        controller.enqueue(
                            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
                        )
                    } catch {
                        abort.abort()
                    }
                }
                const close = () => {
                    if (abort.signal.aborted) return
                    abort.abort()
                    controller.close()
                }
                let following: { readonly id: string; readonly end: AbortController } | undefined
                const follow = async () => {
                    const dot = (await options.memory.list(userId)).find(item => item.id === dotId)
                    if (dot === undefined) return close()
                    const turn = await options.life.turnOf(dot)
                    if (following !== undefined && following.id !== turn?.id) {
                        following.end.abort()
                        following = undefined
                        write('frame', { running: false })
                    }
                    if (turn === null || turn.conversationId === null || following) return
                    const end = new AbortController()
                    following = { id: turn.id, end }
                    const attended = turn.kind === 'first' || turn.kind === 'person'
                    write('frame', { running: true })
                    const spoken = streamed(await options.life.speaking(dot, turn))
                    await options.runtime()?.watch(
                        userId,
                        turn.conversationId,
                        ({ activity, partial, serverNow }) => {
                            const written =
                                attended && partial !== undefined ? spoken(partial) : undefined
                            if (activity !== undefined || written !== undefined)
                                write('frame', {
                                    ...(activity === undefined ? {} : { activity, serverNow }),
                                    ...(written === undefined ? {} : { partial: written }),
                                })
                        },
                        AbortSignal.any([abort.signal, end.signal]),
                        () => {}
                    )
                }
                const watchTurn = () => void follow().catch(() => {})
                const stop = options.life.listen((who, which, change) => {
                    if (who !== userId || which !== dotId) return
                    write('change', { change })
                    if (change === 'turn') watchTurn()
                })
                // The session was read once, at open: read it again on every beat, so signing out
                // also ends an open stream.
                const heartbeat = setInterval(() => {
                    void assistantUserId(options.auth, request)
                        .catch(() => null)
                        .then(current => (current === userId ? write('keepalive', {}) : close()))
                }, heartbeatMs)
                abort.signal.addEventListener(
                    'abort',
                    () => {
                        clearInterval(heartbeat)
                        stop()
                    },
                    { once: true }
                )
                write('change', { change: 'dot' })
                watchTurn()
            },
            cancel() {
                abort.abort()
            },
        })
        return new Response(body, {
            headers: {
                'cache-control': 'no-cache, no-store',
                connection: 'keep-alive',
                'content-type': 'text/event-stream; charset=utf-8',
                'x-accel-buffering': 'no',
            },
        })
    }
}
