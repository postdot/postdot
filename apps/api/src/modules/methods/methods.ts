import { randomUUID } from 'node:crypto'

import {
    composerAssistChannelLimit,
    copiedPassage,
    libraryMethodKeys,
    looksLikeAssistantMemoryCredential,
    methodLineMax,
    methodLinesMax,
    methodLinesMin,
    methodNameMax,
    methodServesMax,
    normalizeAssistantMemoryText,
    postTextLikeness,
    postWords,
    projectMethodsMax,
    type LibraryMethod,
    type LibraryMethodKey,
    type MethodPortrait,
    type ProjectMethod,
    type ProjectMethodOrigin,
} from '@postdot/core'
import {
    createProjectMethodsStore,
    type DatabaseHandle,
    type MethodReadingRecord,
    type ProjectMethodRecord,
    type ReadPost,
} from '@postdot/db'

import type { FoundAccount } from '../../providers/public-account-contract'
import type { AssistantApi } from '../assistant/assistant-tools'
import { projectGuidelineSection } from '../assistant/guideline-prompt'
import { AssistantBudgetError } from '../assistant/usage'
import { asksForDashes, withoutDashes } from '../dots/dashes'
import type { ProjectGuidelineService } from '../projects/guidelines'
import type { ManualStore } from '../projects/types'
import { VoiceError, type VoiceService } from '../voice/voice'
import type { AccountReader } from './account-reader'
import { figuresOf } from './figures'
import { isLibraryMethod, libraryIn, libraryNames, librarySheet, libraryServes } from './library'
import { AssistantModelError, type MethodWriter, type ModelChoice } from './model'
import { tryBoth, type TrialBrief, type TrialMethod } from './trial'

/**
 * The methods of a project (ADR-122): ways of going about a post, ours or made for it. Text only:
 * a method gives no right, and the guidelines win over it. Whoever may change the guidelines keeps,
 * corrects and removes methods.
 */

export const accountsMax = 3
const ownPostsMax = 300
/** Posts of the project shown to whoever writes, for the voice alone. */
const voicePosts = 3
/** A network that says nothing of its limit still wants a short post. */
const usualLength = 300
const portraitMax = 400
/** A proposal nobody answers ends by itself after this long, as a refusal does. */
const waitingKeptFor = 14 * 86_400_000

export class MethodError extends Error {
    constructor(
        readonly status: 403 | 404 | 409 | 422 | 503,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}
const missing = () => new MethodError(404, 'not_found', 'This method is no longer here.')
const invalid = (message: string) => new MethodError(422, 'method_invalid', message)
const moved = () =>
    new MethodError(409, 'method_changed', 'Somebody changed it meanwhile. Look again.')
const full = () =>
    new MethodError(
        409,
        'methods_full',
        `The project already uses ${projectMethodsMax} methods, the most there may be. Remove one first.`
    )

export interface MethodText {
    readonly name: string
    readonly serves?: string | undefined
    readonly lines: readonly string[]
}

/** The words of a method as the pages check them, cleaned or refused with the same words. */
export function checkMethodText(text: MethodText): {
    readonly name: string
    readonly serves: string
    readonly lines: string[]
} {
    const clean = (value: string) => normalizeAssistantMemoryText(value)
    const name = clean(text.name)
    const serves = clean(text.serves ?? '').slice(0, methodServesMax)
    const lines = text.lines.map(line => clean(line.replace(/^\s*(?:[-•*]|\d+[.)])\s+/, '')))
    if (name === '' || [...name].length > methodNameMax)
        throw invalid(`Give it a name of up to ${methodNameMax} characters.`)
    if (lines.length < methodLinesMin || lines.length > methodLinesMax)
        throw invalid(`Write ${methodLinesMin} to ${methodLinesMax} lines.`)
    if (lines.some(line => line === '' || [...line].length > methodLineMax))
        throw invalid(`Each line holds 1 to ${methodLineMax} characters.`)
    if ([name, serves, ...lines].some(looksLikeAssistantMemoryCredential))
        throw invalid('It cannot hold a password, a key or a token.')
    return { name, serves, lines }
}
export interface PortraitInput {
    /** The reading it speaks of. */
    readonly reading: string
    readonly does: string
    readonly sounds: string
    readonly never: string
    readonly moments?: readonly { readonly post: number; readonly shows: string }[] | undefined
    readonly unsure?: string | undefined
}
export interface ReadingsInput {
    readonly accounts?: readonly string[] | undefined
    /** Posts the person pasted, when nothing can be read in public. */
    readonly pasted?: { readonly name: string; readonly posts: readonly string[] } | undefined
    /** The posts of the project itself. */
    readonly ours?: boolean | undefined
}
export type ReadingResult =
    | {
          readonly asked: string
          readonly reading: MethodReadingRecord
          readonly elsewhere: readonly string[]
      }
    | {
          readonly asked: string
          readonly place: string
          readonly found: readonly FoundAccount[]
      }
    | { readonly asked: string; readonly why: string; readonly elsewhere: readonly string[] }

/** What a writer reads of the methods of a project before it writes. */
export interface MethodsInContext {
    readonly kept: readonly {
        readonly id: string
        readonly name: string
        readonly serves: string
    }[]
    /** Ours that nobody spoke of here yet. */
    readonly offered: readonly {
        readonly key: LibraryMethodKey
        readonly name: string
        readonly serves: string
    }[]
}

export function createMethodService(options: {
    readonly database: DatabaseHandle
    readonly manual: Pick<ManualStore, 'listChannels' | 'listProjects'>
    readonly guidelines: ProjectGuidelineService
    readonly voice: VoiceService
    readonly writer: MethodWriter
    readonly reader: AccountReader
    readonly now?: () => number
    /** Told when a method was kept, refused or removed. */
    readonly onAnswer?: (method: ProjectMethodRecord) => void
}) {
    const { manual, guidelines, voice, writer, reader } = options
    const store = createProjectMethodsStore(options.database)
    const now = options.now ?? Date.now

    async function projectOf(userId: string, projectId: string) {
        const project = (await guidelines.canRead(userId, projectId))
            ? (await manual.listProjects(userId)).find(item => item.id === projectId)
            : undefined
        if (project === undefined) throw missing()
        return project
    }
    async function managedBy(userId: string, projectId: string) {
        const project = await projectOf(userId, projectId)
        if (!(await guidelines.canManage(userId, projectId)))
            throw new MethodError(403, 'forbidden', 'Ask a project editor to change the methods.')
        return project
    }
    async function recordOf(projectId: string, id: string) {
        const record = await store.read(projectId, id)
        if (record === null) throw missing()
        return record
    }

    /** Its words: those somebody wrote, or ours in the language of whoever reads. */
    const wordsOf = (
        record: Pick<ProjectMethodRecord, 'key' | 'name' | 'lines'>,
        language: string | null | undefined
    ): TrialMethod => {
        const sheet = record.key === null ? null : libraryIn(language)[record.key]
        return {
            name: record.name || (sheet?.name ?? ''),
            lines: record.lines.length === 0 && sheet !== null ? sheet.lines : [...record.lines],
        }
    }

    /**
     * A proposal that waited too long is refused by time itself, with its readings forgotten:
     * it no longer blocks later proposals, and it is not offered again, exactly as a refusal.
     * Checked wherever the waiting state is read, so no sweep has to remember to run.
     */
    async function expireRecord(record: ProjectMethodRecord): Promise<ProjectMethodRecord> {
        if (record.state !== 'waiting' || now() - record.updatedAt < waitingKeptFor) return record
        if ((await store.change(record, { state: 'refused' }, now())) === 0) return record
        await store.forgetReadings(record.id)
        return { ...record, state: 'refused', updatedAt: now(), revision: record.revision + 1 }
    }

    async function expireWaiting(projectId: string): Promise<readonly ProjectMethodRecord[]> {
        for (const record of await store.list(projectId)) await expireRecord(record)
        return store.list(projectId)
    }

    async function show(
        userId: string,
        record: ProjectMethodRecord,
        language: string | null | undefined,
        projectName?: string
    ): Promise<ProjectMethod> {
        const { name, lines } = wordsOf(record, language)
        return {
            id: record.id,
            projectId: record.projectId,
            projectName: projectName ?? (await projectOf(userId, record.projectId)).name,
            key: record.key,
            origin: record.origin,
            name,
            serves: record.serves,
            lines: [...lines],
            state: record.state,
            portraits: [...record.portraits],
            trial: record.trial,
            canDecide: await guidelines.canManage(userId, record.projectId),
            revision: record.revision,
            createdAt: record.createdAt,
        }
    }

    const view = async (
        userId: string,
        projectId: string,
        id: string,
        language?: string | null
    ): Promise<ProjectMethod> => {
        const { name } = await projectOf(userId, projectId)
        return show(userId, await expireRecord(await recordOf(projectId, id)), language, name)
    }

    async function list(userId: string, projectId: string, language?: string | null) {
        const { name } = await projectOf(userId, projectId)
        const kept = (await expireWaiting(projectId)).filter(record => record.state === 'kept')
        const library = libraryIn(language)
        return {
            methods: await Promise.all(kept.map(record => show(userId, record, language, name))),
            library: libraryMethodKeys.map((key): LibraryMethod => ({
                key,
                ...library[key],
                methodId: kept.find(record => record.key === key)?.id ?? null,
            })),
            most: projectMethodsMax,
            canManage: await guidelines.canManage(userId, projectId),
            /** Whether a method can be tried here: it takes a model. */
            canTry: writer.ready(),
        }
    }

    function checkedText(text: MethodText) {
        return checkMethodText(text)
    }

    async function requireRoom(projectId: string) {
        const kept = (await store.list(projectId)).filter(record => record.state === 'kept')
        if (kept.length >= projectMethodsMax) throw full()
    }

    /** Keeps a method at once, for somebody who chose or wrote it on the page. */
    async function add(
        userId: string,
        projectId: string,
        input: { readonly key: LibraryMethodKey } | { readonly restore: string } | MethodText,
        language?: string | null
    ): Promise<ProjectMethod> {
        await managedBy(userId, projectId)
        const id = randomUUID()
        const kept = await store.transaction(async () => {
            if ('restore' in input) {
                const record = await recordOf(projectId, input.restore)
                if (record.state !== 'removed') throw moved()
                await requireRoom(projectId)
                if (!(await store.change(record, { state: 'kept', decidedBy: userId }, now())))
                    throw moved()
                return record.id
            }
            const known =
                'key' in input
                    ? (await store.list(projectId)).find(record => record.key === input.key)
                    : undefined
            if (known?.state === 'kept') return known.id
            await requireRoom(projectId)
            if (known !== undefined) {
                if (!(await store.change(known, { state: 'kept', decidedBy: userId }, now())))
                    throw moved()
                return known.id
            }
            await store.add({
                id,
                projectId,
                ...('key' in input
                    ? {
                          key: input.key,
                          origin: 'postdot' as const,
                          name: '',
                          serves: libraryServes[input.key],
                          lines: [],
                      }
                    : { key: null, origin: 'person' as const, ...checkedText(input) }),
                state: 'kept',
                portraits: [],
                trial: null,
                createdBy: userId,
                decidedBy: userId,
                createdAt: now(),
            })
            return id
        })
        return view(userId, projectId, kept, language)
    }

    /** Corrects the words of a method, as they read it. */
    async function correct(
        userId: string,
        projectId: string,
        id: string,
        input: MethodText & { readonly revision?: number | undefined },
        language?: string | null
    ): Promise<ProjectMethod> {
        await managedBy(userId, projectId)
        const record = await recordOf(projectId, id)
        if (input.revision !== undefined && input.revision !== record.revision) throw moved()
        if (record.state !== 'kept' && record.state !== 'waiting') throw missing()
        const { serves, ...text } = checkedText(input)
        if (!(await store.change(record, { ...text, serves: serves || record.serves }, now())))
            throw moved()
        return view(userId, projectId, id, language)
    }

    /** Goes on with the text they chose. The method is answered whatever becomes of the post. */
    async function goOnWith(
        userId: string,
        record: ProjectMethodRecord,
        position: 0 | 1,
        api: AssistantApi
    ) {
        const id = record.trial?.versionsId
        if (id == null) return
        try {
            const { state } = await voice.view(userId, record.projectId, id)
            if (state === 'open')
                await voice.take(userId, record.projectId, id, { chosen: [position] }, api)
        } catch (error) {
            // Both texts are still there, with their own buttons.
            if (!(error instanceof VoiceError)) throw error
        }
    }

    async function answer(
        userId: string,
        projectId: string,
        id: string,
        input: {
            readonly keep: boolean
            readonly revision?: number | undefined
            /** Their own words for it, when they changed it on the card. */
            readonly text?: MethodText | undefined
        },
        api: AssistantApi,
        language?: string | null
    ): Promise<ProjectMethod> {
        await managedBy(userId, projectId)
        const state = input.keep ? 'kept' : 'refused'
        const text = input.text === undefined ? undefined : checkedText(input.text)
        const settled = await store.transaction(async () => {
            const record = await recordOf(projectId, id)
            // Pressed twice, it is answered once.
            if (record.state === state) return null
            if (record.state !== 'waiting')
                throw new MethodError(409, 'method_answered', 'This was already answered.')
            if (input.revision !== undefined && input.revision !== record.revision) throw moved()
            if (input.keep) await requireRoom(projectId)
            else await store.forgetReadings(id)
            const change = {
                state,
                decidedBy: userId,
                ...(text === undefined ? {} : { name: text.name, lines: text.lines }),
            } as const
            if (!(await store.change(record, change, now()))) throw moved()
            return { ...record, ...change }
        })
        if (settled !== null) {
            await goOnWith(userId, settled, input.keep ? 1 : 0, api)
            options.onAnswer?.(settled)
        }
        return view(userId, projectId, id, language)
    }

    async function remove(userId: string, projectId: string, id: string): Promise<void> {
        await managedBy(userId, projectId)
        const record = await recordOf(projectId, id)
        if (record.state === 'removed') return
        if (record.state !== 'kept') throw missing()
        await store.transaction(async () => {
            await store.forgetReadings(id)
            if (!(await store.change(record, { state: 'removed', decidedBy: userId }, now())))
                throw moved()
        })
        options.onAnswer?.({ ...record, state: 'removed' })
    }

    // ---------------------------------------------------------------- without and with

    async function briefOf(
        userId: string,
        project: { readonly id: string; readonly name: string },
        facts: readonly string[],
        wanted?: string,
        except?: string
    ): Promise<{
        readonly brief: TrialBrief
        readonly channels: readonly { readonly id: string }[]
    }> {
        const active = ((await manual.listChannels(project.id, userId)) ?? []).filter(
            channel => channel.state === 'active'
        )
        const named = wanted?.trim().toLowerCase()
        const channel =
            named === undefined || named === ''
                ? active[0]
                : active.find(item => item.id === wanted || item.name.toLowerCase() === named)
        if (channel === undefined && named !== undefined && named !== '')
            throw invalid(
                `No channel ${wanted}. Channels: ${active.map(({ name }) => name).join(', ') || 'none'}.`
            )
        const limit =
            channel?.activeProfile == null
                ? undefined
                : composerAssistChannelLimit(channel.activeProfile, 'body')
        const entries = await guidelines.effective(userId, project.id)
        const recent = (await store.ownPosts(project.id, voicePosts + 1))
            .map(post => post.text)
            .filter(text => text !== except)
        return {
            channels: channel === undefined ? [] : [channel],
            brief: {
                project: project.name,
                channel: channel?.name ?? null,
                // Small models count badly: some room keeps their text within the limit.
                maxLength: Math.floor(Math.min(limit ?? usualLength, 500) * 0.85),
                facts,
                guidelines:
                    projectGuidelineSection(
                        project.id,
                        entries,
                        await guidelines.channels(project.id)
                    ) ?? null,
                voice: recent.slice(0, voicePosts),
            },
        }
    }

    async function write(
        userId: string,
        brief: TrialBrief,
        method: TrialMethod,
        by?: ModelChoice
    ): Promise<{ readonly without: string; readonly with: string }> {
        const writes = writer.writer(userId, by)
        if (writes === null)
            throw new MethodError(503, 'no_model', 'No model is set up to write these posts.')
        try {
            const texts = await tryBoth(brief, method, writes)
            if (asksForDashes(brief.guidelines)) return texts
            return { without: withoutDashes(texts.without), with: withoutDashes(texts.with) }
        } catch (error) {
            if (error instanceof AssistantModelError)
                throw new MethodError(503, 'model_silent', 'The model did not answer. Try again.')
            if (error instanceof AssistantBudgetError)
                throw new MethodError(409, 'budget', error.message)
            throw error
        }
    }

    const sameName = (left: string, right: string) =>
        postWords(left).join(' ') === postWords(right).join(' ')

    /** Shows the same post without and with one of ours, for one answer. */
    async function propose(
        userId: string,
        projectId: string,
        input: {
            /** Its key, or its name as they read it. */
            readonly method: string
            readonly subject: string
            readonly postLanguage?: string | undefined
            readonly length?: string | undefined
            readonly requested?: boolean | undefined
            readonly facts: readonly string[]
            readonly channel?: string | undefined
            readonly time?: string | undefined
            /** The model of the conversation that proposes it. */
            readonly by?: ModelChoice | undefined
        },
        api: AssistantApi,
        language?: string | null
    ): Promise<ProjectMethod> {
        const project = await managedBy(userId, projectId)
        await expireWaiting(projectId)
        const key = isLibraryMethod(input.method)
            ? input.method
            : libraryMethodKeys.find(item =>
                  libraryNames(item).some(name => sameName(input.method, name))
              )
        if (key === undefined)
            throw invalid(`No method ${input.method}. One of: ${libraryMethodKeys.join(', ')}.`)
        const records = await store.list(projectId)
        const known = records.find(record => record.key === key)
        if (known?.state === 'kept')
            throw new MethodError(
                409,
                'method_kept',
                'They already use this method: use_method, then write one post with it.'
            )
        if (known !== undefined && known.state !== 'waiting')
            throw new MethodError(
                409,
                'method_refused',
                'They said no to this method. Do not propose it again: write the post without it.'
            )
        await requireRoom(projectId)
        if (!input.requested && records.some(record => record.state === 'waiting'))
            throw new MethodError(
                409,
                'method_waiting',
                'A method already awaits an answer. Write the post without another trial unless they explicitly ask for one.'
            )
        const facts = input.facts.map(fact => fact.trim()).filter(fact => fact !== '')
        const sheets = [librarySheet(key), libraryIn(language)[key]]
        // The first text is written by a request that does not know a method exists.
        if (
            facts.length === 0 ||
            facts.some(fact =>
                sheets.some(
                    sheet =>
                        ` ${postWords(fact).join(' ')} `.includes(
                            ` ${postWords(sheet.name).join(' ')} `
                        ) || copiedPassage(fact, sheet.lines) !== null
                )
            )
        )
            throw invalid(
                'In facts, put what they told you about this post, and nothing about the method.'
            )
        const { brief, channels } = await briefOf(userId, project, facts, input.channel)
        if (channels.length === 0) throw invalid('This project has no channel to write for yet.')
        const texts = await write(
            userId,
            { ...brief, language: input.postLanguage, length: input.length },
            librarySheet(key),
            input.by
        )
        // Shown side by side, the same text twice would be a choice about nothing. In the trials, two
        // that a reader tells apart stay under 0.6.
        if (postTextLikeness(texts.without, texts.with) >= 0.7)
            throw new MethodError(
                409,
                'method_no_effect',
                `The method changes nothing for this post. Say nothing of methods, and go on with this text: “${texts.without}”`
            )
        const id = known?.id ?? randomUUID()
        const set = await voice.propose(
            userId,
            projectId,
            {
                subject: input.subject,
                channels: channels.map(channel => channel.id),
                versions: [
                    { name: '1', text: texts.without },
                    { name: libraryIn(language)[key].name.slice(0, 40), text: texts.with },
                ],
                time: input.time,
            },
            api,
            id
        )
        const trial = { ...texts, versionsId: set.id }
        const saved =
            known === undefined
                ? await store.add({
                      id,
                      projectId,
                      key,
                      origin: 'postdot',
                      name: '',
                      serves: libraryServes[key],
                      lines: [],
                      state: 'waiting',
                      portraits: [],
                      trial,
                      createdBy: userId,
                      decidedBy: null,
                      createdAt: now(),
                  })
                : await store.change(known, { trial }, now())
        if (!saved) throw moved()
        return view(userId, projectId, id, language)
    }

    /** The same on their latest post, before they add a method. Nothing is kept. */
    async function preview(
        userId: string,
        projectId: string,
        method: string
    ): Promise<{ readonly without: string; readonly with: string }> {
        const project = await managedBy(userId, projectId)
        const words = isLibraryMethod(method)
            ? librarySheet(method)
            : wordsOf(await recordOf(projectId, method), 'en')
        const [last] = await store.ownPosts(projectId, 1)
        if (last === undefined)
            throw new MethodError(409, 'no_post', 'The project has not published a post yet.')
        const { brief } = await briefOf(userId, project, [last.text], undefined, last.text)
        return write(userId, brief, words)
    }

    // ---------------------------------------------------------------- drawn from posts

    async function keepReading(
        projectId: string,
        account: Pick<MethodReadingRecord, 'name' | 'network' | 'place' | 'url' | 'posts'>
    ): Promise<MethodReadingRecord> {
        const reading = {
            ...account,
            id: randomUUID().slice(0, 8),
            projectId,
            methodId: null,
            figures: figuresOf(account.posts, now()),
            readAt: now(),
        }
        await store.addReading(reading)
        return reading
    }

    /** Reads accounts in public, pasted posts, or the posts of the project itself. */
    async function read(
        userId: string,
        projectId: string,
        input: ReadingsInput,
        signal?: AbortSignal
    ): Promise<readonly ReadingResult[]> {
        const project = await managedBy(userId, projectId)
        const accounts = [...new Set(input.accounts ?? [])].filter(item => item.trim() !== '')
        if (accounts.length > accountsMax)
            throw invalid(`Read up to ${accountsMax} accounts at once.`)
        const results: ReadingResult[] = await Promise.all(
            accounts.map(async (asked): Promise<ReadingResult> => {
                const found = await reader.read(asked, signal)
                if (found.kind === 'which') return { asked, place: found.place, found: found.found }
                if (found.kind === 'nothing')
                    return { asked, why: found.why, elsewhere: found.elsewhere }
                const { elsewhere, ...account } = found.account
                if (account.posts.length === 0)
                    return { asked, why: 'This account has not published anything.', elsewhere }
                return { asked, reading: await keepReading(projectId, account), elsewhere }
            })
        )
        const pasted = (input.pasted?.posts ?? []).map(post => post.trim()).filter(Boolean)
        if (pasted.length > 0)
            results.push({
                asked: input.pasted!.name,
                reading: await keepReading(projectId, {
                    name: input.pasted!.name.trim().slice(0, 80) || project.name,
                    network: 'pasted',
                    place: null,
                    url: null,
                    posts: pasted.slice(0, 40).map(text => ({
                        text: text.slice(0, 1_500),
                        url: null,
                        at: null,
                        likes: null,
                        kind: 'text',
                    })),
                }),
                elsewhere: [],
            })
        if (input.ours === true) {
            // Two networks do not compare: each channel is read on its own.
            const all = [
                ...Map.groupBy(
                    await store.ownPosts(projectId, ownPostsMax),
                    post => post.channelId
                ).values(),
            ]
                .sort((a, b) => b.length - a.length)
                .slice(0, accountsMax)
            // A channel with one post has nothing to teach beside one that has more.
            const channels = all.filter((posts, index) => index === 0 || posts.length >= 3)
            for (const posts of channels)
                results.push({
                    asked: project.name,
                    reading: await keepReading(projectId, {
                        name: posts[0]!.channelName,
                        network: 'project',
                        place: null,
                        url: null,
                        posts: posts.map(
                            ({ channelId: _id, channelName: _name, ...post }): ReadPost => post
                        ),
                    }),
                    elsewhere: [],
                })
            if (channels.length === 0)
                results.push({
                    asked: project.name,
                    why: 'The project has not published a post yet.',
                    elsewhere: [],
                })
        }
        if (results.length === 0) throw invalid('Name an account, or give posts to read.')
        return results
    }

    async function portraitOf(projectId: string, input: PortraitInput) {
        const reading = await store.reading(projectId, input.reading.trim())
        if (reading === null)
            throw invalid(`No reading ${input.reading}. Read the account again with read_accounts.`)
        const said = (value: string | undefined) =>
            normalizeAssistantMemoryText(value ?? '').slice(0, portraitMax)
        const portrait: MethodPortrait = {
            id: reading.id,
            name: reading.name,
            network: reading.network,
            place: reading.place,
            url: reading.url,
            readAt: reading.readAt,
            figures: reading.figures,
            does: said(input.does),
            sounds: said(input.sounds),
            never: said(input.never),
            unsure: said(input.unsure),
            moments: (input.moments ?? []).slice(0, 3).flatMap(({ post, shows }) => {
                const found = reading.posts[post - 1]
                return found === undefined || said(shows) === ''
                    ? []
                    : [
                          {
                              shows: said(shows),
                              excerpt: [...found.text.replace(/\s+/g, ' ')].slice(0, 90).join(''),
                              url: found.url,
                              at: found.at,
                          },
                      ]
            }),
        }
        if (portrait.does === '' || portrait.sounds === '')
            throw invalid(`Say what ${reading.name} does and how they sound, each on its own.`)
        return { portrait, reading }
    }

    /** Proposes a method made for the project; with an id, the words of one that waits. */
    async function make(
        userId: string,
        projectId: string,
        input: MethodText & {
            readonly accounts?: readonly PortraitInput[] | undefined
            readonly id?: string | undefined
        },
        language?: string | null
    ): Promise<ProjectMethod> {
        await managedBy(userId, projectId)
        await expireWaiting(projectId)
        const text = checkedText(input)
        const known = input.id === undefined ? null : await store.read(projectId, input.id.trim())
        if (known?.state === 'kept')
            throw invalid(
                'They already keep this method: only they change it, on the page of the project. Leave id out to propose another one.'
            )
        if (input.id !== undefined && known?.state !== 'waiting')
            throw invalid(`No method ${input.id} waits for an answer. Leave id out to propose one.`)
        const read: Awaited<ReturnType<typeof portraitOf>>[] = []
        for (const portrait of input.accounts ?? [])
            read.push(await portraitOf(projectId, portrait))
        for (const { reading } of read) {
            if (reading.network === 'project') continue
            for (const line of text.lines) {
                const passage = copiedPassage(
                    line,
                    reading.posts.map(post => post.text)
                )
                if (passage !== null)
                    throw invalid(
                        `“${passage}” is a sentence of ${reading.name}. Say how they go about it, never their words.`
                    )
            }
        }
        if (
            known === null &&
            (await store.list(projectId)).filter(({ state }) => state === 'kept').length >=
                projectMethodsMax
        )
            throw full()
        const origin: ProjectMethodOrigin =
            read.length === 0
                ? 'person'
                : read.every(({ reading }) => reading.network === 'project')
                  ? 'project'
                  : 'accounts'
        const id = known?.id ?? randomUUID()
        const portraits = read.map(({ portrait }) => portrait)
        await store.transaction(async () => {
            const saved =
                known === null
                    ? await store.add({
                          id,
                          projectId,
                          key: null,
                          origin,
                          ...text,
                          state: 'waiting',
                          portraits,
                          trial: null,
                          createdBy: userId,
                          decidedBy: null,
                          createdAt: now(),
                      })
                    : await store.change(
                          known,
                          {
                              ...text,
                              serves: text.serves || known.serves,
                              ...(portraits.length === 0 ? {} : { portraits }),
                          },
                          now()
                      )
            if (!saved) throw moved()
            for (const { reading } of read) await store.useReading(reading.id, id)
        })
        return view(userId, projectId, id, language)
    }

    // ---------------------------------------------------------------- for whoever writes

    async function contextOf(
        projectId: string,
        language?: string | null
    ): Promise<MethodsInContext> {
        const met = await expireWaiting(projectId)
        const kept = met.filter(record => record.state === 'kept')
        return {
            kept: kept.map(record => ({
                id: record.id,
                name: wordsOf(record, language).name,
                serves: record.serves,
            })),
            offered:
                kept.length >= projectMethodsMax ||
                !writer.ready() ||
                met.some(record => record.state === 'waiting')
                    ? []
                    : libraryMethodKeys
                          .filter(key => !met.some(record => record.key === key))
                          .map(key => ({
                              key,
                              name: libraryIn(language)[key].name,
                              serves: libraryServes[key],
                          })),
        }
    }

    return {
        list,
        view,
        add,
        correct,
        answer,
        remove,
        propose,
        preview,
        read,
        make,
        contextOf,
        /** The text of a method in use, for whoever writes. */
        async textOf(userId: string, projectId: string, wanted: string): Promise<TrialMethod> {
            await projectOf(userId, projectId)
            const kept = (await store.list(projectId)).filter(record => record.state === 'kept')
            const found = kept.find(
                record =>
                    record.id === wanted ||
                    record.key === wanted ||
                    (record.name === '' && record.key !== null
                        ? libraryNames(record.key)
                        : [record.name]
                    ).some(name => sameName(name, wanted))
            )
            if (found === undefined) throw missing()
            return wordsOf(found, 'en')
        },
        record: store.read,
        /** Remembers which bot proposed it, and holds the two texts of its trial. */
        async heldBy(projectId: string, id: string, dotId: string): Promise<void> {
            await store.heldBy(id, dotId)
            const versionsId = (await store.read(projectId, id))?.trial?.versionsId
            if (versionsId != null) await voice.heldBy(versionsId, dotId)
        },
        /** A passage that repeats word for word an account a method in use was drawn from. */
        async copied(
            projectId: string,
            text: string
        ): Promise<{ readonly passage: string; readonly name: string } | null> {
            for (const { name, posts } of await store.readingsInUse(projectId)) {
                const passage = copiedPassage(
                    text,
                    posts.map(post => post.text)
                )
                if (passage !== null) return { passage, name }
            }
            return null
        },
    }
}

export type MethodService = ReturnType<typeof createMethodService>
