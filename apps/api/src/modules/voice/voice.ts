import { randomUUID } from 'node:crypto'

import {
    looksLikeAssistantMemoryCredential,
    normalizeAssistantMemoryText,
    parseAssistantLocalTime,
    formatAssistantLocalTime,
    holdsAddress,
    postVersionsMax,
    postVersionsMin,
    readPrimaryTargetText,
    repeatedVersions,
    sameAssistantMemoryChannels,
    setTargetPrimaryText,
    voiceChoicesNeeded,
    voiceWayKey,
    type ChannelProfileCompiler,
    type PostVersion,
    type PostVersions,
    type PostVersionsState,
    type ProjectGuidelineOrigin,
    type ProjectGuidelineTopic,
    type VoiceNote,
} from '@postdot/core'
import {
    createPostVersionsStore,
    type AccessStore,
    type DatabaseHandle,
    type PostVersionsRecord,
    type VoiceNoteRecord,
} from '@postdot/db'

import {
    AssistantToolError,
    mediaSelections,
    resolveMedia,
    scheduleTime,
    type AssistantApi,
} from '../assistant/assistant-tools'
import type { ProjectGuidelineService } from '../projects/guidelines'
import type { ManualStore } from '../projects/types'
import {
    CadenceError,
    draftOfVersion,
    nextTimeOf,
    planVersion,
    removeDrafts,
    writeVersion,
} from './version-posts'

/**
 * Versions of a post to choose from, and what a project keeps of how it speaks (ADR-121). A set
 * holds one choice; only what is taken becomes a draft. The choices belong to the project, so every
 * bot and the Assistant start from the same ones.
 */

const minute = 60_000
const day = 24 * 60 * minute
/** A choice under way is given this long before somebody else may go on. */
const hold = minute
/** A second try with versions that are too close comes soon after the first. */
const retried = 10 * minute
/** How many of the latest choices say how a project speaks now. */
const latest = 6
/** Posts already public from which a voice can be read. */
const postsToKnow = 5
const nameMax = 40
const versionsKept = 8
/** How long a rule that was taken back is named as such. */
const withdrawnFor = 30 * day
/** A language is said in a few words. */
const languageRuleMax = 140

export class VoiceError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409 | 422,
        readonly code: string,
        message: string,
        /** Agrees to go past the limit of a channel. */
        readonly confirmation?: string,
        readonly warnings: readonly unknown[] = []
    ) {
        super(message)
    }
}
const capital = (text: string) => text.replace(/^\p{Ll}/u, letter => letter.toLocaleUpperCase())
const invalid = (message: string) => new VoiceError(422, 'versions_invalid', message)
const missing = () => new VoiceError(404, 'not_found', 'These versions are no longer here.')
const moved = () =>
    new VoiceError(409, 'versions_changed', 'Somebody chose meanwhile. Look again, then choose.')

export interface VersionsProposal {
    readonly subject: string
    readonly channels?: readonly string[] | undefined
    readonly versions: readonly {
        readonly name: string
        readonly text: string
        readonly others?: readonly { readonly channel: string; readonly text: string }[]
    }[]
    readonly time?: string | undefined
    readonly media?: readonly string[] | undefined
    readonly mediaDescriptions?: readonly string[] | undefined
    /** A draft that exists, when these are other ways of saying it. */
    readonly publication?: string | undefined
}

export interface ProjectVoice {
    /** Rules that came from their words and that somebody removed or changed since, newest first. */
    readonly withdrawn: readonly string[]
    /** Whether something already says how the project speaks. */
    readonly known: boolean
    /** The ways taken lately, newest first, each once, as they were named. */
    readonly ways: readonly string[]
    /** A way taken often enough to be written down, and nobody was asked about it yet. */
    readonly ripe: {
        readonly way: string
        readonly posts: readonly ProjectGuidelineOrigin[]
    } | null
}

export function createVoiceService(options: {
    readonly database: DatabaseHandle
    readonly manual: Pick<
        ManualStore,
        'getPublicationEditorState' | 'listChannels' | 'listProjects'
    >
    readonly compiler: ChannelProfileCompiler
    readonly guidelines: ProjectGuidelineService
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly now?: () => number
    /** Told when a set changed hands. */
    readonly onAnswer?: (set: PostVersionsRecord, voice: ProjectVoice) => void
}) {
    const { manual, guidelines, access, compiler } = options
    const store = createPostVersionsStore(options.database)
    const now = options.now ?? Date.now
    /** The versions that were sent back, and how often in a row. */
    const refusals = new Map<string, { readonly at: number; readonly tries: number }>()
    const published = options.database.sql.statement<{ count: number | string }, [string]>(
        `select count(*) as count from publications where project_id = ?1 and state = 'published'`
    )

    async function projectOf(userId: string, projectId: string) {
        const project = (await access.canAccessProject(projectId, userId))
            ? (await manual.listProjects(userId)).find(item => item.id === projectId)
            : undefined
        if (project === undefined) throw missing()
        return project
    }

    /** Whoever may write a post in the project may choose one. */
    async function writableBy(userId: string, projectId: string) {
        const project = await projectOf(userId, projectId)
        if (!(await access.canAccessProject(projectId, userId, 'editor')))
            throw new VoiceError(403, 'forbidden', 'Only project editors can choose a version.')
        return project
    }

    async function recordOf(projectId: string, id: string): Promise<PostVersionsRecord> {
        const record = await store.read(projectId, id)
        if (record === null) throw missing()
        return record
    }

    /** What became of the publications of a set; those that are gone or cancelled are left out. */
    async function live(userId: string, record: PostVersionsRecord) {
        const found = new Map<
            string,
            { id: string; state: string; scheduledAt: number | null; text: string | null }
        >()
        for (const [channelId, id] of Object.entries(record.publications)) {
            const editor = await manual.getPublicationEditorState(record.projectId, id, userId)
            if (editor === null || editor.publication.state === 'cancelled') continue
            found.set(channelId, {
                id,
                state: editor.publication.state,
                scheduledAt: editor.publication.scheduledAt ?? null,
                text: readPrimaryTargetText(editor.profile.profile, editor.draft.content),
            })
        }
        return found
    }

    /** The versions, the taken one with what somebody changed in it since. */
    const asWritten = (
        record: PostVersionsRecord,
        publications: Awaited<ReturnType<typeof live>>
    ): PostVersion[] =>
        record.versions.map((version, index) =>
            index !== record.chosen
                ? version
                : {
                      ...version,
                      texts: Object.fromEntries(
                          Object.entries(version.texts).map(([channelId, text]) => [
                              channelId,
                              publications.get(channelId)?.text ?? text,
                          ])
                      ),
                  }
        )

    /** The next moment with the same hour, once the one that was proposed is over. */
    function stillAhead(at: number, timeZone: string): number {
        if (at > now()) return at
        const hour = formatAssistantLocalTime(at, timeZone).slice(-5)
        for (let days = 0; days < 3; days += 1) {
            const date = formatAssistantLocalTime(now() + days * day, timeZone).slice(0, 10)
            const next = parseAssistantLocalTime(`${date} ${hour}`, timeZone)
            if (next !== null && next > now()) return next
        }
        return now() + day
    }

    async function view(userId: string, projectId: string, id: string): Promise<PostVersions> {
        const project = await projectOf(userId, projectId)
        const record = await recordOf(projectId, id)
        const publications = await live(userId, record)
        const states = [...publications.values()].map(item => item.state)
        const channelLess = record.channels.length === 0
        const taken = record.chosen !== null && (channelLess || publications.size > 0)
        const state: PostVersionsState = states.some(
            item => !['draft', 'planned', 'scheduled'].includes(item)
        )
            ? 'published'
            : taken
              ? channelLess || states.includes('draft')
                  ? 'taken'
                  : 'planned'
              : record.chosen !== null || record.leftAt !== null
                ? 'left'
                : 'open'
        const known = (await manual.listChannels(projectId, userId)) ?? []
        return {
            id,
            projectId,
            projectName: project.name,
            timeZone: project.timeZone,
            subject: record.subject,
            channels: record.channels.map(({ id, scheduledAt }) => {
                const channel = known.find(item => item.id === id)
                const publication = publications.get(id)
                return {
                    id,
                    name: channel?.name ?? '',
                    profileId: channel?.profileId ?? 'custom',
                    imageUrl: channel?.imageUrl ?? null,
                    scheduledAt:
                        publication?.scheduledAt ?? stillAhead(scheduledAt, project.timeZone),
                    publicationId: publication?.id ?? null,
                }
            }),
            media: record.media.map(item => item.id),
            versions: asWritten(record, publications),
            edited:
                record.chosen !== null &&
                [...publications].some(
                    ([channel, post]) =>
                        post.text !== null &&
                        post.text !== record.versions[record.chosen!]!.texts[channel]
                ),
            chosen: taken ? record.chosen : null,
            state,
            postId: publications.size === 0 ? null : record.postId,
            methodId: record.methodId,
            revision: record.revision,
            createdAt: record.createdAt,
        }
    }

    /** Leaves out the versions that tell what another one tells, or asks for them again. */
    function distinct(key: string, all: readonly PostVersion[]): PostVersion[] {
        // Said once; then what differs is shown, rather than asking a small model again and again.
        const before = refusals.get(key)
        const tries = before !== undefined && before.at > now() - retried ? before.tries : 0
        const refuse = (message: string) => {
            refusals.set(key, { at: now(), tries: tries + 1 })
            return new VoiceError(422, 'versions_too_close', message)
        }
        const main = all.map(({ texts }) => Object.values(texts)[0]!)
        let repeated = repeatedVersions(main, true)
        if (tries === 0 && repeated.length > 0) {
            const names = repeated.map(index => all[index]!.name).join(', ')
            throw refuse(
                `Too close: ${names} tells the same things as another version, and another order or other words change nothing. Send all of them again, with that one written anew: it keeps the news and what a reader needs to come or buy, leaves out what the others explain, and tells or jokes about something they do not.`
            )
        }
        // A subject with few facts leaves no other way: each only has to add something then.
        if (all.length - repeated.length < postVersionsMin) repeated = repeatedVersions(main)
        const versions = all.filter((_, index) => !repeated.includes(index))
        if (versions.length < postVersionsMin)
            throw refuse(
                tries < 2
                    ? 'Still the same: both tell everything. One last time, send two. The first says the news in one plain sentence and leaves every other fact out. The second starts from one of those other facts, or laughs at the project.'
                    : 'Still the same text. Do not try again: write one post.'
            )
        refusals.delete(key)
        return versions
    }

    async function propose(
        userId: string,
        projectId: string,
        input: VersionsProposal,
        api: AssistantApi,
        /** The method these two texts are without and with (ADR-122): neither is ever left out. */
        methodId: string | null = null
    ): Promise<PostVersions> {
        const project = await writableBy(userId, projectId)
        const known = ((await manual.listChannels(projectId, userId)) ?? []).filter(
            channel => channel.state === 'active'
        )
        const channelOf = (wanted: string) => {
            const text = wanted.trim().toLowerCase()
            const found = known.find(
                channel => channel.id === wanted.trim() || channel.name.toLowerCase() === text
            )
            if (found === undefined)
                throw invalid(
                    `No channel ${wanted}. Channels: ${known.map(({ name }) => name).join(', ') || 'none'}.`
                )
            return found
        }
        const editor =
            input.publication === undefined
                ? null
                : await manual.getPublicationEditorState(projectId, input.publication, userId)
        if (input.publication !== undefined && editor === null)
            throw invalid('This draft is no longer there. Leave publication out.')
        if (
            editor !== null &&
            !['draft', 'planned', 'scheduled'].includes(editor.publication.state)
        )
            throw invalid('This post already went out. Write another one.')
        const requestedChannels = input.channels ?? []
        const channels =
            editor === null
                ? [...new Set(requestedChannels.map(channelOf))]
                : known.filter(channel => channel.id === editor.publication.channelId)
        if (channels.length === 0 && known.length > 0) throw invalid('Name at least one channel.')

        const singleWithoutChannel =
            channels.length === 0 && methodId === null && input.versions.length === 1
        let versions = input.versions.map(({ name, text, others = [] }) => ({
            name: capital(normalizeAssistantMemoryText(name).slice(0, nameMax)),
            texts:
                channels.length === 0
                    ? { '': text.trim() }
                    : Object.fromEntries(
                          channels.map(channel => [
                              channel.id,
                              (
                                  others.find(item => channelOf(item.channel).id === channel.id)
                                      ?.text ?? text
                              ).trim(),
                          ])
                      ),
        }))
        if (
            !singleWithoutChannel &&
            (versions.length < postVersionsMin || versions.length > postVersionsMax)
        )
            throw invalid(`Give ${postVersionsMin} to ${postVersionsMax} versions.`)
        if (versions.some(({ name, texts }) => name === '' || Object.values(texts).includes('')))
            throw invalid('Each version needs a name and a text.')
        if (new Set(versions.map(({ name }) => voiceWayKey(name))).size < versions.length)
            throw invalid('Each version needs a name of its own.')
        for (const channel of channels) {
            const profile = channel.activeProfile && compiler.compile(channel.activeProfile)
            if (profile?.ok !== true) continue
            for (const { name, texts } of versions) {
                const checked = profile.value.validate(
                    setTargetPrimaryText(channel.activeProfile!, {}, texts[channel.id]!)
                )
                const wrong = checked.ok
                    ? []
                    : checked.issues.filter(issue => /length|long|character/iu.test(issue.message))
                if (wrong.length > 0)
                    throw invalid(`${name} does not fit ${channel.name}: ${wrong[0]!.message}`)
            }
        }
        if (methodId === null && !singleWithoutChannel)
            versions = distinct(`${userId} ${projectId}`, versions)

        let given: number | undefined
        const media = []
        try {
            if (input.time !== undefined) given = scheduleTime(input.time, project, now())
            const items = input.media?.length
                ? await resolveMedia(api, project, [...input.media])
                : []
            for (const { assetId, accessibilityText } of mediaSelections(
                items,
                input.mediaDescriptions
            ) as { assetId: string; accessibilityText?: string }[])
                media.push({ id: assetId, description: accessibilityText ?? null })
        } catch (error) {
            if (error instanceof AssistantToolError) throw invalid(error.message)
            throw error
        }
        const tomorrow = `${formatAssistantLocalTime(now() + day, project.timeZone).slice(0, 10)} 09:30`
        const times = await Promise.all(
            channels.map(
                async ({ id }) =>
                    given ??
                    editor?.publication.scheduledAt ??
                    (await nextTimeOf(api, project, id)) ??
                    parseAssistantLocalTime(tomorrow, project.timeZone) ??
                    now() + day
            )
        )
        const id = randomUUID()
        await store.add({
            id,
            projectId,
            subject: normalizeAssistantMemoryText(input.subject).slice(0, 120) || versions[0]!.name,
            channels: channels.map((channel, index) => ({
                id: channel.id,
                scheduledAt: times[index]!,
            })),
            media,
            versions,
            postId: editor?.publication.postId ?? null,
            publications:
                editor === null ? {} : { [editor.publication.channelId]: editor.publication.id },
            createdBy: userId,
            methodId,
            createdAt: now(),
        })
        if (singleWithoutChannel)
            await store.settle(id, { chosen: 0, way: null, versions, at: now() })
        return view(userId, projectId, id)
    }

    async function translated<T>(work: () => Promise<T>): Promise<T> {
        try {
            return await work()
        } catch (error) {
            if (error instanceof CadenceError)
                throw new VoiceError(
                    409,
                    'cadence_conflict',
                    error.message,
                    error.confirmation,
                    error.warnings
                )
            if (error instanceof AssistantToolError)
                throw new VoiceError(409, 'versions_refused', error.message)
            throw error
        }
    }

    /** One change at a time to a set, from the state the person saw. */
    async function changing(
        userId: string,
        projectId: string,
        id: string,
        revision: number | undefined,
        wanted: PostVersionsRecord['wanted'],
        work: (record: PostVersionsRecord) => Promise<void>
    ): Promise<PostVersions> {
        const record = await recordOf(projectId, id)
        const at = now()
        if (!(await store.claim(projectId, id, revision ?? record.revision, wanted, at, at + hold)))
            throw moved()
        try {
            await translated(() => work(record))
        } catch (error) {
            await store.release(id)
            throw error
        }
        const after = await recordOf(projectId, id)
        options.onAnswer?.(after, await voiceOf(projectId))
        return view(userId, projectId, id)
    }

    /** The editor already wrote the text. Record the choice without rewriting the draft. */
    async function editedPost(userId: string, projectId: string, postId: string) {
        const record = await store.forPost(projectId, postId)
        if (!record || record.wantedUntil !== null) return
        const publications = await live(userId, record)
        if (!publications.size || publications.size !== record.channels.length) return
        const chosen = record.versions.findIndex(version =>
            [...publications].every(([channel, post]) => post.text === version.texts[channel])
        )
        if (chosen < 0 || chosen === record.chosen) return
        const at = now()
        const way = record.methodId == null ? voiceWayKey(record.versions[chosen]!.name) : null
        const updated = await store.transaction(async () => {
            if (!(await store.claim(projectId, record.id, record.revision, null, at, at + hold)))
                return false
            await store.settle(record.id, { chosen, way, versions: record.versions, at })
            return true
        })
        if (updated)
            options.onAnswer?.(await recordOf(projectId, record.id), await voiceOf(projectId))
    }

    /** Takes a version, or another one in its place, until the post is on its way. */
    async function take(
        userId: string,
        projectId: string,
        id: string,
        input: {
            /** The positions, from 0. Several are a mix, and need a text. */
            readonly chosen: readonly number[]
            readonly revision?: number | undefined
            /** The text they asked for, when none is right as it is. */
            readonly text?: string | undefined
            readonly others?: readonly { readonly channel: string; readonly text: string }[]
        },
        api: AssistantApi
    ): Promise<PostVersions> {
        const project = await writableBy(userId, projectId)
        const before = await view(userId, projectId, id)
        if (before.state === 'published')
            throw new VoiceError(
                409,
                'versions_published',
                'This post already went out: the other versions can only be read.'
            )
        const picked = input.chosen.map(index => before.versions[index])
        const [first] = picked
        if (first === undefined || picked.includes(undefined))
            throw invalid(`Choose among 1 to ${before.versions.length}.`)
        const text = input.text?.trim() ?? ''
        if (picked.length > 1 && text === '') throw invalid('Write the text that mixes them.')
        const names = before.channels
        const channelLess = names.length === 0
        const texts =
            text === ''
                ? first.texts
                : channelLess
                  ? { '': text }
                  : Object.fromEntries(
                        names.map(channel => [
                            channel.id,
                            input.others
                                ?.find(item =>
                                    [channel.id, channel.name.toLowerCase()].includes(
                                        item.channel.trim().toLowerCase()
                                    )
                                )
                                ?.text.trim() || text,
                        ])
                    )
        const name =
            picked.length > 1
                ? input.chosen.map(index => String(index + 1)).join(' + ')
                : first.name
        const versions =
            text === ''
                ? before.versions
                : [...before.versions, { name, texts }].slice(-versionsKept)
        const chosen = text === '' ? input.chosen[0]! : versions.length - 1
        // A mix says nothing about one way, and a method is not a voice.
        const way = picked.length > 1 || before.methodId != null ? null : voiceWayKey(first.name)
        const channels = ((await manual.listChannels(projectId, userId)) ?? []).filter(item =>
            names.some(({ id }) => id === item.id)
        )
        return changing(
            userId,
            projectId,
            id,
            input.revision,
            { chosen, texts, way },
            async record => {
                if (!channelLess) {
                    let publications =
                        (await live(userId, record)).size > 0 ? record.publications : {}
                    if (Object.keys(publications).length === 0) {
                        const made = await draftOfVersion(api, project, {
                            // Tried again after a server stopped, it is the same post.
                            name: `versions:${id}:${record.chosenAt ?? record.leftAt ?? 0}`,
                            subject: record.subject,
                            text: texts[names[0]!.id]!,
                            channels: channels.map(channel => ({
                                id: channel.id,
                                manual: channel.defaultDeliveryMode === 'manual',
                            })),
                            media: record.media,
                        })
                        publications = made.publications
                        await store.posted(id, made.postId, publications)
                    }
                    await writeVersion(api, project, publications, texts)
                }
                await store.settle(id, { chosen, way, versions, at: now() })
            }
        )
    }

    /** Attaches channels to a channel-less set once channels exist, keeping the exact text. */
    async function place(
        userId: string,
        projectId: string,
        id: string,
        input: {
            readonly channels: readonly string[]
            readonly revision?: number | undefined
        },
        api: AssistantApi
    ): Promise<PostVersions> {
        const project = await writableBy(userId, projectId)
        const known = ((await manual.listChannels(projectId, userId)) ?? []).filter(
            channel => channel.state === 'active'
        )
        const channelOf = (wanted: string) => {
            const text = wanted.trim().toLowerCase()
            const found = known.find(
                channel => channel.id === wanted.trim() || channel.name.toLowerCase() === text
            )
            if (found === undefined)
                throw invalid(
                    `No channel ${wanted}. Channels: ${known.map(({ name }) => name).join(', ') || 'none'}.`
                )
            return found
        }
        const channels = [...new Set(input.channels.map(channelOf))]
        if (channels.length === 0) throw invalid('Name at least one channel.')
        const current = await recordOf(projectId, id)
        if (current.channels.length > 0) {
            const same =
                current.channels.length === channels.length &&
                channels.every(channel => current.channels.some(item => item.id === channel.id))
            if (same) return view(userId, projectId, id)
            throw new VoiceError(
                409,
                'versions_already_placed',
                'These versions already have channels.'
            )
        }
        const tomorrow = `${formatAssistantLocalTime(now() + day, project.timeZone).slice(0, 10)} 09:30`
        const times = await Promise.all(
            channels.map(
                async ({ id: channelId }) =>
                    (await nextTimeOf(api, project, channelId)) ??
                    parseAssistantLocalTime(tomorrow, project.timeZone) ??
                    now() + day
            )
        )
        const nextChannels = channels.map((channel, index) => ({
            id: channel.id,
            scheduledAt: times[index]!,
        }))
        const nextVersions = current.versions.map(version => {
            const baseText = version.texts[''] ?? Object.values(version.texts)[0] ?? ''
            return {
                name: version.name,
                texts: Object.fromEntries(channels.map(channel => [channel.id, baseText])),
            }
        })
        return changing(userId, projectId, id, input.revision, null, async record => {
            await store.attachChannels(id, nextChannels, nextVersions, now())
            if (record.chosen !== null) {
                const takenTexts = nextVersions[record.chosen]!.texts
                const made = await draftOfVersion(api, project, {
                    name: `versions:${id}:placed:${channels.map(item => item.id).join(',')}`,
                    subject: record.subject,
                    text: takenTexts[channels[0]!.id]!,
                    channels: channels.map(channel => ({
                        id: channel.id,
                        manual: channel.defaultDeliveryMode === 'manual',
                    })),
                    media: record.media,
                })
                await store.posted(id, made.postId, made.publications)
                await writeVersion(api, project, made.publications, takenTexts)
            }
        })
    }

    /** Recent channel-less sets of this person that have a taken text waiting for a channel. */
    async function waiting(userId: string, projectId: string): Promise<PostVersions[]> {
        await projectOf(userId, projectId)
        const rows = await store.waitingForChannel(projectId, userId, now() - day)
        return Promise.all(rows.map(row => view(userId, projectId, row.id)))
    }

    /** Takes none: the draft of the one they had taken leaves with it. */
    async function leave(
        userId: string,
        projectId: string,
        id: string,
        revision: number | undefined,
        api: AssistantApi
    ): Promise<PostVersions> {
        const project = await writableBy(userId, projectId)
        const before = await view(userId, projectId, id)
        if (before.state === 'published' || before.state === 'planned')
            throw new VoiceError(409, 'versions_planned', 'This post already has its date.')
        return changing(userId, projectId, id, revision, null, async record => {
            const goes = before.state === 'taken' && record.made
            if (goes) await removeDrafts(api, project, record.publications)
            await store.settle(id, {
                chosen: null,
                way: null,
                versions: before.versions,
                at: now(),
            })
            if (goes) await store.posted(id, null, {})
        })
    }

    /** Sends the taken version on its way, at the times the person sees. */
    async function plan(
        userId: string,
        projectId: string,
        id: string,
        input: {
            readonly revision?: number | undefined
            readonly times: Readonly<Record<string, number>>
            readonly confirmation?: string | undefined
        },
        api: AssistantApi
    ): Promise<PostVersions> {
        const project = await writableBy(userId, projectId)
        const before = await view(userId, projectId, id)
        if (before.channels.length === 0)
            throw new VoiceError(
                409,
                'versions_no_channels',
                'Add a channel before planning this post.'
            )
        if (before.state !== 'taken') throw moved()
        if (Object.values(input.times).some(at => at <= now()))
            throw new VoiceError(409, 'past', 'This time is over. Choose another one.')
        const record = await recordOf(projectId, id)
        if (input.revision !== undefined && input.revision !== record.revision) throw moved()
        await translated(() =>
            planVersion(api, project, record.publications, input.times, input.confirmation)
        )
        return view(userId, projectId, id)
    }

    // ---------------------------------------------------------------- how a project speaks

    const originOf = (record: PostVersionsRecord): ProjectGuidelineOrigin => ({
        postId: record.postId,
        publicationId: Object.values(record.publications)[0] ?? null,
        title: record.subject,
        way: record.versions[record.chosen!]?.name ?? '',
        at: record.chosenAt!,
    })

    async function voiceOf(projectId: string): Promise<ProjectVoice> {
        const posts = new Set<string>()
        const choices = (await store.choices(projectId, 30)).filter(record => {
            if (record.way === null || record.chosen === null) return false
            // Twice the same post is one choice.
            const post = voiceWayKey(record.subject)
            if (posts.has(post)) return false
            posts.add(post)
            return true
        })
        const recent = choices.slice(0, latest)
        const notes = await store.notes(projectId)
        const asked = new Set(notes.filter(note => note.kind === 'way').map(note => note.way))
        const counts = Map.groupBy(recent, record => record.way!)
        const [ripe] = [...counts].filter(
            ([way, same]) => same.length >= voiceChoicesNeeded && !asked.has(way)
        )
        const kept = await guidelines.stored(projectId)
        const rules = kept.some(entry => entry.topic === 'tone')
        const stands = new Set(kept.map(entry => entry.statement))
        // Their old words stay in the conversation: without this, the rule would seem to hold.
        const withdrawn = notes
            .filter(
                note =>
                    (note.state === 'kept' ||
                        (note.kind === 'language' && note.state === 'refused')) &&
                    note.updatedAt > now() - withdrawnFor &&
                    !stands.has(note.statement)
            )
            .map(note => note.statement)
        return {
            withdrawn: [...new Set(withdrawn)].slice(0, 3),
            known:
                rules ||
                choices.length >= voiceChoicesNeeded ||
                Number((await published.get(projectId))?.count ?? 0) >= postsToKnow,
            ways: [...counts.values()].map(([record]) => originOf(record!).way),
            ripe:
                ripe === undefined
                    ? null
                    : { way: originOf(ripe[1][0]!).way, posts: ripe[1].map(originOf) },
        }
    }

    async function noteView(
        userId: string,
        projectId: string,
        id: string,
        found?: VoiceNoteRecord
    ): Promise<VoiceNote> {
        const project = await projectOf(userId, projectId)
        const note = found ?? (await store.note(projectId, id))
        if (note === null) throw missing()
        const { kind, statement, state, origins, guidelineId } = note
        // A rule removed on the page of the guidelines is not kept any more.
        const there =
            guidelineId !== null &&
            (await guidelines.stored(projectId)).some(entry => entry.id === guidelineId)
        return {
            id,
            projectId,
            projectName: project.name,
            kind,
            statement,
            state: state === 'kept' && !there ? 'refused' : state,
            origins: [...origins],
            guidelineId: there ? guidelineId : null,
            canDecide: await guidelines.canManage(userId, projectId),
        }
    }

    function checked(value: string): string {
        const statement = normalizeAssistantMemoryText(value)
        if (statement === '' || statement.length > 300)
            throw invalid('Write one sentence of up to 300 characters.')
        if (looksLikeAssistantMemoryCredential(statement))
            throw invalid('It cannot hold a password, a key or a token.')
        return statement
    }

    /** Proposes a sentence for the way they keep choosing. Said again, it takes the new words. */
    async function proposeNote(
        userId: string,
        projectId: string,
        input: { readonly statement: string }
    ): Promise<VoiceNote> {
        await projectOf(userId, projectId)
        const statement = checked(input.statement)
        const waiting = (await store.notes(projectId)).find(
            note => note.kind === 'way' && note.state === 'waiting'
        )
        if (waiting !== undefined) {
            await store.rewordNote(waiting.id, statement, waiting.origins, now())
            return noteView(userId, projectId, waiting.id)
        }
        const { ripe } = await voiceOf(projectId)
        if (ripe === null)
            throw new VoiceError(
                409,
                'voice_too_early',
                `Too early: it takes ${voiceChoicesNeeded} choices of the same way on different posts, and a way they refused is not proposed again.`
            )
        const id = randomUUID()
        await store.addNote({
            id,
            projectId,
            kind: 'way',
            way: voiceWayKey(ripe.way),
            statement,
            origins: ripe.posts,
            state: 'waiting',
            guidelineId: null,
            guidelineRevision: null,
            previous: null,
            createdAt: now(),
            updatedAt: now(),
        })
        return noteView(userId, projectId, id)
    }

    /** Keeps the language they asked for, at once, in place of the one before. */
    async function keepLanguage(
        userId: string,
        projectId: string,
        input: {
            readonly statement: string
            /** Their own words. */
            readonly basis: string
            readonly channels?: readonly string[] | undefined
        }
    ): Promise<VoiceNote> {
        await projectOf(userId, projectId)
        const statement = checked(input.statement)
        if (statement.length > languageRuleMax || holdsAddress(statement))
            throw invalid('Say only the language, in one short sentence.')
        const topic: ProjectGuidelineTopic = 'language'
        const known = await guidelines.channels(projectId)
        const channelIds = input.channels?.length
            ? input.channels.map(wanted => {
                  const found = known.find(
                      ({ id, name }) =>
                          id === wanted || name.toLowerCase() === wanted.trim().toLowerCase()
                  )
                  if (found === undefined) throw invalid(`No channel ${wanted}.`)
                  return found.id
              })
            : null
        const id = randomUUID()
        await store.transaction(async () => {
            const before = (await guidelines.stored(projectId)).find(
                entry =>
                    entry.topic === topic &&
                    sameAssistantMemoryChannels(entry.channelIds, channelIds)
            )
            const { entry, previous } = await guidelines.save(
                userId,
                projectId,
                {
                    topic,
                    statement,
                    channelIds,
                    source: 'assistant',
                    sourceRef: id,
                    basis: checked(input.basis.slice(0, 300)),
                },
                before
            )
            await store.addNote({
                id,
                projectId,
                kind: 'language',
                way: 'language',
                statement,
                origins: [],
                state: 'kept',
                guidelineId: entry.id,
                guidelineRevision: entry.revision,
                previous,
                createdAt: now(),
                updatedAt: now(),
            })
        })
        return noteView(userId, projectId, id)
    }

    /** What they answer: keep it, with their words when they changed them, or not. */
    async function answerNote(
        userId: string,
        projectId: string,
        id: string,
        answer: { readonly keep: boolean; readonly statement?: string | undefined }
    ): Promise<VoiceNote> {
        await projectOf(userId, projectId)
        if (!(await guidelines.canManage(userId, projectId)))
            throw new VoiceError(403, 'forbidden', 'Ask a project editor to update the guidelines.')
        await store.transaction(async () => {
            const note = await store.note(projectId, id)
            if (note === null) throw missing()
            const statement =
                answer.statement === undefined ? note.statement : checked(answer.statement)
            // Pressed twice, it is answered once.
            if (note.state === (answer.keep ? 'kept' : 'refused')) return
            if (note.state === 'refused' || (note.state === 'kept' && note.kind === 'way'))
                throw new VoiceError(409, 'voice_answered', 'This was already answered.')
            let { guidelineId, guidelineRevision } = note
            if (answer.keep) {
                const { entry } = await guidelines.save(userId, projectId, {
                    topic: 'tone',
                    statement,
                    source: 'assistant',
                    sourceRef: id,
                    origins: [...note.origins],
                })
                guidelineId = entry.id
                guidelineRevision = entry.revision
            } else if (guidelineId !== null && guidelineRevision !== null)
                await guidelines.undo(
                    userId,
                    projectId,
                    { id: guidelineId, revision: guidelineRevision },
                    note.previous
                )
            await store.settleNote(
                id,
                note.state,
                {
                    state: answer.keep ? 'kept' : 'refused',
                    statement,
                    guidelineId: answer.keep ? guidelineId : null,
                    guidelineRevision: answer.keep ? guidelineRevision : null,
                },
                now()
            )
        })
        return noteView(userId, projectId, id)
    }

    return {
        view,
        propose,
        take,
        editedPost,
        place,
        waiting,
        leave,
        plan,
        voiceOf,
        noteView,
        proposeNote,
        keepLanguage,
        answerNote,
        read: store.read,
        waitingForChannel: (projectId: string, userId: string) =>
            store.waitingForChannel(projectId, userId, now() - day),
        /** The last versions the Assistant showed to somebody, for a day. */
        shownTo: (userId: string, projectId: string) =>
            store.shownTo(projectId, userId, now() - day),
        heldBy: store.heldBy,
        answeredSince: store.answeredSince,
    }
}

export type VoiceService = ReturnType<typeof createVoiceService>
