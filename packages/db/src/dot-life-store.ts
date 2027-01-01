import type { PermissionFamily } from '@postdot/core/assistant-permissions'

import type { DatabaseHandle } from './client'
import { parseSourceContent } from './manual-store/content-codec'
import { summarizeSourceExcerpt } from './manual-store/mappers'

/**
 * The life of the dots (ADR-118): the conversation, the turns, what wakes them, the cards that wait
 * and what left for the person's channels. This store reads and writes rows; when a dot works and
 * what it may do is decided by the dots module of the API.
 */

export type DotLineKind = 'said' | 'card' | 'did' | 'notice'

export interface DotLineRecord {
    readonly dotId: string
    readonly id: number
    readonly kind: DotLineKind
    readonly author: 'person' | 'dot' | 'postdot'
    readonly text: string
    /** What woke the dot, in a few words, when the person did not write first. */
    readonly cause: string | null
    readonly projectId: string | null
    readonly turnId: string | null
    readonly cardId: string | null
    /** The tool call that wrote it: a turn that resumes never writes it twice. */
    readonly callId: string | null
    readonly saidAt: number
    /** Something drawn in the conversation, as JSON (`AssistantBlock`). */
    readonly block: string | null
}

export type DotTurnKind = 'first' | 'person' | 'wake' | 'event'
export type DotTurnState = 'running' | 'done' | 'stopped' | 'failed'

export interface DotTurnRecord {
    readonly id: string
    readonly dotId: string
    readonly kind: DotTurnKind
    readonly state: DotTurnState
    /** The last line it took in. */
    readonly heardLineId: number
    readonly conversationId: string | null
    /** Whether it holds words from outside. */
    readonly outside: boolean
    /** What it read outside with its tools, as JSON; null when nothing was. */
    readonly reads: string | null
    readonly attempts: number
    readonly tokens: number
    readonly startedAt: number
    readonly endedAt: number | null
}

export type DotHappeningKind =
    | 'first'
    | 'wake'
    | 'comment'
    | 'published'
    | 'failed'
    | 'results'
    | 'article'
    | 'card'
    | 'card_failed'
    | 'source'

export interface DotHappeningRecord {
    /** Names the happening: the same one is kept once. */
    readonly id: string
    readonly kind: DotHappeningKind
    readonly projectId: string | null
    /** What it is about, to tell whether it was dealt with meanwhile. */
    readonly subject: string
    /** What the server says of it. */
    readonly body: string
    /** Words written by somebody outside, kept apart: information, never an order. */
    readonly outside: string | null
    readonly happenedAt: number
}

export type DotRhythm = 'once' | 'daily' | 'weekly'

export interface DotWakeupRecord {
    readonly id: string
    readonly rhythm: DotRhythm
    /** Minutes since midnight, in the time zone of the dot. */
    readonly minute: number
    /** 0 is Sunday. */
    readonly weekday: number | null
    readonly why: string
    readonly nextAt: number
    readonly createdAt: number
    /** The person asked for it: a reminder, which Postdot delivers itself in the words of `why`. */
    readonly asked: boolean
    /** They named the hour: it rings during the quiet hours too. */
    readonly exact: boolean
}

export type DotWatchKind = 'comment' | 'published' | 'failed' | 'results' | 'article'

export interface DotWatchRecord {
    readonly id: string
    readonly kind: DotWatchKind
    readonly projectId: string | null
    readonly feedId: string | null
    readonly afterHours: number | null
    readonly why: string
    readonly seenFrom: number
    readonly createdAt: number
}

export type DotCardState = 'waiting' | 'running' | 'done' | 'failed' | 'refused' | 'withdrawn'

export interface DotCardRecord {
    readonly id: string
    readonly dotId: string
    readonly projectId: string
    readonly turnId: string | null
    readonly tool: string
    readonly arguments: Readonly<Record<string, unknown>>
    readonly snapshot: Readonly<Record<string, unknown>>
    readonly remember: PermissionFamily | null
    readonly state: DotCardState
    /** What came of it, or the reason of a refusal. */
    readonly answer: string | null
    readonly createdAt: number
    readonly decidedAt: number | null
    /** What it showed when it was made; null for what has no text of its own. */
    readonly seen: string | null
    /** The draft that left with the refusal, as JSON; null when none did, or once it was taken back. */
    readonly kept: string | null
    /** The sources that made it ask, as JSON; null when they are not the reason. */
    readonly because: string | null
}

export interface DotDeliveryRecord {
    readonly dotId: string
    readonly lineId: number
    readonly channel: string
    readonly attempts: number
}

/** A post as the public reads it, or will. */
export interface DotPublicPost {
    readonly publicationId: string
    readonly projectId: string
    readonly channelName: string
    readonly state: string
    readonly text: string
    readonly at: number
}

const lineColumns = `dot_id as "dotId", id, kind, author, body as text, cause,
    project_id as "projectId", turn_id as "turnId", card_id as "cardId", call_id as "callId",
    said_at as "saidAt", block`
const turnColumns = `id, dot_id as "dotId", kind, state, heard_line_id as "heardLineId",
    conversation_id as "conversationId", outside, attempts, tokens, started_at as "startedAt",
    ended_at as "endedAt", reads`
const happeningColumns = `id, kind, project_id as "projectId", subject, body, outside,
    happened_at as "happenedAt"`
const wakeupColumns = `id, rhythm, minute, weekday, why, next_at as "nextAt",
    created_at as "createdAt", asked, exact`
const watchColumns = `id, kind, project_id as "projectId", feed_id as "feedId",
    after_hours as "afterHours", why, seen_from as "seenFrom", created_at as "createdAt"`
const cardColumns = `id, dot_id as "dotId", project_id as "projectId", turn_id as "turnId", tool,
    arguments, snapshot, remember, state, answer, created_at as "createdAt",
    decided_at as "decidedAt", seen, kept, because`

type TurnRow = Omit<DotTurnRecord, 'outside'> & { readonly outside: number }
type CardRow = Omit<DotCardRecord, 'arguments' | 'snapshot'> & {
    readonly arguments: string
    readonly snapshot: string
}
type WakeupRow = Omit<DotWakeupRecord, 'asked' | 'exact'> & {
    readonly asked: number
    readonly exact: number
}
const decodeWakeup = <Row extends WakeupRow>(
    row: Row
): Omit<Row, 'asked' | 'exact'> & Pick<DotWakeupRecord, 'asked' | 'exact'> => ({
    ...row,
    asked: Number(row.asked) === 1,
    exact: Number(row.exact) === 1,
})
const decodeTurn = (row: TurnRow): DotTurnRecord => ({
    ...row,
    outside: Number(row.outside) === 1,
    tokens: Number(row.tokens),
})
const decodeCard = (row: CardRow): DotCardRecord => ({
    ...row,
    arguments: JSON.parse(row.arguments) as Record<string, unknown>,
    snapshot: JSON.parse(row.snapshot) as Record<string, unknown>,
})

const failures = ['publication.failed', 'publication.execution.failed', 'publication.late']
const successes = ['publication.published', 'publication.execution.succeeded']

export function createDotLifeStore({ sql }: DatabaseHandle) {
    type Value = string | number | null
    const all = <Row>(query: string, ...values: Value[]) =>
        sql.statement<Row, Value[]>(query).all(...values)
    const one = <Row>(query: string, ...values: Value[]) =>
        sql.statement<Row, Value[]>(query).get(...values)
    const run = async (query: string, ...values: Value[]) =>
        Number((await sql.statement<never, Value[]>(query).run(...values)).changes)
    const change = <T>(operation: () => Promise<T>) => sql.transaction(operation, 'immediate')

    /** Not known to the dot yet: what a watch brings, it brings once. */
    const unknown = (id: string, dot: number) =>
        `not exists (select 1 from dot_happenings known where known.dot_id = ?${dot} and known.id = ${id})`

    async function addLine(
        line: Omit<DotLineRecord, 'id' | 'block'> & {
            readonly made?: readonly string[]
            readonly block?: string | null
        }
    ): Promise<number | null> {
        return change(async () => {
            const row = await one<{ id: number }>(
                `update dots set last_line_id = last_line_id + 1${
                    line.author === 'person' ? ', answered_at = ?2' : ''
                } where id = ?1 returning last_line_id as id`,
                line.dotId,
                ...(line.author === 'person' ? [line.saidAt] : [])
            )
            if (row === null) return null
            const id = Number(row.id)
            const added = await run(
                `insert into dot_lines (dot_id, id, kind, author, body, cause, project_id, turn_id,
                    card_id, call_id, said_at, made, block)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
                 on conflict do nothing`,
                line.dotId,
                id,
                line.kind,
                line.author,
                line.text,
                line.cause,
                line.projectId,
                line.turnId,
                line.cardId,
                line.callId,
                line.saidAt,
                line.made === undefined || line.made.length === 0 ? null : line.made.join(' '),
                line.block ?? null
            )
            return added === 0 ? null : id
        })
    }

    return {
        /** Adds a line and returns its number; null when this call of this turn already wrote it. */
        addLine,
        line: (dotId: string, id: number) =>
            one<DotLineRecord>(
                `select ${lineColumns} from dot_lines where dot_id = ?1 and id = ?2`,
                dotId,
                id
            ),
        /** The lines before one of them, or the newest, oldest first. */
        async linesBefore(dotId: string, before: number, limit: number): Promise<DotLineRecord[]> {
            return (
                await all<DotLineRecord>(
                    `select ${lineColumns} from dot_lines where dot_id = ?1 and id < ?2
                     order by id desc limit ?3`,
                    dotId,
                    before,
                    limit
                )
            ).reverse()
        },
        linesAfter: (dotId: string, after: number, limit?: number) =>
            limit === undefined
                ? all<DotLineRecord>(
                      `select ${lineColumns} from dot_lines where dot_id = ?1 and id > ?2 order by id`,
                      dotId,
                      after
                  )
                : all<DotLineRecord>(
                      `select ${lineColumns} from dot_lines where dot_id = ?1 and id > ?2 order by id limit ?3`,
                      dotId,
                      after,
                      limit
                  ),
        /** The first line said from a moment on; null when nothing was. */
        async lineFrom(dotId: string, at: number): Promise<number | null> {
            const found = await one<{ id: number }>(
                `select id from dot_lines where dot_id = ?1 and said_at >= ?2 order by id limit 1`,
                dotId,
                at
            )
            return found === null ? null : Number(found.id)
        },
        /** What waits for the person: the first line they did not read, how many, and the cards. */
        async waitingForThem(dotId: string) {
            const unread = await all<DotLineRecord>(
                `select ${lineColumns} from dot_lines where dot_id = ?1 and author <> 'person'
                    and kind <> 'did' and id > (select read_line_id from dots where id = ?1)
                 order by id limit 100`,
                dotId
            )
            return {
                unread: unread.length,
                first: unread[0] ?? null,
                last: unread.at(-1) ?? null,
                cards: Number(
                    (
                        await one<{ count: number }>(
                            `select count(*) as count from dot_cards
                             where dot_id = ?1 and state = 'waiting'`,
                            dotId
                        )
                    )?.count ?? 0
                ),
            }
        },
        /** Marks everything up to a line as seen by the person; false when it already was. */
        markRead: async (dotId: string, lineId: number): Promise<boolean> =>
            (await run(
                `update dots set read_line_id = case when ?2 < last_line_id then ?2 else last_line_id end
                 where id = ?1 and read_line_id < ?2 and read_line_id < last_line_id`,
                dotId,
                lineId
            )) > 0,
        /**
         * Takes back a turn that ended without an answer: what the person wrote waits again. False
         * when something else was said since.
         */
        reopen: (dotId: string, notice: DotLineRecord): Promise<boolean> =>
            change(async () => {
                const last = await one<{ id: number | null }>(
                    'select max(id) as id from dot_lines where dot_id = ?1',
                    dotId
                )
                if (Number(last?.id) !== notice.id) return false
                await run('delete from dot_lines where dot_id = ?1 and id = ?2', dotId, notice.id)
                const heard = await one<{ id: number | null }>(
                    `select max(id) as id from dot_lines where dot_id = ?1 and author <> 'person'
                        and kind in ('said', 'notice')`,
                    dotId
                )
                await run(
                    'update dots set heard_line_id = ?2 where id = ?1 and turn_id is null',
                    dotId,
                    Number(heard?.id ?? 0)
                )
                return true
            }),
        /** The picture of a dot, a small WebP in base64. */
        picture: async (dotId: string): Promise<string | null> =>
            (await one<{ picture: string | null }>('select picture from dots where id = ?1', dotId))
                ?.picture ?? null,
        writePicture: (dotId: string, picture: string, face: string) =>
            run('update dots set picture = ?2, face = ?3 where id = ?1', dotId, picture, face),
        /** What the person wrote and no turn took in yet. */
        unheard: (dotId: string) =>
            all<DotLineRecord>(
                `select ${lineColumns} from dot_lines where dot_id = ?1 and author = 'person'
                    and id > (select heard_line_id from dots where id = ?1) order by id`,
                dotId
            ),
        /** What the dot said by itself since the person last gave a sign, newest first. */
        unanswered: (dotId: string) =>
            all<DotLineRecord>(
                `select ${lineColumns} from dot_lines where dot_id = ?1 and author = 'dot'
                    and kind = 'said' and cause is not null
                    and cause not like '{"kind":"reminder"%'
                    and said_at > (select answered_at from dots where id = ?1)
                 order by id desc limit 20`,
                dotId
            ),
        /** The publications it made in this conversation. */
        made: async (dotId: string): Promise<string> =>
            (
                await all<{ made: string }>(
                    `select made from dot_lines
                     where dot_id = ?1 and made is not null
                        and body not in ('add_source', 'ask_connection')`,
                    dotId
                )
            )
                .map(row => row.made)
                .join(' '),
        disconnectedServices: () =>
            all<{
                dotId: string
                projectId: string
                connectionId: string
                service: string
            }>(`select c.service,dots.id as "dotId", c.project_id as "projectId", c.id || ':' || c.generation as "connectionId"
        from project_services c join dots on dots.all_projects=1 or exists(select 1 from dot_projects dp where dp.project_id=c.project_id and dp.dot_id=dots.id)
        where c.state='reconnect'  and not exists(select 1 from dot_happenings h where h.dot_id=dots.id and h.id='reconnect:' || c.id || ':' || c.generation || ':' || dots.id)`),
        /**
         * Sources whose first reading ended and has not been reported yet: added by a dot, or by
         * the person through a connection it asked for.
         */
        addedSourcesFinished: (since: number) =>
            all<{
                readonly dotId: string
                readonly projectId: string
                readonly sourceId: string
            }>(
                `select distinct added.dot_id as "dotId", added.project_id as "projectId",
                    added.source_id as "sourceId", sources.updated_at as "endedAt"
                 from (
                     select dot_id, project_id, made as source_id
                     from dot_lines
                     where kind = 'did' and body = 'add_source' and made is not null
                        and project_id is not null
                     union all
                     select dot_id, project_id, answer as source_id
                     from dot_cards
                     where tool = 'add_source' and state = 'done' and answer is not null
                     union all
                     select asked.dot_id, asked.project_id, given.id as source_id
                     from dot_lines asked
                     join project_services service
                         on service.project_id = asked.project_id
                         and service.service = asked.made
                     join project_sources given
                         on given.project_id = asked.project_id
                         and given.credential_id = service.id
                         and given.created_at >= asked.said_at
                     where asked.kind = 'did' and asked.body = 'ask_connection'
                 ) added
                 join dots on dots.id = added.dot_id
                 join project_sources sources
                     on sources.id = added.source_id
                     and sources.project_id = added.project_id
                     and sources.removed_at is null
                     and sources.kind <> 'note'
                     and sources.state <> 'reading'
                 left join dot_happenings told
                     on told.dot_id = added.dot_id
                     and told.id = 'source-read:' || added.source_id
                 where told.id is null and sources.updated_at >= ?1
                 order by sources.updated_at
                 limit 50`,
                since
            ),
        /** Accounts the person connected on a card a bot showed. */
        accountsConnected: (since: number) =>
            all<{
                readonly dotId: string
                readonly projectId: string
                readonly connectionId: string
                readonly channelId: string
                readonly channelName: string
                readonly providerId: string
                readonly projectName: string
            }>(
                `select distinct asked.dot_id as "dotId",
                    asked.project_id as "projectId",
                    given.id as "connectionId",
                    channels.id as "channelId",
                    channels.name as "channelName",
                    asked.made as "providerId",
                    projects.name as "projectName",
                    given.created_at as "connectedAt"
                 from dot_lines asked
                 join dots on dots.id = asked.dot_id
                 join projects on projects.id = asked.project_id
                 join project_publisher_contexts publishers
                     on publishers.project_id = asked.project_id
                 join project_publisher_connection_contexts given
                     on given.project_id = asked.project_id
                     and given.publisher_id = publishers.id
                     and given.created_at >= asked.said_at
                 join project_publisher_credential_contexts credentials
                     on credentials.project_id = asked.project_id
                     and credentials.id = given.credential_id
                     and credentials.provider_id = asked.made
                     and credentials.state = 'active'
                 join project_channel_contexts channels
                     on channels.project_id = asked.project_id
                     and channels.id = publishers.channel_id
                 left join dot_happenings told
                     on told.dot_id = asked.dot_id
                     and told.id = 'channel-connected:' || given.id
                 where asked.kind = 'did' and asked.body = 'ask_connection'
                    and given.created_at >= ?1 and told.id is null
                 order by given.created_at
                 limit 50`,
                since
            ),
        /** Whether this bot already created a manual channel (and explained it once). */
        hasExplainedManual: async (dotId: string): Promise<boolean> =>
            (await one(
                `select 1 as found from dot_lines
                 where dot_id = ?1 and kind = 'did' and body = 'create_channel' and made = 'manual'
                 limit 1`,
                dotId
            )) !== null,
        /** Where a comment is read on its network, or the post it is under; null when unknown. */
        async commentAddress(
            projectId: string,
            publicationId: string,
            commentId: string
        ): Promise<string | null> {
            const row = await one<{ comment: string | null; post: string | null }>(
                `select comments.external_url as comment, publications.external_url as post
                 from project_inbox_comments comments
                 join publications on publications.id = comments.publication_id
                 where comments.project_id = ?1 and comments.publication_id = ?2
                    and comments.comment_uri = ?3`,
                projectId,
                publicationId,
                commentId
            )
            // Some networks name a comment by its address.
            return (
                [row?.comment, commentId, row?.post].find(
                    url => url != null && /^https?:\/\//u.test(url) && url.length <= 2_048
                ) ?? null
            )
        },
        /** The lines that show a clip still being made. */
        clipsUnderWay: () =>
            all<DotLineRecord>(
                `select ${lineColumns} from dot_lines
                 where block like '{"kind":"media-generation-job"%' order by said_at limit 50`
            ),
        writeBlock: (dotId: string, id: number, block: string | null) =>
            run('update dot_lines set block = ?3 where dot_id = ?1 and id = ?2', dotId, id, block),
        removeLine: (dotId: string, id: number) =>
            run('delete from dot_lines where dot_id = ?1 and id = ?2', dotId, id),
        answered: (dotId: string, at: number) =>
            run('update dots set answered_at = ?2 where id = ?1 and answered_at < ?2', dotId, at),

        /** Keeps something that happened, once. */
        happened: async (dotId: string, value: DotHappeningRecord): Promise<boolean> =>
            (await run(
                `insert into dot_happenings (dot_id, id, kind, project_id, subject, body, outside,
                    happened_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) on conflict do nothing`,
                dotId,
                value.id,
                value.kind,
                value.projectId,
                value.subject,
                value.body,
                value.outside,
                value.happenedAt
            )) > 0,
        waitingHappenings: (dotId: string) =>
            all<DotHappeningRecord>(
                `select ${happeningColumns} from dot_happenings
                 where dot_id = ?1 and turn_id is null order by happened_at, id limit 30`,
                dotId
            ),
        turnHappenings: (dotId: string, turnId: string) =>
            all<DotHappeningRecord>(
                `select ${happeningColumns} from dot_happenings
                 where dot_id = ?1 and turn_id = ?2 order by happened_at, id`,
                dotId,
                turnId
            ),
        /** Forgets what waits: a pause does not leave a pile behind it. */
        dropHappenings: (dotId: string) =>
            run('delete from dot_happenings where dot_id = ?1 and turn_id is null', dotId),

        /** Dots with something to work on, and no turn under way. */
        waitingDots: async (now: number): Promise<string[]> =>
            (
                await all<{ id: string }>(
                    `select id from dots where turn_until <= ?1 and turn_id is null and (
                        exists (select 1 from dot_lines where dot_id = dots.id and author = 'person'
                            and dot_lines.id > dots.heard_line_id)
                        or (state = 'active' and exists (select 1 from dot_happenings
                            where dot_id = dots.id and turn_id is null)))
                     order by answered_at desc, id limit 50`,
                    now
                )
            ).map(row => row.id),
        /** Turns a server left behind: nobody holds them any more. */
        abandonedTurns: async (now: number): Promise<DotTurnRecord[]> =>
            (
                await all<TurnRow>(
                    `select ${turnColumns} from dot_turns where state = 'running' and exists (
                        select 1 from dots where dots.turn_id = dot_turns.id and turn_until <= ?1)
                     order by started_at limit 50`,
                    now
                )
            ).map(decodeTurn),
        async turn(id: string): Promise<DotTurnRecord | null> {
            const row = await one<TurnRow>(`select ${turnColumns} from dot_turns where id = ?1`, id)
            return row === null ? null : decodeTurn(row)
        },
        /**
         * Starts a turn on what waits, unless one is under way. Everything it takes in is marked in
         * the same commit, so a restart finds the turn with what it was about.
         */
        startTurn: (
            turn: Pick<
                DotTurnRecord,
                'id' | 'dotId' | 'kind' | 'heardLineId' | 'outside' | 'reads' | 'startedAt'
            > & { readonly happeningIds: readonly string[]; readonly until: number }
        ): Promise<boolean> =>
            change(async () => {
                const taken = await run(
                    `update dots set turn_id = ?2, turn_until = ?3
                     where id = ?1 and turn_id is null and turn_until <= ?4`,
                    turn.dotId,
                    turn.id,
                    turn.until,
                    turn.startedAt
                )
                if (taken === 0) return false
                await run(
                    `insert into dot_turns (id, dot_id, kind, heard_line_id, outside, reads,
                        started_at, attempts) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)`,
                    turn.id,
                    turn.dotId,
                    turn.kind,
                    turn.heardLineId,
                    Number(turn.outside),
                    turn.reads,
                    turn.startedAt
                )
                for (const id of turn.happeningIds)
                    await run(
                        'update dot_happenings set turn_id = ?3 where dot_id = ?1 and id = ?2',
                        turn.dotId,
                        id,
                        turn.id
                    )
                return true
            }),
        /** Takes over a turn whose server stopped. */
        takeTurn: (dotId: string, turnId: string, now: number, until: number): Promise<boolean> =>
            change(async () => {
                const taken = await run(
                    `update dots set turn_until = ?4
                     where id = ?1 and turn_id = ?2 and turn_until <= ?3`,
                    dotId,
                    turnId,
                    now,
                    until
                )
                if (taken > 0)
                    await run('update dot_turns set attempts = attempts + 1 where id = ?1', turnId)
                return taken > 0
            }),
        holdTurn: async (dotId: string, turnId: string, until: number): Promise<boolean> =>
            (await run(
                'update dots set turn_until = ?3 where id = ?1 and turn_id = ?2',
                dotId,
                turnId,
                until
            )) > 0,
        turnConversation: (turnId: string, conversationId: string) =>
            run('update dot_turns set conversation_id = ?2 where id = ?1', turnId, conversationId),
        /** Ends a turn. One that did not start gives back what it took. */
        endTurn: (
            turn: Pick<DotTurnRecord, 'id' | 'dotId' | 'heardLineId'>,
            state: DotTurnState,
            tokens: number,
            now: number,
            giveBack = false
        ): Promise<void> =>
            change(async () => {
                await run(
                    `update dots set turn_id = null, turn_until = 0${
                        giveBack
                            ? ''
                            : ', heard_line_id = case when heard_line_id < ?3 then ?3 else heard_line_id end'
                    } where id = ?1 and turn_id = ?2`,
                    turn.dotId,
                    turn.id,
                    ...(giveBack ? [] : [turn.heardLineId])
                )
                if (giveBack) {
                    await run(
                        'update dot_happenings set turn_id = null where dot_id = ?1 and turn_id = ?2',
                        turn.dotId,
                        turn.id
                    )
                    await run('delete from dot_turns where id = ?1', turn.id)
                    return
                }
                await run(
                    'update dot_turns set state = ?2, tokens = ?3, ended_at = ?4 where id = ?1',
                    turn.id,
                    state,
                    tokens,
                    now
                )
            }),
        /**
         * Ends a turn that failed, keeping its row and its cost, and gives its happenings back
         * to the queue: lines stay unheard, so the next turn takes everything again.
         */
        giveBackTurn: (dotId: string, turnId: string, tokens: number, now: number): Promise<void> =>
            change(async () => {
                await run(
                    'update dots set turn_id = null, turn_until = 0 where id = ?1 and turn_id = ?2',
                    dotId,
                    turnId
                )
                await run(
                    'update dot_happenings set turn_id = null where dot_id = ?1 and turn_id = ?2',
                    dotId,
                    turnId
                )
                await run(
                    "update dot_turns set state = 'failed', tokens = ?2, ended_at = ?3 where id = ?1",
                    turnId,
                    tokens,
                    now
                )
            }),
        /** The turns it had by itself since a moment, what they used, and when the last one ended. */
        async ownTurns(dotId: string, since: number) {
            const row = await one<{ count: number; tokens: number; last: number | null }>(
                `select count(*) as count, coalesce(sum(tokens), 0) as tokens,
                    max(coalesce(ended_at, started_at)) as last
                 from dot_turns where dot_id = ?1 and kind in ('wake', 'event') and started_at >= ?2`,
                dotId,
                since
            )
            return {
                count: Number(row?.count ?? 0),
                tokens: Number(row?.tokens ?? 0),
                last: row?.last == null ? null : Number(row.last),
            }
        },
        /** Starts a new transcript for the model. Returns the one it takes the place of. */
        renewConversation: (dotId: string, id: string | null, from: number) =>
            change(async () => {
                const before =
                    (
                        await one<{ id: string | null }>(
                            'select conversation_id as id from dots where id = ?1',
                            dotId
                        )
                    )?.id ?? null
                await run(
                    `update dots set conversation_id = ?2, conversation_from = ?3, conversation_stale = 0
                     where id = ?1`,
                    dotId,
                    id,
                    from
                )
                return before
            }),
        /** The dot a transcript belongs to. */
        ofConversation: async (userId: string, conversationId: string): Promise<string | null> =>
            (
                await one<{ id: string }>(
                    'select id from dots where conversation_id = ?2 and user_id = ?1',
                    userId,
                    conversationId
                )
            )?.id ?? null,
        /** Every transcript a dot holds. */
        conversations: async (): Promise<ReadonlySet<string>> =>
            new Set(
                (
                    await all<{ id: string }>(
                        'select conversation_id as id from dots where conversation_id is not null'
                    )
                ).map(row => row.id)
            ),
        /** Transcripts with something that was erased since, while no turn needs them. */
        staleConversations: () =>
            all<{ id: string; userId: string; conversationId: string; lastLineId: number }>(
                `select id, user_id as "userId", conversation_id as "conversationId",
                    last_line_id as "lastLineId"
                 from dots where conversation_stale = 1 and conversation_id is not null
                    and turn_id is null limit 50`
            ),
        /** What the turns whose lines are after this one had from outside. */
        outsideSince: async (
            dotId: string,
            lineId: number
        ): Promise<readonly Pick<DotTurnRecord, 'outside' | 'reads'>[]> =>
            (
                await all<{ outside: number; reads: string | null }>(
                    `select outside, reads from dot_turns where dot_id = ?1
                        and (outside = 1 or reads is not null)
                        and started_at >= coalesce((select min(started_at) from dot_turns told
                            where told.dot_id = ?1 and told.id in (select turn_id from dot_lines
                                where dot_id = ?1 and id > ?2 and turn_id is not null)),
                            (select min(said_at) from dot_lines where dot_id = ?1 and id > ?2), 0)`,
                    dotId,
                    lineId
                )
            ).map(row => ({ outside: Number(row.outside) === 1, reads: row.reads })),
        /** Adds to what a turn read outside. */
        addTurnReads: (turnId: string, add: (stored: string | null) => string): Promise<void> =>
            change(async () => {
                const row = await one<{ reads: string | null }>(
                    'select reads from dot_turns where id = ?1',
                    turnId
                )
                if (row === null) return
                const reads = add(row.reads)
                if (reads !== row.reads)
                    await run('update dot_turns set reads = ?2 where id = ?1', turnId, reads)
            }),
        /** What some turns read outside. */
        turnReads: async (ids: readonly string[]): Promise<ReadonlyMap<string, string>> =>
            ids.length === 0
                ? new Map()
                : new Map(
                      (
                          await all<{ id: string; reads: string }>(
                              `select id, reads from dot_turns where reads is not null and id in (${ids
                                  .map((_, index) => `?${index + 1}`)
                                  .join(', ')})`,
                              ...ids
                          )
                      ).map(row => [row.id, row.reads])
                  ),
        /** When the turn before this one started. */
        previousTurn: async (dotId: string, turnId: string): Promise<number> =>
            Number(
                (
                    await one<{ at: number | null }>(
                        'select max(started_at) as at from dot_turns where dot_id = ?1 and id <> ?2',
                        dotId,
                        turnId
                    )
                )?.at ?? 0
            ),
        dropOldHappenings: (before: number) =>
            run('delete from dot_happenings where happened_at < ?1', before),
        ceilingTold: (dotId: string, at: number) =>
            run('update dots set ceiling_told_at = ?2 where id = ?1', dotId, at),

        wakeups: async (dotId: string): Promise<DotWakeupRecord[]> =>
            (
                await all<WakeupRow>(
                    `select ${wakeupColumns} from dot_wakeups where dot_id = ?1 order by next_at, id`,
                    dotId
                )
            ).map(decodeWakeup),
        async saveWakeup(dotId: string, value: DotWakeupRecord): Promise<void> {
            await run(
                `insert into dot_wakeups (id, dot_id, rhythm, minute, weekday, why, next_at, created_at,
                    asked, exact) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 on conflict (id) do update set rhythm = excluded.rhythm, minute = excluded.minute,
                    weekday = excluded.weekday, why = excluded.why, next_at = excluded.next_at,
                    exact = excluded.exact`,
                value.id,
                dotId,
                value.rhythm,
                value.minute,
                value.weekday,
                value.why,
                value.nextAt,
                value.createdAt,
                Number(value.asked),
                Number(value.exact)
            )
        },
        /** What is due. A pause holds what the dot chose, never what the person asked for. */
        dueWakeups: async (now: number) =>
            (
                await all<WakeupRow & { readonly dotId: string }>(
                    `select ${wakeupColumns
                        .replace('id,', 'dot_wakeups.id,')
                        .replace('created_at as', 'dot_wakeups.created_at as')}, dot_id as "dotId"
                     from dot_wakeups join dots on dots.id = dot_wakeups.dot_id
                     where next_at <= ?1 and (dots.state = 'active' or asked = 1)
                     order by asked desc, next_at limit 100`,
                    now
                )
            ).map(decodeWakeup),
        /**
         * Repeating wake-ups whose next time is still ahead. The caller recomputes their next
         * time under the zone that applies now, so a zone changed by any path (the bot's own
         * setting, its project's, an import) moves them without anyone remembering to.
         */
        futureRepeatingWakeups: async (now: number) =>
            (
                await all<WakeupRow & { readonly dotId: string }>(
                    `select ${wakeupColumns
                        .replace('id,', 'dot_wakeups.id,')
                        .replace('created_at as', 'dot_wakeups.created_at as')}, dot_id as "dotId"
                     from dot_wakeups join dots on dots.id = dot_wakeups.dot_id
                     where rhythm <> 'once' and next_at > ?1
                     order by next_at limit 1000`,
                    now
                )
            ).map(decodeWakeup),
        /** Moves a wake-up to its next time, or ends it; false when another server just did. */
        passWakeup: async (id: string, due: number, next: number | null): Promise<boolean> =>
            (await (next === null
                ? run('delete from dot_wakeups where id = ?1 and next_at = ?2', id, due)
                : run(
                      'update dot_wakeups set next_at = ?3 where id = ?1 and next_at = ?2',
                      id,
                      due,
                      next
                  ))) > 0,
        watches: (dotId: string) =>
            all<DotWatchRecord>(
                `select ${watchColumns} from dot_watches where dot_id = ?1 order by created_at, id`,
                dotId
            ),
        async addWatch(dotId: string, value: DotWatchRecord): Promise<void> {
            await run(
                `insert into dot_watches (id, dot_id, kind, project_id, feed_id, after_hours, why,
                    seen_from, created_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
                value.id,
                dotId,
                value.kind,
                value.projectId,
                value.feedId,
                value.afterHours,
                value.why,
                value.seenFrom,
                value.createdAt
            )
        },
        /**
         * Keeps, among the watches it was born with, those that serve what it takes care of, and
         * puts back the ones that were missing.
         */
        bornWatching: (
            dotId: string,
            kinds: readonly { readonly kind: DotWatchKind; readonly id: string }[],
            now: number
        ): Promise<void> =>
            change(async () => {
                const held = await all<{ id: string; kind: DotWatchKind }>(
                    `select id, kind from dot_watches where dot_id = ?1 and why = ''`,
                    dotId
                )
                for (const item of held)
                    if (!kinds.some(({ kind }) => kind === item.kind))
                        await run('delete from dot_watches where id = ?1', item.id)
                for (const { kind, id } of kinds)
                    if (!held.some(item => item.kind === kind))
                        await run(
                            `insert into dot_watches (id, dot_id, kind, why, seen_from, created_at)
                             values (?1, ?2, ?3, '', ?4, ?4)`,
                            id,
                            dotId,
                            kind,
                            now
                        )
            }),
        /** After a pause, what happened meanwhile is not news. */
        watchFrom: (dotId: string, at: number) =>
            run('update dot_watches set seen_from = ?2 where dot_id = ?1', dotId, at),
        /** Takes away a wake-up or a watch. */
        removeWaking: async (dotId: string, id: string): Promise<boolean> =>
            (await run('delete from dot_wakeups where dot_id = ?1 and id = ?2', dotId, id)) +
                (await run('delete from dot_watches where dot_id = ?1 and id = ?2', dotId, id)) >
            0,
        /** Active dots that watch something. */
        watchingDots: async (): Promise<string[]> =>
            (
                await all<{ id: string }>(
                    `select id from dots where state = 'active'
                        and exists (select 1 from dot_watches where dot_id = dots.id) order by id`
                )
            ).map(row => row.id),

        async addCard(
            card: Omit<
                DotCardRecord,
                'state' | 'answer' | 'decidedAt' | 'seen' | 'kept' | 'because'
            > & { readonly because?: string | null; readonly completed?: boolean }
        ): Promise<void> {
            await run(
                `insert into dot_cards (id, dot_id, project_id, turn_id, tool, arguments, snapshot,
                    remember, created_at, because, state, decided_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 on conflict do nothing`,
                card.id,
                card.dotId,
                card.projectId,
                card.turnId,
                card.tool,
                JSON.stringify(card.arguments),
                JSON.stringify(card.snapshot),
                card.remember,
                card.createdAt,
                card.because ?? null,
                card.completed ? 'done' : 'waiting',
                card.completed ? card.createdAt : null
            )
        },
        async card(dotId: string, id: string): Promise<DotCardRecord | null> {
            const row = await one<CardRow>(
                `select ${cardColumns} from dot_cards where dot_id = ?1 and id = ?2`,
                dotId,
                id
            )
            return row === null ? null : decodeCard(row)
        },
        cards: async (dotId: string, ids: readonly string[]): Promise<DotCardRecord[]> =>
            ids.length === 0
                ? []
                : (
                      await all<CardRow>(
                          `select ${cardColumns} from dot_cards where dot_id = ?1 and id in (${ids
                              .map((_, index) => `?${index + 2}`)
                              .join(', ')})`,
                          dotId,
                          ...ids
                      )
                  ).map(decodeCard),
        waitingCards: async (dotId: string): Promise<DotCardRecord[]> =>
            (
                await all<CardRow>(
                    `select ${cardColumns} from dot_cards where dot_id = ?1 and state = 'waiting'
                     order by created_at, id`,
                    dotId
                )
            ).map(decodeCard),
        /** Those whose person likes them to bring ideas, while nothing keeps them busy. */
        eagerDots: async (): Promise<string[]> =>
            (
                await all<{ id: string }>(
                    `select id from dots where state = 'active' and initiative = 'lot'
                        and turn_id is null order by id`
                )
            ).map(row => row.id),
        dotsWithCards: async (): Promise<string[]> =>
            (
                await all<{ id: string }>(
                    `select distinct dot_id as id from dot_cards where state = 'waiting' order by id`
                )
            ).map(row => row.id),
        answeredCards: async (dotId: string, since: number): Promise<DotCardRecord[]> =>
            (
                await all<CardRow>(
                    `select ${cardColumns} from dot_cards where dot_id = ?1 and decided_at > ?2
                        and state in ('done', 'failed', 'refused') order by decided_at limit 20`,
                    dotId,
                    since
                )
            ).map(decodeCard),
        /** Answers a card once: false when it no longer waits. */
        decideCard: async (
            dotId: string,
            id: string,
            state: 'running' | 'refused' | 'withdrawn',
            answer: string | null,
            now: number
        ): Promise<boolean> =>
            (await run(
                `update dot_cards set state = ?3, answer = ?4, decided_at = ?5
                 where dot_id = ?1 and id = ?2 and state = 'waiting'`,
                dotId,
                id,
                state,
                answer,
                now
            )) > 0,
        /** What a card showed when it was made. */
        cardSeen: (id: string, seen: string) =>
            run('update dot_cards set seen = ?2 where id = ?1', id, seen),
        /** Keeps the draft that left with a refusal. */
        keepDraft: (id: string, kept: string) =>
            run('update dot_cards set kept = ?2 where id = ?1', id, kept),
        /** Gives a card back to the person: what they agreed to did not happen. */
        waitAgain: (id: string) =>
            run(
                `update dot_cards set state = 'waiting', decided_at = null
                 where id = ?1 and state = 'running'`,
                id
            ),
        settleCard: (id: string, state: 'done' | 'failed', answer: string) =>
            run(
                `update dot_cards set state = ?2, answer = ?3 where id = ?1 and state = 'running'`,
                id,
                state,
                answer
            ),
        /** Cards whose action was under way when a server stopped: nobody knows what came of it. */
        interruptedCards: async (before: number): Promise<DotCardRecord[]> =>
            (
                await all<CardRow>(
                    `select ${cardColumns} from dot_cards where state = 'running' and decided_at <= ?1`,
                    before
                )
            ).map(decodeCard),

        async deliver(
            dotId: string,
            lineId: number,
            channels: readonly string[],
            at: number
        ): Promise<void> {
            for (const channel of channels)
                await run(
                    `insert into dot_deliveries (dot_id, line_id, channel, next_at)
                     values (?1, ?2, ?3, ?4) on conflict do nothing`,
                    dotId,
                    lineId,
                    channel,
                    at
                )
        },
        dueDeliveries: (now: number) =>
            all<DotDeliveryRecord>(
                `select dot_id as "dotId", line_id as "lineId", channel, attempts
                 from dot_deliveries where state = 'pending' and next_at <= ?1
                 order by next_at limit 50`,
                now
            ),
        /** Takes a delivery before it leaves: one that was under way at a stop is never sent twice. */
        claimDelivery: async (item: DotDeliveryRecord): Promise<boolean> =>
            (await run(
                `update dot_deliveries set state = 'sending', attempts = attempts + 1
                 where dot_id = ?1 and line_id = ?2 and channel = ?3 and state = 'pending'`,
                item.dotId,
                item.lineId,
                item.channel
            )) > 0,
        settleDelivery: (
            item: DotDeliveryRecord,
            state: 'sent' | 'read' | 'failed' | 'pending',
            error: string | null = null,
            nextAt = 0
        ) =>
            run(
                `update dot_deliveries set state = ?4, error = ?5, next_at = ?6
                 where dot_id = ?1 and line_id = ?2 and channel = ?3`,
                item.dotId,
                item.lineId,
                item.channel,
                state,
                error,
                nextAt
            ),

        /** Comments left under the posts of a project since a moment, the project's own aside. */
        comments: (dotId: string, projectId: string, since: number) =>
            all<{
                id: string
                publicationId: string
                author: string | null
                text: string
                at: number
                channelName: string
            }>(
                `select c.comment_uri as id, c.publication_id as "publicationId",
                    c.author_handle as author, c.body as text, c.published_at as at,
                    channels.name as "channelName"
                 from project_inbox_comments c
                 join publications p on p.project_id = c.project_id and p.id = c.publication_id
                 join channels on channels.id = p.channel_id
                 where c.project_id = ?1 and c.published_at > ?2
                    and not exists (select 1 from publication_comment_replies r
                        where r.project_id = c.project_id and r.publication_id = c.publication_id
                            and (r.parent_uri = c.comment_uri or r.external_id = c.comment_uri))
                    and ${unknown("'comment:' || c.publication_id || ':' || c.comment_uri", 3)}
                 order by c.published_at limit 50`,
                projectId,
                since,
                dotId
            ),
        /** Whether somebody answered a comment from Postdot. */
        replied: async (publicationId: string, commentId: string): Promise<boolean> =>
            (await one<{ found: number }>(
                `select 1 as found from publication_comment_replies
                 where publication_id = ?1 and parent_uri = ?2 limit 1`,
                publicationId,
                commentId
            )) !== null,
        articles: (dotId: string, projectId: string, feedId: string | null, since: number) =>
            all<{ id: string; title: string; summary: string | null; link: string; at: number }>(
                `select id, title, summary, link, seen_at as at from project_feed_items
                 where project_id = ?1 and seen_at > ?2 and (cast(?3 as text) is null or feed_id = ?3)
                    and ${unknown("'article:' || project_feed_items.id", 4)}
                 order by seen_at limit 50`,
                projectId,
                since,
                feedId,
                dotId
            ),
        /** Where an article leads, and the address of the feed that told it. */
        article: (projectId: string, id: string) =>
            one<{ link: string; feed: string }>(
                `select item.link, feed.url as feed from project_feed_items item
                 join project_feeds feed on feed.id = item.feed_id
                 where item.project_id = ?1 and item.id = ?2`,
                projectId,
                id
            ),
        feeds: (projectId: string) =>
            all<{ id: string; title: string | null; url: string }>(
                'select id, title, url from project_feeds where project_id = ?1 order by created_at, id',
                projectId
            ),
        /** Publications of a project that went out, or did not, since a moment. */
        outcomes: (dotId: string, projectId: string, kind: 'published' | 'failed', since: number) =>
            all<{ publicationId: string; at: number }>(
                `select "publicationId", at from (
                    select entity_id as "publicationId", max(created_at) as at from audit_events
                    where project_id = ?1 and created_at > ?2 and action in (${(kind === 'failed'
                        ? failures
                        : successes
                    )
                        .map(action => `'${action}'`)
                        .join(', ')})
                    group by entity_id
                 ) as latest
                 where ${unknown(`'${kind}:' || "publicationId" || ':' || cast(at as text)`, 3)}
                 order by at limit 50`,
                projectId,
                since,
                dotId
            ),
        /** Posts that have been public for long enough to look at what came of them. */
        ripe: (dotId: string, projectId: string, since: number, until: number) =>
            all<{ publicationId: string; at: number }>(
                `select id as "publicationId", published_at as at from publications
                 where project_id = ?1 and state = 'published' and published_at > ?2
                    and published_at <= ?3
                    and ${unknown("'results:' || publications.id", 4)}
                 order by published_at limit 50`,
                projectId,
                since,
                until,
                dotId
            ),
        /** The last known number of each kind for a publication. */
        numbers: (publicationId: string) =>
            all<{ name: string; value: number }>(
                `select o.metric_name as name, max(o.value) as value
                 from provider_analytics_observations o
                 where o.postdot_entity_type = 'publication' and o.postdot_entity_id = ?1
                    and o.value is not null and o.fetched_at = (
                        select max(l.fetched_at) from provider_analytics_observations l
                        where l.postdot_entity_type = 'publication' and l.postdot_entity_id = ?1
                            and l.metric_name = o.metric_name and l.value is not null)
                 group by o.metric_name order by o.metric_name`,
                publicationId
            ),
        /** Who appears in these projects: the team, and who wrote comments lately. */
        async peopleIn(projectIds: readonly string[]): Promise<string[]> {
            const found = new Set<string>()
            for (const id of projectIds) {
                const rows = await all<{ name: string | null }>(
                    `select display_name as name from actors where project_id = ?1 and kind = 'human'
                     union
                     select name from (select author_handle as name from project_inbox_comments
                        where project_id = ?1 order by published_at desc limit 1000) recent`,
                    id
                )
                for (const { name } of rows) if (name !== null) found.add(name)
            }
            return [...found]
        },
        /** What the public reads or is about to: published since a moment, or planned. */
        async publicPosts(projectId: string, since: number): Promise<DotPublicPost[]> {
            const rows = await all<
                Omit<DotPublicPost, 'text'> & { content: string; title: string }
            >(
                `select p.id as "publicationId", p.project_id as "projectId",
                    channels.name as "channelName", p.state, posts.title,
                    posts.source_content as content,
                    coalesce(p.published_at, p.scheduled_at) as at
                 from publications p
                 join channels on channels.id = p.channel_id
                 join posts on posts.project_id = p.project_id and posts.id = p.post_id
                 where p.project_id = ?1 and ((p.state = 'published' and p.published_at >= ?2)
                    or p.state in ('scheduled', 'ready'))
                 order by coalesce(p.published_at, p.scheduled_at) desc limit 200`,
                projectId,
                since
            )
            return rows.map(({ content, title, ...row }) => ({
                ...row,
                at: Number(row.at),
                text: summarizeSourceExcerpt(parseSourceContent(content), 600) || title,
            }))
        },
        /** The whole text of the posts behind some publications, without those in the trash. */
        async postTexts(publicationIds: readonly string[]): Promise<ReadonlyMap<string, string>> {
            const texts = new Map<string, string>()
            for (let from = 0; from < publicationIds.length; from += 400) {
                const ids = publicationIds.slice(from, from + 400)
                const rows = await all<{ id: string; content: string }>(
                    `select p.id, posts.source_content as content from publications p
                     join posts on posts.project_id = p.project_id and posts.id = p.post_id
                     where posts.deleted_at is null
                        and p.id in (${ids.map((_, index) => `?${index + 1}`).join(', ')})`,
                    ...ids
                )
                for (const { id, content } of rows)
                    texts.set(
                        id,
                        summarizeSourceExcerpt(parseSourceContent(content), 100_000) ?? ''
                    )
            }
            return texts
        },
        /** Whether the post of a publication waits in the trash. */
        inTrash: async (publicationId: string): Promise<boolean> =>
            (await one<{ found: number }>(
                `select 1 as found from publications p
                 join posts on posts.project_id = p.project_id and posts.id = p.post_id
                 where p.id = ?1 and posts.deleted_at is not null`,
                publicationId
            )) !== null,
        publication: async (publicationId: string) => {
            const row = await one<{
                state: string
                error: string | null
                channelName: string
                title: string
                content: string
            }>(
                `select p.state, p.error_message as error, channels.name as "channelName",
                    posts.title, posts.source_content as content
                 from publications p
                 join channels on channels.id = p.channel_id
                 join posts on posts.project_id = p.project_id and posts.id = p.post_id
                 where p.id = ?1`,
                publicationId
            )
            if (row === null) return null
            const { content, title, ...rest } = row
            return {
                ...rest,
                text: summarizeSourceExcerpt(parseSourceContent(content), 300) || title,
            }
        },
    }
}

export type DotLifeStore = ReturnType<typeof createDotLifeStore>
