import { randomUUID } from 'node:crypto'

import {
    formatAssistantLocalTime,
    looksLikeAssistantMemoryCredential,
    parseAssistantLocalTime,
} from '@postdot/core'
import type {
    AccessStore,
    DotDirectionRecord,
    DotEntryKind,
    DotEntryRecord,
    DotPatch,
    DotRecord,
    DotStore,
} from '@postdot/db'

import { renderDotContext, type DotContext } from './context'
import { publicationStatement, statementOfEvent, type DotServerEvent } from './events'
import { recall } from './recall'
import {
    containsTerm,
    findQuote,
    onlyQuestion,
    plain,
    restsOn,
    sameStatement,
    saysYes,
    sharedParts,
    speaksOf,
    tellsApart,
} from './text'

/**
 * The memory of a dot (ADR-117). Every way in goes through here: the facts a model finds in the
 * person's messages, what the dot asks to keep, what the server saw happen and what the person
 * writes. An entry is kept only with a source the server checked, and a fact that stops being true
 * is closed, never lost. Only the person erases.
 */

export const dotStatementMaxLength = 300
export const dotDirectionMaxLength = 500
const quoteMaxLength = 300
const privateTermsMax = 6
/** What a card or a publication did stops being news; it stays findable. */
const resultLifetime = 180 * 86_400_000
const eventBatch = 500

export class DotError extends Error {
    constructor(
        readonly code: 'dot_missing' | 'dot_invalid' | 'dot_project' | 'dot_card' | 'dot_limit',
        message: string
    ) {
        super(message)
    }
}

interface Cited {
    readonly messageId: number
    /** Words of the person, as they are in that message. */
    readonly quote: string
    /** When the quote only says yes: the words of the dot it answers, from the message before. */
    readonly asked?: string
}

/** One change to the memory, proposed by a model and decided here. */
export type DotProposal = Cited &
    (
        | {
              readonly op: 'add'
              readonly kind: DotEntryKind
              readonly projectId: string | null
              readonly statement: string
              readonly private?: boolean
              readonly privateTerms?: readonly string[]
              /** Local dates, `YYYY-MM-DD`. */
              readonly since?: string
              readonly expires?: string
              readonly replaces?: readonly string[]
              /** The model says the fact is of a kind that is never kept. */
              readonly sensitive?: boolean
              /** The person denies having said what the entries in `replaces` hold. */
              readonly neverSaid?: boolean
          }
        | {
              /** `over`: no longer true. `drop`: the person asks to leave it aside. */
              readonly op: 'confirm' | 'dispute' | 'over' | 'drop'
              readonly entryId: string
              readonly neverSaid?: boolean
          }
        | { readonly op: 'direction'; readonly projectId: string; readonly statement: string }
    )

export type DotRefusal =
    | 'learning_off'
    | 'source'
    | 'quote'
    | 'unrelated'
    /** A yes, to nothing or to several things. */
    | 'assent'
    /** A denial that names no fact, and nothing tells which one it is about. */
    | 'vague'
    | 'statement'
    | 'credential'
    | 'sensitive'
    | 'project'
    | 'expired'
    | 'entry'
    | 'older'
    | 'direction'

export type DotOutcome =
    | { readonly kept: true; readonly entryId: string | null }
    | { readonly kept: false; readonly why: DotRefusal }

export interface DotEntryView extends DotEntryRecord {
    readonly projectName: string | null
    /** False when the dot may no longer open the project: it does not see the entry. */
    readonly open: boolean
}

export interface PrivateLeak {
    readonly entryId: string
    readonly term: string
}

export interface DotMemoryOptions {
    readonly store: DotStore
    readonly access: Pick<AccessStore, 'canAccessProject' | 'listProjectMembershipsForUser'>
    /** An archived project keeps what is known and stops showing it. */
    readonly projectActive?: (projectId: string) => Promise<boolean>
    /** The memory switch of the installation (ADR-106): off, no dot learns. */
    readonly allowed?: () => boolean
    readonly now?: () => number
    readonly createId?: () => string
}

const length = (text: string) => [...text].length
const isLive = (entry: DotEntryRecord, now: number) =>
    entry.closedAt === null && (entry.expiresAt === null || entry.expiresAt > now)

export function createDotMemory(options: DotMemoryOptions) {
    const { store, access } = options
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID

    const learns = (dot: DotRecord) => dot.learning && options.allowed?.() !== false

    async function requireDot(dotId: string): Promise<DotRecord> {
        const dot = await store.read(dotId)
        if (dot === null) throw new DotError('dot_missing', 'This bot was not found.')
        return dot
    }

    /** The dot of this person, for everything a person asks. */
    async function own(userId: string, dotId: string): Promise<DotRecord> {
        const dot = await requireDot(dotId)
        if (dot.userId !== userId) throw new DotError('dot_missing', 'This bot was not found.')
        return dot
    }

    /** Erases what dots hold about projects their person can no longer open. */
    async function prune(userId?: string, projectId?: string): Promise<void> {
        for (const scope of await store.scopes(userId ?? null, projectId ?? null))
            if (!(await access.canAccessProject(scope.projectId, scope.userId)))
                await store.change(scope.dotId, () =>
                    store.removeProject(scope.dotId, scope.projectId)
                )
    }

    /** The projects the dot may open now, with their names. */
    async function openProjects(
        dot: Pick<DotRecord, 'userId' | 'allProjects' | 'projectIds'>
    ): Promise<ReadonlyMap<string, string>> {
        const candidates = dot.allProjects
            ? (await access.listProjectMembershipsForUser(dot.userId))
                  .filter(item => item.state === 'active')
                  .map(item => item.projectId)
            : dot.projectIds
        const open: string[] = []
        for (const id of new Set(candidates))
            if (
                (await access.canAccessProject(id, dot.userId)) &&
                ((await options.projectActive?.(id)) ?? true)
            )
                open.push(id)
        return store.projectNames(open)
    }

    /** The days of a dot are those of its first project. */
    const zone = async (projects: ReadonlyMap<string, string>) =>
        (await store.timeZone([...projects.keys()])) ?? 'UTC'

    function cleanStatement(text: string, limit: number): string | DotRefusal {
        const statement = plain(text)
        if (statement === '' || length(statement) > limit) return 'statement'
        return looksLikeAssistantMemoryCredential(statement) ? 'credential' : statement
    }

    /** Terms found in the person's words, without the names everybody already reads in public. */
    function privateTermsOf(
        proposed: readonly string[],
        texts: readonly string[],
        projects: ReadonlyMap<string, string>
    ): string[] {
        const names = [...projects.values()]
        return [...new Set(proposed.map(plain))]
            .filter(
                term =>
                    term !== '' &&
                    length(term) <= 80 &&
                    texts.some(text => containsTerm(text, term)) &&
                    !names.some(name => containsTerm(name, term))
            )
            .slice(0, privateTermsMax)
    }

    const blank = (dotId: string) => ({
        id: createId(),
        dotId,
        private: false,
        privateTerms: [],
        expiresAt: null,
        messageId: null,
        messageAt: null,
        quote: null,
        askedMessageId: null,
        askedQuote: null,
        eventId: null,
        subject: null,
        confirmedAt: null,
        disputedAt: null,
        closedAt: null,
        closedAs: null,
        replacedBy: null,
        createdAt: now(),
    })

    /**
     * The one fact a denial is about: the one its words name, or else the one the dot had just
     * spoken of. Null when several would do.
     */
    async function denied(
        dotId: string,
        proposal: DotProposal,
        live: readonly DotEntryRecord[]
    ): Promise<string | null> {
        const best = (text: string) => {
            const ranked = live
                .map(entry => ({
                    id: entry.id,
                    shared: sharedParts(text, `${entry.statement} ${entry.quote ?? ''}`),
                }))
                .filter(item => item.shared > 0)
                .sort((a, b) => b.shared - a.shared)
            const [first, second] = ranked
            // Far ahead of the next one, or it could be either.
            return first !== undefined && first.shared > 2 * (second?.shared ?? 0) ? first.id : null
        }
        const before = await store.answered(dotId, proposal.messageId)
        return best(proposal.quote) ?? (before === null ? null : best(before.text))
    }

    async function decide(
        dot: DotRecord,
        projects: ReadonlyMap<string, string>,
        timeZone: string,
        proposal: DotProposal
    ): Promise<DotOutcome> {
        const refuse = (why: DotRefusal): DotOutcome => ({ kept: false, why })
        const message = await store.message(dot.id, proposal.messageId)
        if (message === null || message.author !== 'person') return refuse('source')
        const quote = findQuote(message.text, proposal.quote)
        if (quote === null || length(quote) > quoteMaxLength) return refuse('quote')
        const live = (await store.liveEntries(dot.id)).filter(
            entry => entry.projectId === null || projects.has(entry.projectId)
        )
        let cited = {
            messageId: message.id,
            messageAt: message.saidAt,
            quote: plain(quote),
            askedMessageId: null as number | null,
            askedQuote: null as string | null,
        }
        /** The words that prove a statement: the person's, or the question they said yes to. */
        let proof = quote
        const assent = saysYes(quote)
        if (assent) {
            const before = await store.answered(dot.id, message.id)
            const question = before === null ? null : onlyQuestion(before.text)
            const asked = question === null ? null : findQuote(question, proposal.asked ?? question)
            if (asked === null || length(asked) > quoteMaxLength) return refuse('assent')
            proof = asked
            cited = { ...cited, askedMessageId: before!.id, askedQuote: plain(asked) }
        }
        const proves = (statement: string) =>
            assent ? restsOn(statement, proof) : speaksOf(statement, proof)

        if (proposal.op === 'direction') {
            if (!projects.has(proposal.projectId)) return refuse('project')
            const statement = cleanStatement(proposal.statement, dotDirectionMaxLength)
            if (statement === 'statement' || statement === 'credential') return refuse(statement)
            if (!proves(statement)) return refuse('unrelated')
            const current = (await store.directions(dot.id)).find(
                item => item.projectId === proposal.projectId
            )
            // What the person wrote themselves stands until they change it.
            if (current?.author === 'person') return refuse('direction')
            if ((current?.messageId ?? 0) > message.id) return refuse('older')
            await store.writeDirection(dot.id, {
                projectId: proposal.projectId,
                statement,
                author: 'message',
                messageId: message.id,
                quote: [cited.askedQuote, cited.quote].filter(Boolean).join(' '),
                updatedAt: now(),
            })
            return { kept: true, entryId: null }
        }

        if (proposal.op !== 'add') {
            const entry = live.find(item => item.id === proposal.entryId)
            if (entry === undefined) return refuse('entry')
            // An older message says nothing about a fact that came after it.
            if ((entry.messageId ?? 0) > message.id) return refuse('older')
            const denies = proposal.op === 'dispute' || proposal.neverSaid === true
            if (denies && (await denied(dot.id, proposal, live)) !== entry.id)
                return refuse('vague')
            if (proposal.op === 'confirm' && !denies)
                await store.confirmEntry(dot.id, entry.id, message.saidAt)
            // The person denies it, the source says otherwise: both stay in view.
            else if (denies) await store.disputeEntry(dot.id, entry.id, message.saidAt)
            else
                await store.closeEntry(
                    dot.id,
                    entry.id,
                    proposal.op === 'drop' ? 'dropped' : 'over',
                    now()
                )
            return { kept: true, entryId: entry.id }
        }

        if (proposal.sensitive === true) return refuse('sensitive')
        if (proposal.projectId !== null && !projects.has(proposal.projectId))
            return refuse('project')
        const statement = cleanStatement(proposal.statement, dotStatementMaxLength)
        if (statement === 'statement' || statement === 'credential') return refuse(statement)
        if (!proves(statement)) return refuse('unrelated')
        const expiresAt =
            proposal.expires === undefined
                ? null
                : parseAssistantLocalTime(`${proposal.expires} 23:59`, timeZone)
        if (expiresAt !== null && expiresAt <= now()) return refuse('expired')
        const known = live.find(
            entry =>
                entry.projectId === proposal.projectId && sameStatement(entry.statement, statement)
        )
        // The same words say it again, unless they make private what was not.
        if (known !== undefined && (known.private || proposal.private !== true)) {
            await store.confirmEntry(dot.id, known.id, message.saidAt)
            return { kept: true, entryId: known.id }
        }
        const replaced = live.filter(
            entry => entry.id === known?.id || proposal.replaces?.includes(entry.id)
        )
        if (replaced.some(entry => (entry.messageId ?? 0) > message.id)) return refuse('older')
        // Something true for one project is an exception to a general fact, not its end.
        const superseded = replaced.filter(
            entry => proposal.projectId === null || entry.projectId === proposal.projectId
        )
        const saidOn = formatAssistantLocalTime(message.saidAt, timeZone).slice(0, 10)
        const since =
            proposal.since === undefined || proposal.since === saidOn
                ? null
                : parseAssistantLocalTime(`${proposal.since} 12:00`, timeZone)
        const isPrivate = proposal.private === true
        const own = isPrivate
            ? privateTermsOf(proposal.privateTerms ?? [], [proof, statement], projects)
            : []
        // A word that was guarded stays guarded, unless the new fact says it openly.
        const guarded = superseded
            .flatMap(entry => entry.privateTerms)
            .filter(term => isPrivate || !containsTerm(statement, term))
        const entry: DotEntryRecord = {
            ...blank(dot.id),
            projectId: proposal.projectId,
            kind: proposal.kind,
            statement,
            private: isPrivate,
            privateTerms: [...new Set([...own, ...guarded])],
            since: since ?? message.saidAt,
            expiresAt,
            source: 'message',
            ...cited,
        }
        await store.insertEntry(entry)
        const about = proposal.neverSaid === true ? await denied(dot.id, proposal, live) : null
        for (const old of superseded)
            if (proposal.neverSaid === true) {
                if (old.id === about) await store.disputeEntry(dot.id, old.id, message.saidAt)
            } else await store.closeEntry(dot.id, old.id, 'replaced', now(), entry.id)
        return { kept: true, entryId: entry.id }
    }

    async function apply(
        dotId: string,
        proposals: readonly DotProposal[]
    ): Promise<readonly DotOutcome[]> {
        const dot = await requireDot(dotId)
        const projects = await openProjects(dot)
        const timeZone = await zone(projects)
        return store.change(dotId, async () => {
            // Read again under the lock: the person may have switched learning off meanwhile.
            const current = await requireDot(dotId)
            const outcomes: DotOutcome[] = []
            for (const proposal of proposals)
                outcomes.push(
                    learns(current)
                        ? await decide(current, projects, timeZone, proposal)
                        : { kept: false, why: 'learning_off' }
                )
            if (outcomes.some(item => item.kept)) await store.memoryChanged(dotId, now())
            return outcomes
        })
    }

    async function insertEvent(
        dotId: string,
        event: {
            readonly id: string
            readonly projectId: string | null
            readonly subject: string
            readonly kind: DotEntryKind
            readonly statement: string
            readonly at: number
            readonly expiresAt?: number
        }
    ): Promise<void> {
        const before = (await store.liveEntries(dotId)).filter(
            entry => entry.source === 'event' && entry.subject === event.subject
        )
        if (before.some(entry => entry.statement === event.statement)) return
        const entry: DotEntryRecord = {
            ...blank(dotId),
            projectId: event.projectId,
            kind: event.kind,
            statement: event.statement,
            since: event.at,
            expiresAt: event.expiresAt ?? null,
            source: 'event',
            eventId: event.id,
            subject: event.subject,
        }
        if (!(await store.insertEntry(entry))) return
        for (const old of before) await store.closeEntry(dotId, old.id, 'replaced', now(), entry.id)
        await store.memoryChanged(dotId, now())
    }

    /** Keeps what happened to the publications of the dot's projects since the last time. */
    async function readEvents(dot: DotRecord, projects: ReadonlyMap<string, string>) {
        if (!learns(dot)) return store.skipEvents(dot.id)
        const timeZone = await zone(projects)
        await store.change(dot.id, async () => {
            const after = (await requireDot(dot.id)).eventSequence
            let reached = await store.latestEvent()
            if (reached <= after) return
            const facts = []
            for (const projectId of projects.keys()) {
                const page = await store.publicationFacts(projectId, after, eventBatch)
                if (page.length === eventBatch) reached = Math.min(reached, page.at(-1)!.sequence)
                facts.push(...page)
            }
            for (const fact of facts.filter(item => item.sequence <= reached))
                await insertEvent(dot.id, {
                    id: fact.eventId,
                    projectId: fact.projectId,
                    subject: `publication:${fact.publicationId}`,
                    kind: 'result',
                    statement: publicationStatement(fact, timeZone),
                    at: fact.occurredAt,
                    expiresAt: fact.occurredAt + resultLifetime,
                })
            await store.readEvents(dot.id, reached)
        })
    }

    async function view(
        dot: DotRecord,
        entries: readonly DotEntryRecord[]
    ): Promise<DotEntryView[]> {
        const open = await openProjects(dot)
        const names = await store.projectNames([
            ...new Set(entries.flatMap(entry => entry.projectId ?? [])),
        ])
        return entries.map(entry => ({
            ...entry,
            projectName: entry.projectId === null ? null : (names.get(entry.projectId) ?? null),
            open: entry.projectId === null || open.has(entry.projectId),
        }))
    }

    function checkedName(value: string, what: string): string {
        const text = plain(value)
        if (text === '' || length(text) > 60)
            throw new DotError('dot_invalid', `Choose a ${what} of 1 to 60 characters.`)
        return text
    }

    async function checkProjects(userId: string, projectIds: readonly string[]) {
        for (const id of projectIds)
            if (!(await access.canAccessProject(id, userId)))
                throw new DotError('dot_project', 'This project is not available.')
    }

    return {
        apply,
        prune,
        learns,
        openProjects,
        zone,
        requireDot,

        async create(
            userId: string,
            input: {
                readonly name: string
                readonly face: string
                readonly projects: 'all' | readonly string[]
            },
            /** The most a person may have. */
            most?: number
        ): Promise<DotRecord> {
            const projectIds = input.projects === 'all' ? [] : input.projects
            await checkProjects(userId, projectIds)
            const id = createId()
            const made = await store.create(
                {
                    id,
                    userId,
                    name: checkedName(input.name, 'name'),
                    face: checkedName(input.face, 'face'),
                    allProjects: input.projects === 'all',
                    projectIds,
                },
                now(),
                most
            )
            if (!made)
                throw new DotError(
                    'dot_limit',
                    `You already have ${most} bots, the most one person may have. Remove one to create another.`
                )
            return requireDot(id)
        },
        list: (userId: string) => store.list(userId),
        async read(userId: string, dotId: string): Promise<DotRecord> {
            return own(userId, dotId)
        },
        async update(
            userId: string,
            dotId: string,
            patch: Omit<DotPatch, 'allProjects'> & {
                readonly projects?: 'all' | readonly string[]
            }
        ): Promise<DotRecord> {
            const before = await own(userId, dotId)
            const { projects, ...values } = patch
            if (projects !== undefined && projects !== 'all') await checkProjects(userId, projects)
            await store.change(dotId, async () => {
                await store.update(
                    dotId,
                    {
                        ...values,
                        ...(values.name === undefined
                            ? {}
                            : { name: checkedName(values.name, 'name') }),
                        ...(values.face === undefined
                            ? {}
                            : { face: checkedName(values.face, 'face') }),
                        ...(projects === undefined ? {} : { allProjects: projects === 'all' }),
                    },
                    now()
                )
                if (projects !== undefined)
                    await store.setProjects(dotId, projects === 'all' ? [] : projects)
                if (values.learning !== undefined && values.learning !== before.learning) {
                    // What was said while learning was off is never read afterwards.
                    await store.learned(dotId, (await requireDot(dotId)).lastMessageId)
                    await store.skipEvents(dotId)
                }
            })
            return requireDot(dotId)
        },
        async remove(userId: string, dotId: string): Promise<void> {
            await own(userId, dotId)
            await store.remove(dotId)
        },

        /** Copies a message of the conversation; ids only grow. */
        say: store.say,

        /**
         * The dot's own direction for a project. It never takes the place of the person's words;
         * returns whether it was kept.
         */
        async proposeDirection(dotId: string, projectId: string, text: string): Promise<boolean> {
            const projects = await openProjects(await requireDot(dotId))
            const statement = cleanStatement(text, dotDirectionMaxLength)
            if (!projects.has(projectId) || statement === 'statement' || statement === 'credential')
                return false
            return store.change(dotId, async () => {
                const current = (await store.directions(dotId)).find(
                    item => item.projectId === projectId
                )
                if (current !== undefined && current.author !== 'dot') return false
                await store.writeDirection(dotId, {
                    projectId,
                    statement,
                    author: 'dot',
                    messageId: null,
                    quote: null,
                    updatedAt: now(),
                })
                return true
            })
        },
        /** The direction as the person writes it; null takes it away. */
        async setDirection(
            userId: string,
            dotId: string,
            projectId: string,
            text: string | null
        ): Promise<void> {
            await own(userId, dotId)
            await checkProjects(userId, [projectId])
            if (text === null) {
                await store.removeDirection(dotId, projectId)
                return
            }
            const statement = cleanStatement(text, dotDirectionMaxLength)
            if (statement === 'statement' || statement === 'credential')
                throw new DotError('dot_invalid', 'Write a direction of 1 to 500 characters.')
            await store.writeDirection(dotId, {
                projectId,
                statement,
                author: 'person',
                messageId: null,
                quote: null,
                updatedAt: now(),
            })
        },
        async directions(userId: string, dotId: string): Promise<readonly DotDirectionRecord[]> {
            await own(userId, dotId)
            return store.directions(dotId)
        },

        /** Keeps a decision of the person the server saw: a card, a permission. */
        async record(dotId: string, event: DotServerEvent): Promise<void> {
            const projects = await openProjects(await requireDot(dotId))
            if (event.projectId !== null && !projects.has(event.projectId)) return
            await store.change(dotId, async () => {
                if (!learns(await requireDot(dotId))) return
                await insertEvent(dotId, {
                    id: event.id,
                    projectId: event.projectId,
                    subject: event.subject,
                    // A yes, or a draft taken back, is news for a while; a no and a permission keep guiding the dot.
                    ...(event.type === 'card_accepted' || event.type === 'draft_taken_back'
                        ? { kind: 'result' as const, expiresAt: event.at + resultLifetime }
                        : { kind: 'decision' as const }),
                    statement: statementOfEvent(event),
                    at: event.at,
                })
            })
        },

        /**
         * What the model reads before a turn. `stable` never changes between two turns, `known`
         * changes with the memory only, `recalled` belongs to this turn.
         */
        async context(
            dotId: string,
            input: {
                /** What the turn is about: the message just written, or what woke the dot. */
                readonly subject: string
                /** One project, for a turn about it alone. */
                readonly projectId?: string
                /** The oldest message the model still sees in the conversation. */
                readonly visibleFrom?: number
            }
        ): Promise<DotContext> {
            const dot = await requireDot(dotId)
            await prune(dot.userId)
            const all = await openProjects(dot)
            await readEvents(dot, all)
            const projects =
                input.projectId === undefined
                    ? all
                    : new Map([...all].filter(([id]) => id === input.projectId))
            const visible = (item: { readonly projectId: string | null }) =>
                item.projectId === null || projects.has(item.projectId)
            const every = await store.entries(dotId)
            const entries = every.filter(visible)
            const directions = (await store.directions(dotId)).filter(visible)
            const at = now()
            const timeZone = await zone(all)
            const others: { name: string; purpose: string | null }[] = []
            for (const other of await store.list(dot.userId)) {
                if (other.id === dotId) continue
                // What a bot takes care of is told only to those who share a project with it.
                const shares = [...(await openProjects(other)).keys()].some(id => projects.has(id))
                others.push({ name: other.name, purpose: shares ? other.purpose : null })
            }
            // Said only when they name it: a bot knows nothing of what else its person does.
            const theirs = dot.allProjects ? all : await openProjects({ ...dot, allProjects: true })
            const elsewhere = [...theirs]
                .filter(([id, name]) => !all.has(id) && containsTerm(input.subject, name))
                .map(([, name]) => name)
            return renderDotContext({
                dot,
                elsewhere,
                person: (await store.personName(dot.userId)) ?? 'the person',
                projects,
                directions,
                live: entries.filter(entry => isLive(entry, at)),
                others,
                timeZone,
                find: shown =>
                    recall(store, {
                        dotId,
                        subject: input.subject,
                        now: at,
                        timeZone,
                        entries: entries.filter(entry => !shown.has(entry.id)),
                        visibleFrom: input.visibleFrom ?? Number.MAX_SAFE_INTEGER,
                        // A message that taught something about another project stays out.
                        hides: message =>
                            !visible(message) ||
                            every.some(entry => entry.messageId === message.id && !visible(entry)),
                    }),
            })
        },

        /**
         * The private words a public text holds, whatever their accents, case or spacing. Every
         * project counts, and so do facts that ended or were set aside: that makes nothing public.
         */
        async privateLeaks(dotId: string, text: string): Promise<readonly PrivateLeak[]> {
            return (await store.entries(dotId))
                .filter(
                    entry =>
                        entry.closedAs === null ||
                        ['expired', 'over', 'dropped'].includes(entry.closedAs)
                )
                .flatMap(entry =>
                    entry.privateTerms
                        .filter(term => containsTerm(text, term))
                        .map(term => ({ entryId: entry.id, term }))
                )
        },

        /** What is true now in the projects it may open. */
        async live(dotId: string): Promise<readonly DotEntryRecord[]> {
            const open = await openProjects(await requireDot(dotId))
            return (await store.liveEntries(dotId)).filter(
                entry =>
                    isLive(entry, now()) && (entry.projectId === null || open.has(entry.projectId))
            )
        },
        /** Everything the dot remembers, closed entries included, with where each comes from. */
        async entries(userId: string, dotId: string): Promise<DotEntryView[]> {
            const dot = await own(userId, dotId)
            await prune(userId)
            return view(dot, await store.entries(dotId))
        },

        /** The person's own wording takes the place of an entry. */
        async correct(
            userId: string,
            dotId: string,
            entryId: string,
            value: {
                readonly statement: string
                readonly private?: boolean
                readonly privateTerms?: readonly string[]
                readonly expiresAt?: number | null
            }
        ): Promise<DotEntryView> {
            const dot = await own(userId, dotId)
            const statement = cleanStatement(value.statement, dotStatementMaxLength)
            if (statement === 'statement' || statement === 'credential')
                throw new DotError(
                    'dot_invalid',
                    'Write a fact of 1 to 300 characters, without a password or key.'
                )
            const id = await store.change(dotId, async () => {
                const old = await store.entry(dotId, entryId)
                if (old === null || old.closedAt !== null)
                    throw new DotError('dot_missing', 'This fact changed or is no longer kept.')
                const isPrivate = value.private ?? old.private
                const entry: DotEntryRecord = {
                    ...blank(dotId),
                    projectId: old.projectId,
                    kind: old.kind,
                    statement,
                    private: isPrivate,
                    privateTerms: isPrivate
                        ? [...new Set((value.privateTerms ?? old.privateTerms).map(plain))]
                              .filter(term => term !== '')
                              .slice(0, privateTermsMax)
                        : [],
                    since: now(),
                    expiresAt: value.expiresAt === undefined ? old.expiresAt : value.expiresAt,
                    source: 'person',
                }
                await store.insertEntry(entry)
                await store.closeEntry(dotId, old.id, 'corrected', now(), entry.id)
                await store.memoryChanged(dotId, now())
                return entry.id
            })
            return (await view(dot, [(await store.entry(dotId, id))!]))[0]!
        },

        /**
         * Erases an entry for good, with everything it took the place of and the messages that
         * hold it, so nothing brings it back. The conversation itself belongs to the person.
         */
        async forget(
            userId: string,
            dotId: string,
            entryId: string
        ): Promise<{ readonly forgotten: number; readonly messages: readonly number[] }> {
            await own(userId, dotId)
            return store.change(dotId, async () => {
                const every = await store.entries(dotId)
                const gone = new Map<string, DotEntryRecord>()
                const follow = (id: string) => {
                    const entry = every.find(item => item.id === id)
                    if (entry === undefined || gone.has(id)) return
                    gone.set(id, entry)
                    for (const old of every) if (old.replacedBy === id) follow(old.id)
                }
                follow(entryId)
                const messages = new Set<number>()
                for (const entry of gone.values()) {
                    if (entry.messageId !== null) messages.add(entry.messageId)
                    if (entry.askedMessageId !== null) messages.add(entry.askedMessageId)
                }
                // A "no" is in many messages that say nothing of this fact.
                const words = [...gone.values()].flatMap(entry => [
                    ...[entry.quote, entry.askedQuote].filter(
                        quote => quote !== null && tellsApart(quote)
                    ),
                    ...entry.privateTerms,
                ]) as string[]
                for (const message of gone.size === 0 ? [] : await store.messages(dotId))
                    if (words.some(item => containsTerm(message.text, item)))
                        messages.add(message.id)
                for (const id of messages) await store.removeMessage(dotId, id)
                for (const entry of gone.values()) await store.removeEntry(dotId, entry.id)
                if (gone.size > 0) {
                    await store.memoryChanged(dotId, now())
                    await store.staleConversation(dotId)
                }
                return { forgotten: gone.size, messages: [...messages] }
            })
        },
        /** Erases all the dot remembers. The dot stays and starts again from nothing. */
        async forgetEverything(userId: string, dotId: string): Promise<void> {
            await own(userId, dotId)
            await store.change(dotId, () => store.removeMemory(dotId))
        },
        /**
         * An administrator erases what the dots of one person remember, or everybody's (ADR-106).
         * The dots, their conversation and their permissions stay.
         */
        async eraseFor(userId: string | null): Promise<void> {
            for (const dotId of await store.ids(userId))
                await store.change(dotId, () => store.removeMemory(dotId))
        },
        async export(userId: string, dotId: string) {
            const dot = await own(userId, dotId)
            const { id, name, face, state, createdAt } = dot
            return {
                dot: { id, name, face, state, createdAt },
                directions: await store.directions(dotId),
                entries: await view(dot, await store.entries(dotId)),
            }
        },
    }
}

export type DotMemory = ReturnType<typeof createDotMemory>
