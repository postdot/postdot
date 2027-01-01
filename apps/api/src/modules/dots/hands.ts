import { createHash } from 'node:crypto'

import {
    parseAssistantReferences,
    type AssistantApprovalSnapshot,
    type AssistantBlock,
    type SourceRead,
} from '@postdot/core'
import { defaultPermissions, type PermissionFamily } from '@postdot/core/assistant-permissions'
import type { OutsideSight } from '@postdot/core/bot-conversation'
import {
    createAssistantPermissionStore,
    createProjectSourceStore,
    dotPermissionHolder,
    type AssistantPermissionStore,
    type DatabaseHandle,
    type DotLifeStore,
    type DotRecord,
    type DotTurnRecord,
} from '@postdot/db'

import { decideAction } from '../assistant/action-decision'
import { projectOfCall } from '../assistant/assistant-tools'
import type { Companion, CompanionDecision } from '../assistant/companion'
import { readsOutside } from '../assistant/lent-tab-tools'
import { isRecord, type AssistantApi } from '../assistant/tool-support'
import { methodToolNames, useMethodToolName } from '../methods/method-tools'
import { createProjectToolName } from '../projects/project-tool'
import { addReads, readParts, type OutsideReads } from '../sources/source-reads'
import { readSourceToolName, searchSourcesToolName } from '../sources/source-tools'
import { voiceToolNames } from '../voice/voice-tools'
import { usesDashes } from './dashes'
import { waitingCardsMax } from './initiative'
import type { DotMemory } from './memory'
import { commentBlock, inboxComment } from './shows'

/**
 * What a dot may do: the tools of the Assistant, for its own projects, decided by the same
 * evaluator with the permissions the person gave to this dot. What needs the person becomes a card
 * that waits outside the turn.
 */

/** Tools that draw something in the Assistant, or reach beyond the projects of the dot. */
const elsewhere: ReadonlySet<string> = new Set([
    'list_projects',
    'list_clients',
    'create_client',
    'rename_client',
    'delete_client',
    'assign_client',
    'list_channel_health',
    'read_workspace_analytics',
    'list_notifications',
    'mark_notifications_read',
    'show_notifications',
    // It asks in its own words.
    'show_choices',
    'read_reference',
    'mark_published',
    'create_review_link',
    'revoke_review_link',
    'list_review_links',
    'approve_publication_request',
    'reject_publication_request',
])
export const offers = (tool: string) => !elsewhere.has(tool)

/** What answers somebody who is there: versions, a voice, a method. */
const answersThem: ReadonlySet<string> = new Set([...voiceToolNames, ...methodToolNames])

/** Browser actions that leave the page as it is. */
const looks: ReadonlySet<string> = new Set(['browser_read', 'browser_screenshot', 'browser_wait'])

/** What made it ask: a source, or its issues, which are never covered; null for anything else. */
export interface CardReason {
    readonly sourceId: string | null
    /** Where the source was when it was read. */
    readonly place?: string
    readonly issues: boolean
    /** What it read elsewhere, as far as it is known. */
    readonly seen?: readonly OutsideSight[]
}

export const dotPermissions = (
    database: DatabaseHandle,
    dotId: string,
    now?: () => number
): AssistantPermissionStore =>
    createAssistantPermissionStore(database, now, dotPermissionHolder(dotId))

/** The API of the person, as if only the projects of the dot existed. */
export function withinProjects(
    api: AssistantApi,
    open: () => Promise<ReadonlyMap<string, string>>
): AssistantApi {
    const outside = {
        status: 404,
        body: { error: { code: 'not_found', message: 'This is not one of your projects.' } },
    }
    // A project it has just opened, on a card they accepted, while its action runs.
    const opened = new Set<string>()
    return {
        now: api.now,
        async call(method, path, body, acknowledgement) {
            const url = new URL(path, 'http://postdot')
            if (url.pathname === '/api/projects' && method === 'POST') {
                const response = await api.call(method, path, body, acknowledgement)
                const made = isRecord(response.body) ? response.body.project : undefined
                if (response.status === 201 && isRecord(made)) opened.add(String(made.id))
                return response
            }
            // The networks this installation knows: the same for everybody, and no project in it.
            if (url.pathname === '/api/channel-profile-presets' && method === 'GET')
                return api.call(method, path)
            const projects = await open()
            if (url.pathname === '/api/projects' && method === 'GET') {
                const response = await api.call(method, '/api/projects')
                const listed = isRecord(response.body) ? response.body.projects : undefined
                // One that the person named and that is theirs: a card may open it to the dot.
                const named = url.searchParams.get('named')?.toLowerCase()
                return {
                    status: response.status,
                    body: {
                        projects: (Array.isArray(listed) ? listed : []).filter(
                            item =>
                                isRecord(item) &&
                                (named === undefined
                                    ? projects.has(String(item.id))
                                    : String(item.name).toLowerCase() === named)
                        ),
                    },
                }
            }
            if (url.pathname === '/api/search' && method === 'GET') {
                const wanted = url.searchParams.get('projectId')
                if (wanted !== null && !projects.has(wanted)) return outside
                const response = await api.call(method, path)
                const results = isRecord(response.body) ? response.body.results : undefined
                return {
                    status: response.status,
                    body: {
                        results: (Array.isArray(results) ? results : []).filter(
                            item => isRecord(item) && projects.has(String(item.projectId))
                        ),
                    },
                }
            }
            const id = /^\/api\/projects\/([^/]+)(?:\/|$)/.exec(url.pathname)?.[1]
            return id !== undefined &&
                (projects.has(decodeURIComponent(id)) || opened.has(decodeURIComponent(id)))
                ? api.call(method, path, body, acknowledgement)
                : outside
        },
    }
}

/** Every text in a value, for a check that must miss none. */
export function textsOf(value: unknown): string {
    if (typeof value === 'string') return value
    if (Array.isArray(value)) return value.map(textsOf).join('\n')
    return isRecord(value) ? Object.values(value).map(textsOf).join('\n') : ''
}

/** What the publications of an action say, as they would leave: the post and its version. */
async function publicTexts(
    api: AssistantApi,
    snapshot: AssistantApprovalSnapshot
): Promise<string> {
    const texts: string[] = []
    for (const { id } of snapshot.targets) {
        if (id === '' || id === 'new') continue
        const { status, body } = await api.call(
            'GET',
            `/api/projects/${encodeURIComponent(snapshot.project.id)}/publications/${encodeURIComponent(id)}/editor`
        )
        const editor = status === 200 && isRecord(body) ? body.editor : undefined
        if (!isRecord(editor)) continue
        if (isRecord(editor.post))
            texts.push(textsOf([editor.post.title, editor.post.sourceContent]))
        if (isRecord(editor.draft)) texts.push(textsOf(editor.draft.content))
    }
    return texts.join('\n')
}

/** Actions that write words the public will read. */
const writes: ReadonlySet<string> = new Set(['create_draft', 'edit_draft', 'reply_to_comment'])
/** Actions that send a draft on its way. */
const leaves: ReadonlySet<string> = new Set(['schedule_publications', 'submit_for_approval'])

/** The first media of a draft nobody described, neither for this post nor in the library. */
async function withoutDescription(
    api: AssistantApi,
    projectId: string,
    args: Readonly<Record<string, unknown>>
): Promise<string | null> {
    const media = Array.isArray(args.media) ? args.media : []
    const said = Array.isArray(args.mediaDescriptions) ? args.mediaDescriptions : []
    for (const [index, value] of media.entries()) {
        if (typeof value !== 'string') continue
        if (typeof said[index] === 'string' && said[index].trim() !== '') continue
        const id = parseAssistantReferences(value)[0]?.id ?? value.trim()
        const { status, body } = await api.call(
            'GET',
            `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(id)}`
        )
        const asset = status === 200 && isRecord(body) && isRecord(body.asset) ? body.asset : null
        // What is not there is said by the tool itself.
        if (asset !== null && !asset.defaultAccessibilityText) return String(asset.originalFilename)
    }
    return null
}

export function createDotHands(options: {
    readonly database: DatabaseHandle
    readonly life: DotLifeStore
    readonly memory: DotMemory
    readonly now: () => number
    /** What the person wrote for this turn, newest first. */
    readonly said: (dot: DotRecord, turn: DotTurnRecord) => Promise<string>
    /** Whether that only says yes to the one question the bot had just asked. */
    readonly agreed: (
        dot: DotRecord,
        turn: DotTurnRecord,
        projectId: string,
        tool: string
    ) => Promise<string | null>
    /** What came from outside in the turns that the model still reads. */
    readonly outsideInView: (dot: DotRecord) => Promise<OutsideReads>
    /** Notes that a turn read something else than a source of its projects. */
    readonly readElsewhere: (
        turn: DotTurnRecord,
        call: Parameters<Companion['before']>[0]
    ) => Promise<void>
    /**
     * Which place a source is now, and whether the people of the project say that everything there is
     * theirs. It counts for what the dot does in that project, and nowhere else.
     */
    readonly placeNow: (
        projectId: string,
        sourceId: string
    ) => Promise<{
        readonly place: string
        readonly ours: boolean
    } | null>
    /** The publications of the drafts it made, in the whole conversation. */
    readonly drafted: (dotId: string) => Promise<string>
    readonly onCard: (dot: DotRecord, cardId: string) => Promise<void>
    /** Draws something in the conversation, for this call. */
    readonly show: (
        dot: DotRecord,
        turn: DotTurnRecord,
        call: { readonly id: string; readonly name: string },
        block: AssistantBlock
    ) => Promise<void>
    /** The words of a post as the project writes: without long dashes when it uses none. */
    readonly inItsWords: (
        dot: DotRecord,
        projectId: string,
        args: Readonly<Record<string, unknown>>
    ) => Promise<Readonly<Record<string, unknown>>>
    /** Why a post could not leave as it is; null when it could. */
    readonly notReady: (
        dot: DotRecord,
        snapshot: AssistantApprovalSnapshot
    ) => Promise<string | null>
    /** Whether something says how a project speaks (ADR-121); null when nobody can tell. */
    readonly voiceKnown: (projectId: string) => Promise<boolean | null>
    /** The switch that stops everything nobody started (ADR-105). */
    readonly stopped: () => Promise<boolean>
}) {
    const { life, memory, now } = options
    const sources = createProjectSourceStore(options.database)
    /** What a turn was told once. */
    const told = new Set<string>()
    /** Whether this is the first time. */
    function once(turn: DotTurnRecord, what: string): boolean {
        const key = `${what}:${turn.id}`
        if (told.has(key)) return false
        // A turn is short: what is old here is over.
        if (told.size > 200) told.clear()
        told.add(key)
        return true
    }

    /** The first private word an action would let out. */
    async function leak(dotId: string, text: string): Promise<string | null> {
        if (text.trim()) {
            const open = await memory.openProjects(await memory.requireDot(dotId))
            for (const projectId of open.keys())
                if (await sources.containsPrivateText(projectId, text))
                    return 'Not done: the text repeats private repository material. Leave it out.'
        }
        const [found] = await memory.privateLeaks(dotId, text)
        return found === undefined
            ? null
            : `Not done: “${found.term}” is private, they asked that it never be public. Say it another way, without it and without a hint of it.`
    }

    async function askWithCard(
        dot: DotRecord,
        turn: DotTurnRecord,
        call: Parameters<Companion['before']>[0],
        snapshot: AssistantApprovalSnapshot,
        remember?: PermissionFamily,
        because: readonly CardReason[] = []
    ): Promise<CompanionDecision> {
        const waiting = await life.waitingCards(dot.id)
        const target = snapshot.targets[0]?.id
        const same = waiting.filter(card =>
            // One bot at a time, and one page: what it shows now is what the newest card is about.
            snapshot.bot !== undefined
                ? card.tool === call.name
                : call.name === createProjectToolName || call.name === 'create_channel'
                  ? card.tool === call.name &&
                    card.projectId === snapshot.project.id &&
                    (card.snapshot as unknown as AssistantApprovalSnapshot).targets[0]?.title ===
                        snapshot.targets[0]?.title
                  : snapshot.browserSubmit !== undefined
                    ? card.projectId === snapshot.project.id && card.tool.startsWith('browser_')
                    : (call.name === 'add_source' || call.name === 'add_feed') &&
                        snapshot.url !== undefined
                      ? card.projectId === snapshot.project.id &&
                        card.tool === call.name &&
                        (card.snapshot as unknown as AssistantApprovalSnapshot).url === snapshot.url
                      : call.name === 'update_project_settings'
                        ? card.projectId === snapshot.project.id && card.tool === call.name
                        : target !== undefined &&
                          target !== 'new' &&
                          card.tool === call.name &&
                          (card.snapshot as unknown as AssistantApprovalSnapshot).targets[0]?.id ===
                              target
        )
        const alone = turn.kind === 'wake' || turn.kind === 'event'
        // Somebody who wants few proposals gets those they count on, and what repairs something.
        if (
            alone &&
            dot.initiative === 'little' &&
            !(await life.turnHappenings(dot.id, turn.id)).some(
                ({ kind }) => kind === 'wake' || kind === 'failed'
            )
        )
            return {
                kind: 'refuse',
                why: 'Not done: they want few proposals, and nobody asked for this one. When it must not wait, tell them in a few words; otherwise leave it.',
            }
        const most = waitingCardsMax[dot.initiative]
        // Limit unsolicited turns, without cutting a task off halfway through its proposals.
        const pending = new Set(
            waiting.filter(card => !same.includes(card)).map(card => card.turnId)
        )
        if (alone && !pending.has(turn.id) && pending.size >= most)
            return {
                kind: 'refuse',
                why: `Not done: ${most === 1 ? 'one proposal already waits' : `${most} proposals already wait`} for their answer. Another one now would only pile up.`,
            }
        // One turn, one call, one card: a restart finds the one it made.
        const id = createHash('sha256').update(`${turn.id}:${call.id}`).digest('hex').slice(0, 32)
        if ((await life.card(dot.id, id)) === null) {
            // The newest one on the same post is the one that counts.
            for (const card of same)
                await life.decideCard(dot.id, card.id, 'withdrawn', null, now())
            await life.addCard({
                id,
                dotId: dot.id,
                projectId: snapshot.project.id,
                turnId: turn.id,
                tool: call.name,
                arguments: { ...call.arguments, project: snapshot.project.id },
                snapshot: snapshot as unknown as Record<string, unknown>,
                remember: remember ?? null,
                because: because.length === 0 ? null : JSON.stringify(because),
                createdAt: now(),
            })
            await options.onCard(dot, id)
        }
        // Only the person can say that a source is theirs, on the card: the dot tells why it asks.
        const why =
            because.length === 0
                ? ''
                : 'You ask because of what you read; the card tells them what it was and what they can do about it. '
        const [opened] = snapshot.targets
        const theirs =
            call.name === createProjectToolName && opened !== undefined && opened.id !== 'new'
                ? `${opened.title} exists already, only not among your projects: the card lets you work there, and nothing is created. Say that in one short sentence, without any other reason. `
                : ''
        return {
            kind: 'answer',
            text: `${theirs}${
                snapshot.browserSubmit === undefined
                    ? ''
                    : 'Leave the page as it is until they answer: anything you do on it takes this card back. '
            }NOT DONE. ${
                snapshot.targets.length > 0 ? 'Nothing is planned, moved or public. ' : ''
            }A card waits. Call every other independent tool for this task now so they can decide together. Only steps that need this result must wait. ${why}${
                alone
                    ? 'If they should hear about it now, tell them why in a few words. '
                    : 'Say why in a few words. '
            }Write it as something you propose: “Saturday morning then, if that suits you.” Never “Moved to Saturday” or “It is planned”: that would be a lie until they accept. Do not repeat what the card shows, and do not call this again for the same thing.`,
        }
    }

    const before =
        (dotId: string): Companion['before'] =>
        async (asked, tool, api, look) => {
            let call = asked
            const dot = await memory.requireDot(dotId)
            const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
            if (turn === null) return { kind: 'refuse', why: 'Not done: this turn is over.' }
            const alone = turn.kind === 'wake' || turn.kind === 'event'
            if (alone && (dot.state === 'paused' || (await options.stopped())))
                return { kind: 'refuse', why: 'Not done: you were paused. Stop here.' }
            if (alone && call.name.startsWith('show_'))
                return {
                    kind: 'refuse',
                    why: 'Not done: they are not here to see it. Only tell reaches them.',
                }
            // A search, an address or a page carries words out as surely as a post.
            // Alone, it may follow a method they keep, and never makes them choose one.
            if (alone && call.name === useMethodToolName)
                call = { ...call, arguments: { ...call.arguments, facts: [] } }
            else if (alone && answersThem.has(call.name))
                return {
                    kind: 'refuse',
                    why: 'Not done: they are not here to choose. Write one post, and propose it.',
                }
            if (
                tool.write ||
                answersThem.has(call.name) ||
                call.name.startsWith('web_') ||
                call.name.startsWith('tab_') ||
                (call.name.startsWith('browser_') && !looks.has(call.name))
            ) {
                const why = await leak(dotId, textsOf(call.arguments))
                if (why !== null) return { kind: 'refuse', why }
            }
            // Noted before it happens: the sources of a project say themselves what they show.
            if (
                readsOutside(call.name) &&
                call.name !== searchSourcesToolName &&
                call.name !== readSourceToolName
            )
                await options.readElsewhere(turn, call)
            if (answersThem.has(call.name)) {
                const { id } = await projectOfCall(api, call)
                const leave = await dotPermissions(options.database, dotId, now).read(
                    dot.userId,
                    id
                )
                if (
                    call.name === useMethodToolName &&
                    leave.publish?.choice === 'alone' &&
                    once(turn, 'choice')
                )
                    return {
                        kind: 'refuse',
                        why: 'Not done: they let you decide. Write the posts with what you know and plan them, without a method to choose. Only if they asked for one, call this again.',
                    }
                return {
                    kind: 'run',
                    projectId: id,
                    arguments: usesDashes(await options.said(dot, turn))
                        ? call.arguments
                        : await options.inItsWords(dot, id, call.arguments),
                }
            }
            if (call.name.startsWith('tab_'))
                return { kind: 'refuse', why: 'Not done: only the person can use this tab.' }
            if (!tool.write) return { kind: 'run' }
            const project = await projectOfCall(api, call)
            const said = alone ? '' : await options.said(dot, turn)
            if (writes.has(call.name) && !usesDashes(said))
                call = {
                    ...call,
                    arguments: await options.inItsWords(dot, project.id, call.arguments),
                }
            if (call.name === 'reply_to_comment') {
                const { publication, comment, text } = call.arguments
                const row = await inboxComment(api, project.id, publication, comment)
                // Postdot cannot post it: the person does, with the text and the way there.
                if (row?.canReply === false && typeof text === 'string' && text.trim() !== '') {
                    if (alone)
                        return {
                            kind: 'refuse',
                            why: 'Not done: Postdot cannot post a reply there, the person has to. When it deserves their time, tell them.',
                        }
                    await options.show(
                        dot,
                        turn,
                        call,
                        await commentBlock(life, project, row, text.trim())
                    )
                    return {
                        kind: 'answer',
                        text: 'Postdot cannot post a reply on this channel. They now see the comment with your text, a button to copy it and the way to the comment: posting it is one gesture for them. Say so in a few words, without repeating the text.',
                    }
                }
            }
            const permissions = await dotPermissions(options.database, dotId, now).read(
                dot.userId,
                project.id
            )
            // One draft is a guess while nothing says how the project speaks. Said once: they may want
            // this very text. Whoever let it publish alone does not want to choose.
            if (
                call.name === 'create_draft' &&
                !alone &&
                permissions.publish?.choice !== 'alone' &&
                (await options.voiceKnown(project.id)) === false &&
                once(turn, 'versions')
            )
                return {
                    kind: 'refuse',
                    why: 'Not done: nothing says yet how this project speaks. Show versions with propose_versions, and they take one. Only if they gave you the exact text, or asked for a single post, call create_draft again.',
                }
            if (call.name === 'create_draft') {
                const silent = await withoutDescription(api, project.id, call.arguments)
                if (silent !== null)
                    return {
                        kind: 'refuse',
                        why: `Not done: say in mediaDescriptions what ${silent} shows, in one sentence, for people who cannot see it.`,
                    }
            }
            let reasons: readonly CardReason[] = []
            const decision = await decideAction({
                tool: call.name,
                free: !tool.approval,
                crossProject: false,
                said,
                quoted: call.arguments.asked,
                agreed: async () =>
                    alone ? null : options.agreed(dot, turn, project.id, call.name),
                unattended: false,
                initiative: alone,
                standing: true,
                level: async () => null,
                choice: async family => permissions[family]?.choice ?? null,
                look: async () => {
                    const work = await look.work()
                    const reads = addReads(
                        work.outside ?? { elsewhere: work.everReadOutside, sources: [] },
                        await options.outsideInView(dot)
                    )
                    const elsewhere = reads.elsewhere || turn.outside
                    const wary: SourceRead[] = []
                    // Read in another project, or before the source became another place.
                    let away = false
                    for (const part of readParts(reads.sources)) {
                        const now = await options.placeNow(part.projectId, part.sourceId)
                        const here =
                            part.projectId === project.id &&
                            part.place !== undefined &&
                            part.place === now?.place
                        if (here && now?.ours === true && !part.issues) continue
                        wary.push(part)
                        if (!here) away = true
                    }
                    const everReadOutside = elsewhere || wary.length > 0
                    // A source is named only when it is the whole reason: saying that it is theirs
                    // would change nothing otherwise.
                    // An issue is a reason of its own too, whatever is said of the rest.
                    const issues = wary.filter(part => part.issues)
                    reasons =
                        elsewhere || away
                            ? [
                                  {
                                      sourceId: null,
                                      issues: false,
                                      ...(reads.seen === undefined ? {} : { seen: reads.seen }),
                                  },
                              ]
                            : (issues.length > 0 ? issues : wary).map(part => ({
                                  sourceId: part.sourceId,
                                  place: part.place!,
                                  issues: part.issues,
                              }))
                    return {
                        snapshot: await look.capture(project, call.arguments),
                        made: `${work.made}\n${await options.drafted(dotId)}`,
                        readOutside:
                            everReadOutside &&
                            (work.readOutside || turn.outside || turn.reads !== null),
                        everReadOutside,
                    }
                },
                now,
            })
            if (decision.snapshot !== undefined) {
                const why = await leak(dotId, await publicTexts(api, decision.snapshot))
                if (why !== null) return { kind: 'refuse', why }
            }
            if (decision.snapshot !== undefined && leaves.has(call.name)) {
                const why = await options.notReady(dot, decision.snapshot)
                // They would accept something that cannot leave.
                if (why !== null)
                    return { kind: 'refuse', why: `Not done: it could not leave as it is. ${why}` }
            }
            if (decision.kind === 'ask')
                return askWithCard(
                    dot,
                    turn,
                    call,
                    decision.snapshot,
                    decision.remember,
                    decision.cautious === true ? reasons : []
                )
            return {
                kind: 'run',
                projectId: project.id,
                arguments: call.arguments,
                ...(decision.snapshot === undefined ? {} : { snapshot: decision.snapshot }),
                ...(decision.permission === undefined ||
                defaultPermissions[decision.permission] === 'alone'
                    ? {}
                    : { permission: decision.permission }),
            }
        }

    /** Pressing something on a page that sends it: a card, whatever it was given leave for. */
    const onPage =
        (dotId: string): Companion['onPage'] =>
        async (call, project, submit) => {
            const dot = await memory.requireDot(dotId)
            const turn = dot.turnId === null ? null : await life.turn(dot.turnId)
            if (turn === null) return { kind: 'refuse', why: 'Not done: this turn is over.' }
            return askWithCard(dot, turn, call, {
                project,
                targets: [],
                ...(submit.url === null ? {} : { url: submit.url }),
                browserSubmit: submit,
            })
        }

    /** What it does on a page takes back the card that was about it. */
    async function pageMoves(dotId: string, projectId: string, action: string): Promise<boolean> {
        if (looks.has(action)) return false
        let moved = false
        for (const card of await life.waitingCards(dotId))
            if (card.projectId === projectId && card.tool.startsWith('browser_'))
                moved = (await life.decideCard(dotId, card.id, 'withdrawn', null, now())) || moved
        return moved
    }

    return { before, onPage, pageMoves, askWithCard, leak, publicTexts }
}
