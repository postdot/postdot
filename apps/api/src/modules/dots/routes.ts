import type { PostdotAuth } from '@postdot/auth'
import {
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
import { Elysia } from 'elysia'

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
import { assistantUnauthorized, assistantUserId } from '../assistant/session'
import {
    isAssistantReasoningLevel,
    resolveAssistantSelection,
    type AssistantActiveConfig,
} from '../assistant/settings'
import { AssistantToolError, isRecord } from '../assistant/tool-support'
import { AssistantBudgetError } from '../assistant/usage'
import { extractUploadedImageBytes } from '../identity-images/shared'
import { readBotChoice } from './bots'
import { streamed } from './dashes'
import { pictureFace, readCause, type DotLife } from './life'
import { DotError, type DotMemory } from './memory'
import { plain, shorten } from './text'
import { watchKinds, type WakeupInput } from './waking'
import { dotNotice, dotNoticeLocales } from './words'
import type { DotWork } from './work'

/**
 * The dots of the signed-in person. Like the conversations of the Assistant, these routes are the
 * transport of Postdot's own clients: a session only, and nothing in the API reference. They live
 * under the Assistant's path, so any server hands them to the one that holds the conversations.
 */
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

const hidden = { detail: { hide: true } }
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

export function createDotRoutes(options: DotRoutesOptions) {
    const { life, memory, work } = options
    const heartbeatMs = options.heartbeatMs ?? 15_000

    async function guarded(
        request: Request,
        run: (userId: string) => Promise<Response | object>
    ): Promise<Response | object> {
        const userId = await assistantUserId(options.auth, request)
        if (userId === null) return assistantUnauthorized()
        if (await options.requiresTwoFactorSetup?.(userId))
            return problem(
                403,
                'two_factor_setup_required',
                'Two-factor authentication must be set up before accessing Postdot'
            )
        if (options.runtime()?.enabled() !== true)
            return problem(404, 'assistant_off', 'The assistant is not configured')
        try {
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
        return { free: await life.freeNames(userId, asked) }
    }

    async function view(dot: DotRecord) {
        const turn = await life.turnOf(dot)
        const waiting = await life.waitingForThem(dot.id)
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
            learns: memory.learns(dot),
            connectionId: dot.connectionId,
            model: dot.model,
            reasoningLevel: dot.reasoningLevel,
            memoryConnectionId: dot.memoryConnectionId,
            memoryModel: dot.memoryModel,
            timeZone: (await life.waking(dot.userId, dot.id)).timeZone,
            quiet: dot.quietFrom === null ? null : { from: dot.quietFrom, to: dot.quietTo },
            channels: dot.channels,
            monthlyTokens: dot.monthlyTokens,
            spentTokens: await life.spent(dot.id),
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
                                  ? dotNotice(waiting.last.text, dot.name, locale)
                                  : waiting.last.text,
                              160
                          ),
                      },
            waitingCards: waiting.cards,
            working: turn === null ? null : { kind: turn.kind, startedAt: turn.startedAt },
            /** Its browser: the session to watch, and the project it works in now. */
            browser: { session: dotBrowserSession(dot.id), projectId: life.browsing(dot.id) },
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
            text: line.kind === 'notice' ? dotNotice(line.text, name, locale) : line.text,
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
                : { ...life.chosenInitiative(readInitiative(body.initiative)) }),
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
    return new Elysia({ name: 'postdot-dots' })
        .get(root, hidden, ({ request }) =>
            guarded(request, async userId => ({
                // Which of these names nobody here has: what a new bot may be called.
                ...(await freeNames(userId, new URL(request.url).searchParams.get('names'))),
                dots: await Promise.all((await memory.list(userId)).map(view)),
                stopped: await life.stopped(),
                /** The most bots one person may have on this installation. */
                most: await life.most(),
            }))
        )
        .post(root, hidden, ({ request }) =>
            guarded(request, async userId => {
                const body = await readBody(request)
                const { name, face, projects, ...rest } = readSettings(body)
                let level: PermissionLevel | undefined
                if (body.level !== undefined) {
                    if (!isPermissionLevel(body.level)) throw invalid('Choose a level.')
                    level = body.level
                }
                const dot = await life.create(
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
            })
        )
        .get(one, hidden, ({ request, params }) =>
            guarded(request, async userId => view(await memory.read(userId, params.id)))
        )
        .patch(one, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const { purpose } = await memory.read(userId, params.id)
                const dot = await memory.update(
                    userId,
                    params.id,
                    readSettings(await readBody(request))
                )
                await life.renewed(dot)
                if (dot.purpose !== purpose) life.purposeChanged(dot)
                return view(await memory.read(userId, params.id))
            })
        )
        .delete(one, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                await life.remove(userId, params.id)
                return { ok: true }
            })
        )
        .get(`${one}/picture`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const picture = await life.picture(userId, params.id)
                return picture === null
                    ? problem(404, 'dot_missing', 'This dot has no picture.')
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
        .put(`${one}/picture`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const sent = await extractUploadedImageBytes(request)
                if (!sent.ok) return problem(sent.status, sent.code, sent.message)
                try {
                    const { bytes } = await processIdentityImage(sent.bytes)
                    await life.setPicture(userId, params.id, Buffer.from(bytes).toString('base64'))
                } catch (error) {
                    if (error instanceof IdentityImageValidationError)
                        return problem(400, error.code, error.message)
                    throw error
                }
                return view(await memory.read(userId, params.id))
            })
        )
        .post(`${one}/read`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const { lineId } = await readBody(request)
                await life.read(
                    userId,
                    params.id,
                    whole(lineId, 1, Number.MAX_SAFE_INTEGER, 'a line')
                )
                return { ok: true }
            })
        )
        .post(`${one}/pause`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                await life.pause(userId, params.id)
                return view(await memory.read(userId, params.id))
            })
        )
        .post(`${one}/resume`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                await life.resume(userId, params.id)
                return view(await memory.read(userId, params.id))
            })
        )
        .post(`${one}/stop`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                await life.stop(userId, params.id)
                return { ok: true }
            })
        )
        .post(`${one}/retry`, hidden, ({ request, params }) =>
            guarded(request, async userId =>
                (await life.retry(userId, params.id))
                    ? { ok: true }
                    : problem(409, 'dot_card', 'There is nothing to try again.')
            )
        )
        .get(`${one}/lines`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const query = new URL(request.url).searchParams
                const before = query.get('before')
                const { lines, cards, pages } = await life.lines(
                    userId,
                    params.id,
                    before === null
                        ? undefined
                        : whole(Number(before), 1, Number.MAX_SAFE_INTEGER, 'a line'),
                    whole(Number(query.get('limit') ?? 50), 1, 100, 'a limit')
                )
                const { name, language } = await memory.read(userId, params.id)
                const locale = (await options.language?.(userId)) ?? language
                const taught = await life.taught(params.id)
                return {
                    lines: lines.map(line => lineView(line, name, locale, taught, pages)),
                    cards: cards.map(cardView),
                }
            })
        )
        .post(`${one}/messages`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const body = await readBody(request)
                return {
                    lineId: await life.write(userId, params.id, text(body.text, 'a message'), {
                        ...readLanguage(body),
                    }),
                }
            })
        )
        .delete(`${one}/lines/:line`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const line = whole(Number(params.line), 1, Number.MAX_SAFE_INTEGER, 'a line')
                return (await life.erase(userId, params.id, line))
                    ? { ok: true }
                    : problem(404, 'dot_missing', 'This message was not found.')
            })
        )
        .post(`${one}/cards/:card`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const body = await readBody(request)
                const card = await life.answerCard(userId, params.id, params.card, {
                    allow: flag(body.allow, 'allow'),
                    ...(body.reason === undefined
                        ? {}
                        : { reason: text(body.reason, 'a reason').slice(0, 1_000) }),
                    remember: body.remember === true,
                    ...(typeof body.seen === 'string' ? { seen: body.seen } : {}),
                    ...(body.bot === undefined ? {} : { bot: botChoice(body.bot) }),
                })
                return cardView(card)
            })
        )
        .post(`${one}/cards/:card/restore`, hidden, ({ request, params }) =>
            guarded(request, userId => life.takeBack(userId, params.id, params.card))
        )
        .get(`${one}/waking`, hidden, ({ request, params }) =>
            guarded(request, userId => life.waking(userId, params.id))
        )
        .post(`${one}/wakeups`, hidden, ({ request, params }) =>
            guarded(request, async userId =>
                life.setWakeup(userId, params.id, wakeupInput(await readBody(request)))
            )
        )
        .put(`${one}/wakeups/:wakeup`, hidden, ({ request, params }) =>
            guarded(request, async userId =>
                life.setWakeup(userId, params.id, {
                    ...wakeupInput(await readBody(request)),
                    id: params.wakeup,
                })
            )
        )
        .post(`${one}/watches`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const body = await readBody(request)
                const kind = watchKinds.find(item => item === body.kind)
                if (kind === undefined) throw invalid('Choose what to watch.')
                return life.addWatch(userId, params.id, {
                    kind,
                    projectId: body.projectId == null ? null : text(body.projectId, 'a project'),
                    feedId: body.feedId == null ? null : text(body.feedId, 'a feed'),
                    afterHours:
                        body.afterHours == null ? null : whole(body.afterHours, 1, 1_440, 'hours'),
                    why: text(body.why, 'a reason'),
                })
            })
        )
        .delete(`${one}/waking/:waking`, hidden, ({ request, params }) =>
            guarded(request, async userId =>
                (await life.removeWaking(userId, params.id, params.waking))
                    ? { ok: true }
                    : problem(404, 'dot_missing', 'This was not found.')
            )
        )
        .get(`${one}/memory`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const entries = await memory.entries(userId, params.id)
                const refusals = await life.refusals(
                    params.id,
                    entries.flatMap(entry => entry.messageId ?? [])
                )
                return {
                    learns: memory.learns(await memory.read(userId, params.id)),
                    directions: await memory.directions(userId, params.id),
                    entries: entries.map(entry => ({
                        ...entryView(entry),
                        onRefusal: entry.messageId !== null && refusals.has(entry.messageId),
                    })),
                }
            })
        )
        .get(`${one}/memory/export`, hidden, ({ request, params }) =>
            guarded(request, async userId =>
                Response.json(await memory.export(userId, params.id), {
                    headers: { 'content-disposition': 'attachment; filename="dot-memory.json"' },
                })
            )
        )
        .delete(`${one}/memory`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                await memory.forgetEverything(userId, params.id)
                return { ok: true }
            })
        )
        .patch(`${one}/memory/:entry`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const body = await readBody(request)
                return entryView(
                    await memory.correct(userId, params.id, params.entry, {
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
            })
        )
        .delete(`${one}/memory/:entry`, hidden, ({ request, params }) =>
            guarded(request, userId =>
                life.forget(
                    userId,
                    params.id,
                    params.entry,
                    new URL(request.url).searchParams.get('messages') === 'true'
                )
            )
        )
        .post(`${one}/memory/:entry/untidy`, hidden, ({ request, params }) =>
            guarded(request, async userId =>
                (await work.undoTidy(userId, params.id, params.entry))
                    ? { ok: true }
                    : problem(409, 'dot_card', 'There is nothing to put back.')
            )
        )
        .put(`${one}/directions/:project`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const { statement } = await readBody(request)
                await memory.setDirection(
                    userId,
                    params.id,
                    params.project,
                    orNull(statement, value => text(value, 'a direction'))
                )
                return { ok: true }
            })
        )
        .get(`${one}/permissions`, hidden, ({ request, params }) =>
            guarded(request, async userId => ({
                projects: (await life.permissions(userId, params.id)).map(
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
        .put(`${one}/permissions/:project`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                const body = await readBody(request)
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
                await life.setPermissions(userId, params.id, params.project, choices)
                return { ok: true }
            })
        )
        .get(`${one}/stream`, hidden, ({ request, params }) =>
            guarded(request, async userId => {
                await memory.read(userId, params.id)
                return stream(request, userId, params.id)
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
                    const dot = (await memory.list(userId)).find(item => item.id === dotId)
                    if (dot === undefined) return close()
                    const turn = await life.turnOf(dot)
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
                    const spoken = streamed(await life.speaking(dot, turn))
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
                const stop = life.listen((who, which, change) => {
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
