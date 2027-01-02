import type { BotInitiative } from '@postdot/core/bots'

import { searchableText } from './assistant-search-text'
import type { DatabaseHandle } from './client'
import { parseSourceContent } from './manual-store/content-codec'
import { summarizeSourceExcerpt } from './manual-store/mappers'
import { auditEventSequenceHighWaterSql } from './sql/dialect'

/**
 * The dots a person creates and what each one remembers (ADR-117). This store reads and writes
 * rows; what may be kept, replaced or shown is decided by the dots module of the API.
 */

export type DotState = 'active' | 'paused'

export interface DotRecord {
    readonly id: string
    readonly userId: string
    readonly name: string
    /** The key of the face the clients draw. */
    readonly face: string
    readonly state: DotState
    /** Every project of the person, or only the ones listed in `projectIds`. */
    readonly allProjects: boolean
    readonly projectIds: readonly string[]
    /** Whether the dot keeps new entries. */
    readonly learning: boolean
    /** The model of the dot; null follows the installation. */
    readonly connectionId: string | null
    readonly model: string | null
    /** Another model for the work on its memory; null uses the model of the dot. */
    readonly memoryConnectionId: string | null
    readonly memoryModel: string | null
    readonly lastMessageId: number
    readonly lastPersonMessageId: number
    readonly lastMessageAt: number
    /** The last message whose facts were kept. */
    readonly learnedMessageId: number
    readonly learningFailures: number
    /** The last event of the server that was read. */
    readonly eventSequence: number
    readonly memoryChangedAt: number
    readonly tidiedAt: number
    /** The person's own words about how the dot should be. */
    readonly manner: string | null
    /** How much it proposes by itself (ADR-120). */
    readonly initiative: BotInitiative
    /** Its person chose this level: nothing moves it without their word. */
    readonly initiativeChosen: boolean
    /** When it last changed. */
    readonly initiativeAt: number
    /** The language they read Studio in, when their account names none. */
    readonly language: string | null
    /** What it takes care of, in one sentence; null when it carries the whole communication. */
    readonly purpose: string | null
    readonly reasoningLevel: string | null
    /** The working transcript of the model, renewed by blocks; the conversation is in the lines. */
    readonly conversationId: string | null
    /** The last line that was there before this transcript started. */
    readonly conversationFrom: number
    /** Something it holds was erased: it must not be read again. */
    readonly conversationStale: boolean
    readonly lastLineId: number
    /** The last line a turn took in. */
    readonly heardLineId: number
    /** When the person last wrote or answered a card. */
    readonly answeredAt: number
    readonly turnId: string | null
    readonly turnUntil: number
    /** When a failed turn may be tried again; 0 is now. */
    readonly turnRetryAt: number
    /** Consecutive turns that failed on the model; spaces the retries out. */
    readonly turnFailures: number
    /** When the current run of failures began; null between them. */
    readonly turnOutageAt: number | null
    /** When the one notice of this outage was written; null until then. */
    readonly turnOutageNoticeAt: number | null
    /** The last missing-model change already told to the person, or null. */
    readonly modelNotice: string | null
    /** Null follows the first project. */
    readonly timeZone: string | null
    /** The last line the person saw. */
    readonly readLineId: number
    /** Minutes of the day between which nothing rings; null when it may ring at any time. */
    readonly quietFrom: number | null
    readonly quietTo: number | null
    /** Where its messages go besides Postdot; null follows the alerts the person turned on. */
    readonly channels: readonly string[] | null
    /** What it may use in a month for what it does by itself; null has no limit. */
    readonly monthlyTokens: number | null
    readonly ceilingToldAt: number
    readonly createdAt: number
    readonly updatedAt: number
}

export type DotEntryKind = 'about' | 'preference' | 'decision' | 'promise' | 'result'
export type DotEntrySource = 'message' | 'event' | 'person'
export type DotEntryClosing = 'replaced' | 'corrected' | 'over' | 'expired' | 'dropped' | 'tidied'

export interface DotEntryRecord {
    readonly id: string
    readonly dotId: string
    readonly projectId: string | null
    readonly kind: DotEntryKind
    readonly statement: string
    readonly private: boolean
    /** Words that must not appear in public. */
    readonly privateTerms: readonly string[]
    /** When it became true. */
    readonly since: number
    readonly expiresAt: number | null
    readonly source: DotEntrySource
    readonly messageId: number | null
    readonly messageAt: number | null
    /** The words of the person, as they are in the message. */
    readonly quote: string | null
    /** The message of the dot the person said yes to, and the words of its question. */
    readonly askedMessageId: number | null
    readonly askedQuote: string | null
    readonly eventId: string | null
    /** What an event is about: a later event about the same thing takes its place. */
    readonly subject: string | null
    readonly confirmedAt: number | null
    /** When the person said they never said this. */
    readonly disputedAt: number | null
    readonly closedAt: number | null
    readonly closedAs: DotEntryClosing | null
    readonly replacedBy: string | null
    readonly createdAt: number
}

export type DotDirectionAuthor = 'person' | 'message' | 'dot'

export interface DotDirectionRecord {
    readonly projectId: string
    readonly statement: string
    readonly author: DotDirectionAuthor
    readonly messageId: number | null
    readonly quote: string | null
    readonly updatedAt: number
}

export interface DotMessageRecord {
    readonly id: number
    readonly projectId: string | null
    readonly author: 'person' | 'dot'
    readonly text: string
    readonly saidAt: number
}

/** What happened to a publication, read from the journal. */
export interface DotPublicationFact {
    readonly sequence: number
    readonly eventId: string
    readonly projectId: string
    readonly action: DotPublicationAction
    readonly publicationId: string
    readonly channelName: string | null
    readonly excerpt: string | null
    readonly scheduledAt: number | null
    readonly occurredAt: number
}

/** Who a permission is given to, when it is this dot and not the Assistant of the person. */
export const dotPermissionHolder = (dotId: string) => `dot:${dotId}`

/**
 * The browser of a dot: a session of its own in each project, named after it. Only its person may
 * open it, whatever their role gives them in the project.
 */
export const dotBrowserSession = (dotId: string) => `bot-${dotId.replaceAll('-', '')}`
/** The dot a browser session belongs to; null for the sessions of the project. */
export function dotOfBrowserSession(name: string): string | null {
    const [, a, b, c, d, e] =
        /^bot-([a-f0-9]{8})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{4})([a-f0-9]{12})$/.exec(name) ?? []
    return a === undefined ? null : [a, b, c, d, e].join('-')
}

const publicationActions = {
    'publication.published': 'published',
    'publication.execution.succeeded': 'published',
    'publication.rescheduled': 'moved',
    'publication.moved': 'replaced',
    'publication.cancelled': 'withdrawn',
    'publication.publish_undone': 'withdrawn',
    'publication.removed': 'removed',
} as const
export type DotPublicationAction = (typeof publicationActions)[keyof typeof publicationActions]

export type DotPatch = Partial<
    Pick<
        DotRecord,
        | 'name'
        | 'face'
        | 'state'
        | 'allProjects'
        | 'learning'
        | 'connectionId'
        | 'model'
        | 'memoryConnectionId'
        | 'memoryModel'
        | 'manner'
        | 'initiative'
        | 'initiativeChosen'
        | 'initiativeAt'
        | 'language'
        | 'purpose'
        | 'reasoningLevel'
        | 'timeZone'
        | 'quietFrom'
        | 'quietTo'
        | 'channels'
        | 'monthlyTokens'
    >
>

type DotRow = Omit<
    DotRecord,
    | 'projectIds'
    | 'allProjects'
    | 'learning'
    | 'channels'
    | 'conversationStale'
    | 'initiativeChosen'
> & {
    readonly initiativeChosen: number
    readonly conversationStale: number
    readonly channels: string | null
    readonly allProjects: number
    readonly learning: number
}
type EntryRow = Omit<DotEntryRecord, 'private' | 'privateTerms'> & {
    readonly private: number
    readonly privateTerms: string | null
}

const dotColumns = `id, user_id as "userId", name, face, state, all_projects as "allProjects",
    learning, connection_id as "connectionId", model,
    memory_connection_id as "memoryConnectionId", memory_model as "memoryModel",
    last_message_id as "lastMessageId", last_person_message_id as "lastPersonMessageId",
    last_message_at as "lastMessageAt", learned_message_id as "learnedMessageId",
    learning_failures as "learningFailures", event_sequence as "eventSequence",
    memory_changed_at as "memoryChangedAt", tidied_at as "tidiedAt",
    manner, initiative, initiative_chosen as "initiativeChosen",
    initiative_at as "initiativeAt", language, purpose, reasoning_level as "reasoningLevel", conversation_id as "conversationId",
    conversation_from as "conversationFrom", conversation_stale as "conversationStale", last_line_id as "lastLineId",
    heard_line_id as "heardLineId", answered_at as "answeredAt",
    read_line_id as "readLineId", turn_id as "turnId",
    turn_until as "turnUntil", turn_retry_at as "turnRetryAt",
    turn_failures as "turnFailures", turn_outage_at as "turnOutageAt",
    turn_outage_notice_at as "turnOutageNoticeAt", model_notice as "modelNotice",
    time_zone as "timeZone", quiet_from as "quietFrom",
    quiet_to as "quietTo", channels, monthly_tokens as "monthlyTokens",
    ceiling_told_at as "ceilingToldAt",
    created_at as "createdAt", updated_at as "updatedAt"`

const entryColumns = `id, dot_id as "dotId", project_id as "projectId", kind, statement, private,
    private_terms as "privateTerms", since, expires_at as "expiresAt", source,
    message_id as "messageId", message_at as "messageAt", quote,
    asked_message_id as "askedMessageId", asked_quote as "askedQuote", event_id as "eventId", subject,
    confirmed_at as "confirmedAt", disputed_at as "disputedAt", closed_at as "closedAt",
    closed_as as "closedAs", replaced_by as "replacedBy", created_at as "createdAt"`

const messageColumns = `message_id as id, project_id as "projectId", author, body as text,
    said_at as "saidAt"`

function termsOf(raw: string | null): readonly string[] {
    if (raw === null) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter(item => typeof item === 'string') : []
}

const decodeEntry = (row: EntryRow): DotEntryRecord => ({
    ...row,
    private: Number(row.private) === 1,
    privateTerms: termsOf(row.privateTerms),
})

const placeholders = (count: number, from = 1) =>
    Array.from({ length: count }, (_, index) => `?${index + from}`).join(', ')

export function createDotStore({ sql }: DatabaseHandle) {
    const postgres = sql.dialect === 'postgres'
    const read = sql.statement<DotRow, [string]>(`select ${dotColumns} from dots where id = ?1`)
    const list = sql.statement<DotRow, [string]>(
        `select ${dotColumns} from dots where user_id = ?1 order by created_at, id`
    )
    const projects = sql.statement<{ projectId: string }, [string]>(
        `select project_id as "projectId" from dot_projects where dot_id = ?1 order by project_id`
    )
    const latestEvent = sql.statement<{ sequence: number | null }, []>(
        auditEventSequenceHighWaterSql(sql.dialect)
    )
    // The lock keeps one dot's memory in a single order on PostgreSQL; SQLite has one writer.
    const lock = postgres
        ? sql.statement<unknown, [string]>('select id from dots where id = ?1 for update')
        : undefined

    async function decode(row: DotRow): Promise<DotRecord> {
        return {
            ...row,
            allProjects: Number(row.allProjects) === 1,
            learning: Number(row.learning) === 1,
            initiativeChosen: Number(row.initiativeChosen) === 1,
            initiativeAt: Number(row.initiativeAt),
            turnRetryAt: Number(row.turnRetryAt),
            turnFailures: Number(row.turnFailures),
            turnOutageAt: row.turnOutageAt === null ? null : Number(row.turnOutageAt),
            turnOutageNoticeAt:
                row.turnOutageNoticeAt === null ? null : Number(row.turnOutageNoticeAt),
            conversationStale: Number(row.conversationStale) === 1,
            channels: row.channels === null ? null : termsOf(row.channels),
            projectIds: (await projects.all(row.id)).map(item => item.projectId),
        }
    }

    const set = (column: string) =>
        sql.statement<never, [string, number]>(`update dots set ${column} = ?2 where id = ?1`)
    const setEvent = set('event_sequence')
    const setTidied = set('tidied_at')
    const setChanged = set('memory_changed_at')
    const setStale = set('conversation_stale')
    const setLearned = sql.statement<never, [string, number, number]>(
        'update dots set learned_message_id = ?2, learning_failures = ?3 where id = ?1'
    )
    const setTurnFailed = sql.statement<never, [string, number, number, number]>(
        'update dots set turn_failures = ?2, turn_retry_at = ?3, turn_outage_at = ?4 where id = ?1'
    )
    const setTurnRecovered = sql.statement<never, [string]>(
        'update dots set turn_failures = 0, turn_retry_at = 0, turn_outage_at = null, turn_outage_notice_at = null where id = ?1'
    )
    const setOutageNotice = sql.statement<never, [string, number]>(
        'update dots set turn_outage_notice_at = ?2 where id = ?1 and turn_outage_notice_at is null'
    )
    const setModelNotice = sql.statement<never, [string, string | null]>(
        'update dots set model_notice = ?2 where id = ?1'
    )
    const claim = sql.statement<never, [string, number, number]>(
        'update dots set working_until = ?3 where id = ?1 and working_until <= ?2'
    )
    const release = sql.statement<never, [string, number, number]>(
        'update dots set working_until = ?3 where id = ?1 and working_until = ?2'
    )

    const entry = sql.statement<EntryRow, [string, string]>(
        `select ${entryColumns} from dot_entries where dot_id = ?1 and id = ?2`
    )
    const entries = sql.statement<EntryRow, [string]>(
        `select ${entryColumns} from dot_entries where dot_id = ?1 order by since, created_at, id`
    )
    const liveEntries = sql.statement<EntryRow, [string]>(
        `select ${entryColumns} from dot_entries where dot_id = ?1 and closed_at is null
         order by since, created_at, id`
    )
    const insertEntry = sql.statement<never, (string | number | null)[]>(
        `insert into dot_entries (id, dot_id, project_id, kind, statement, private, private_terms,
            since, expires_at, source, message_id, message_at, quote, asked_message_id, asked_quote,
            event_id, subject, confirmed_at, disputed_at, closed_at, closed_as, replaced_by,
            created_at)
         values (${placeholders(23)}) on conflict (dot_id, event_id) do nothing`
    )
    const closeEntry = sql.statement<
        never,
        [string, string, number, DotEntryClosing, string | null]
    >(
        `update dot_entries set closed_at = ?3, closed_as = ?4, replaced_by = ?5
         where dot_id = ?1 and id = ?2 and closed_at is null`
    )
    const reopenEntry = sql.statement<never, [string, string]>(
        `update dot_entries set closed_at = null, closed_as = null, replaced_by = null
         where dot_id = ?1 and id = ?2`
    )
    const confirmEntry = sql.statement<never, [string, string, number]>(
        'update dot_entries set confirmed_at = ?3, disputed_at = null where dot_id = ?1 and id = ?2'
    )
    const disputeEntry = sql.statement<never, [string, string, number]>(
        'update dot_entries set disputed_at = ?3 where dot_id = ?1 and id = ?2 and closed_at is null'
    )
    const removeEntry = sql.statement<never, [string, string]>(
        'delete from dot_entries where dot_id = ?1 and id = ?2'
    )

    const directions = sql.statement<DotDirectionRecord, [string]>(
        `select project_id as "projectId", statement, author, message_id as "messageId", quote,
            updated_at as "updatedAt" from dot_directions where dot_id = ?1 order by project_id`
    )
    const writeDirection = sql.statement<
        never,
        [string, string, string, DotDirectionAuthor, number | null, string | null, number]
    >(
        `insert into dot_directions
            (dot_id, project_id, statement, author, message_id, quote, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         on conflict (dot_id, project_id) do update set statement = excluded.statement,
            author = excluded.author, message_id = excluded.message_id, quote = excluded.quote,
            updated_at = excluded.updated_at`
    )
    const removeDirection = sql.statement<never, [string, string]>(
        'delete from dot_directions where dot_id = ?1 and project_id = ?2'
    )

    const said = sql.statement<never, [string, number, number, number]>(
        `update dots set last_message_id = ?2, last_message_at = ?3,
            last_person_message_id = case when ?4 = 1 then ?2 else last_person_message_id end
         where id = ?1 and last_message_id < ?2`
    )
    const insertMessage = sql.statement<
        never,
        [string, number, string | null, string, string, string, number]
    >(
        `insert into dot_messages (dot_id, message_id, project_id, author, body, terms, said_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
    )
    const message = sql.statement<DotMessageRecord, [string, number]>(
        `select ${messageColumns} from dot_messages where dot_id = ?1 and message_id = ?2`
    )
    const allMessages = sql.statement<DotMessageRecord, [string]>(
        `select ${messageColumns} from dot_messages where dot_id = ?1 order by message_id`
    )
    const messagesAfter = sql.statement<DotMessageRecord, [string, number, number]>(
        `select ${messageColumns} from dot_messages
         where dot_id = ?1 and message_id > ?2 and author = 'person'
         order by message_id limit ?3`
    )
    const answered = sql.statement<DotMessageRecord, [string, number]>(
        `select ${messageColumns} from dot_messages
         where dot_id = ?1 and author = 'dot' and message_id < ?2
            and message_id > coalesce((select max(message_id) from dot_messages
                where dot_id = ?1 and author = 'person' and message_id < ?2), 0)
         order by message_id desc limit 1`
    )
    const messagesBefore = sql.statement<{ id: number | null }, [string, number, number]>(
        `select min(message_id) as id from (
            select message_id from dot_messages
            where dot_id = ?1 and author = 'person' and message_id <= ?2
            order by message_id desc limit ?3
         ) as earlier`
    )
    const messagesBetween = sql.statement<{ id: number }, [string, number, number]>(
        `select message_id as id from dot_messages
         where dot_id = ?1 and said_at >= ?2 and said_at < ?3 order by message_id`
    )
    const countMessages = sql.statement<{ count: number }, [string]>(
        'select count(*) as count from dot_messages where dot_id = ?1'
    )
    const matching = sql.statement<{ id: number }, [string, string]>(
        postgres
            ? `select message_id as id from dot_messages
               where dot_id = ?1 and to_tsvector('simple', terms) @@ to_tsquery('simple', ?2)`
            : `select m.message_id as id from dot_messages_fts
               join dot_messages m on m.rowid = dot_messages_fts.rowid
               where m.dot_id = ?1 and dot_messages_fts match ?2`
    )
    const removeMessage = sql.statement<never, [string, number]>(
        'delete from dot_messages where dot_id = ?1 and message_id = ?2'
    )

    const scopes = sql.statement<
        { dotId: string; userId: string; projectId: string },
        [string | null, string | null]
    >(
        `select dots.id as "dotId", dots.user_id as "userId", held.project_id as "projectId"
         from dots join (
            select dot_id, project_id from dot_projects
            union select dot_id, project_id from dot_directions
            union select dot_id, project_id from dot_entries where project_id is not null
            union select dot_id, project_id from dot_messages where project_id is not null
            union select dot_id, project_id from dot_lines where project_id is not null
            union select dot_id, project_id from dot_cards
            union select dot_id, project_id from dot_happenings where project_id is not null
            union select dot_id, project_id from dot_watches where project_id is not null
         ) held on held.dot_id = dots.id
         where (cast(?1 as text) is null or dots.user_id = ?1)
            and (cast(?2 as text) is null or held.project_id = ?2)`
    )
    const toLearn = sql.statement<{ id: string }, [number, number]>(
        `select id from dots where state = 'active' and learning = 1
            and last_person_message_id > learned_message_id
            and (last_message_at <= ?1
                -- A conversation that does not stop is read on the way.
                or last_person_message_id - learned_message_id >= 20)
            and working_until <= ?2
         order by last_message_at, id limit 20`
    )
    const toTidy = sql.statement<{ id: string }, [number, number]>(
        `select id from dots where state = 'active' and memory_changed_at > tidied_at
            and tidied_at <= ?1 and working_until <= ?2
         order by tidied_at, id limit 20`
    )
    const facts = sql.statement<
        {
            sequence: number
            eventId: string
            projectId: string
            action: string
            publicationId: string
            channelName: string | null
            title: string | null
            sourceContent: string | null
            metadata: string | null
            occurredAt: number
        },
        [number, string, number]
    >(
        `select e.sequence, e.id as "eventId", e.project_id as "projectId", e.action,
            e.entity_id as "publicationId", c.name as "channelName", post.title,
            post.source_content as "sourceContent", e.metadata_json as metadata,
            e.created_at as "occurredAt"
         from audit_events e
         left join publications p on p.project_id = e.project_id and p.id = e.entity_id
         left join channels c on c.id = p.channel_id
         left join posts post on post.project_id = p.project_id and post.id = p.post_id
         where e.sequence > ?1 and e.project_id = ?2 and e.action in (${Object.keys(
             publicationActions
         )
             .map(action => `'${action}'`)
             .join(', ')})
         order by e.sequence limit ?3`
    )

    return {
        /** One change to a dot at a time; what it decided on cannot move under it. */
        change<T>(dotId: string, operation: () => Promise<T>): Promise<T> {
            return sql.transaction(async () => {
                await lock?.all(dotId)
                return operation()
            }, 'immediate')
        },

        async create(
            dot: Pick<DotRecord, 'id' | 'userId' | 'name' | 'face' | 'allProjects'> & {
                readonly projectIds: readonly string[]
            },
            now: number,
            /** The most dots a person may have. */
            most = Number.MAX_SAFE_INTEGER
        ): Promise<boolean> {
            return sql.transaction(async () => {
                // Two at once must not pass the limit together.
                if (postgres)
                    await sql
                        .statement<unknown, [string]>(
                            'select id from "user" where id = ?1 for update'
                        )
                        .get(dot.userId)
                if ((await list.all(dot.userId)).length >= most) return false
                await sql
                    .statement<never, (string | number)[]>(
                        `insert into dots (id, user_id, name, face, all_projects, event_sequence,
                            created_at, updated_at) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)`
                    )
                    .run(
                        dot.id,
                        dot.userId,
                        dot.name,
                        dot.face,
                        Number(dot.allProjects),
                        Number((await latestEvent.get())?.sequence ?? 0),
                        now
                    )
                await this.setProjects(dot.id, dot.projectIds)
                return true
            }, 'immediate')
        },
        async read(id: string): Promise<DotRecord | null> {
            const row = await read.get(id)
            return row === null ? null : decode(row)
        },
        async list(userId: string): Promise<DotRecord[]> {
            const found: DotRecord[] = []
            for (const row of await list.all(userId)) found.push(await decode(row))
            return found
        },
        async update(id: string, patch: DotPatch, now: number): Promise<void> {
            const columns = {
                name: 'name',
                face: 'face',
                state: 'state',
                allProjects: 'all_projects',
                learning: 'learning',
                connectionId: 'connection_id',
                model: 'model',
                memoryConnectionId: 'memory_connection_id',
                memoryModel: 'memory_model',
                manner: 'manner',
                initiative: 'initiative',
                initiativeChosen: 'initiative_chosen',
                initiativeAt: 'initiative_at',
                language: 'language',
                purpose: 'purpose',
                reasoningLevel: 'reasoning_level',
                timeZone: 'time_zone',
                quietFrom: 'quiet_from',
                quietTo: 'quiet_to',
                channels: 'channels',
                monthlyTokens: 'monthly_tokens',
            } as const satisfies Record<keyof DotPatch, string>
            const given = (Object.keys(columns) as (keyof DotPatch)[]).filter(
                key => patch[key] !== undefined
            )
            const values = given.map(key => {
                const value = patch[key]
                if (typeof value === 'boolean') return Number(value)
                return typeof value === 'object' && value !== null
                    ? JSON.stringify(value)
                    : (value ?? null)
            })
            await sql
                .statement<never, (string | number | null)[]>(
                    `update dots set updated_at = ?2${given
                        .map((key, index) => `, ${columns[key]} = ?${index + 3}`)
                        .join('')} where id = ?1`
                )
                .run(id, now, ...values)
        },
        async remove(id: string): Promise<void> {
            await sql.transaction(async () => {
                await sql
                    .statement<never, [string]>(
                        'delete from assistant_permissions where holder = ?1'
                    )
                    .run(dotPermissionHolder(id))
                await sql.statement<never, [string]>('delete from dots where id = ?1').run(id)
            }, 'immediate')
        },
        async setProjects(dotId: string, projectIds: readonly string[]): Promise<void> {
            await sql.transaction(async () => {
                await sql
                    .statement<never, [string]>('delete from dot_projects where dot_id = ?1')
                    .run(dotId)
                const add = sql.statement<never, [string, string]>(
                    'insert into dot_projects (dot_id, project_id) values (?1, ?2)'
                )
                for (const projectId of new Set(projectIds)) await add.run(dotId, projectId)
            }, 'immediate')
        },
        async projectNames(ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
            if (ids.length === 0) return new Map()
            const rows = await sql
                .statement<{ id: string; name: string }, string[]>(
                    `select id, name from projects where id in (${placeholders(ids.length)})
                     order by name, id`
                )
                .all(...ids)
            return new Map(rows.map(row => [row.id, row.name]))
        },
        /** The time zone of the first of these projects. */
        async timeZone(ids: readonly string[]): Promise<string | null> {
            if (ids.length === 0) return null
            const row = await sql
                .statement<{ timeZone: string }, string[]>(
                    `select time_zone as "timeZone" from projects
                     where id in (${placeholders(ids.length)}) order by created_at, id limit 1`
                )
                .get(...ids)
            return row?.timeZone ?? null
        },
        async personName(userId: string): Promise<string | null> {
            const row = await sql
                .statement<{ name: string }, [string]>('select name from "user" where id = ?1')
                .get(userId)
            return row?.name.trim() || null
        },

        directions: (dotId: string) => directions.all(dotId),
        async writeDirection(dotId: string, value: DotDirectionRecord): Promise<void> {
            await writeDirection.run(
                dotId,
                value.projectId,
                value.statement,
                value.author,
                value.messageId,
                value.quote,
                value.updatedAt
            )
        },
        removeDirection: (dotId: string, projectId: string) =>
            removeDirection.run(dotId, projectId),

        async entry(dotId: string, id: string): Promise<DotEntryRecord | null> {
            const row = await entry.get(dotId, id)
            return row === null ? null : decodeEntry(row)
        },
        /** Every entry, oldest first, closed ones included. */
        entries: async (dotId: string) => (await entries.all(dotId)).map(decodeEntry),
        liveEntries: async (dotId: string) => (await liveEntries.all(dotId)).map(decodeEntry),
        /** False when an entry already holds this event. */
        async insertEntry(value: DotEntryRecord): Promise<boolean> {
            const result = await insertEntry.run(
                value.id,
                value.dotId,
                value.projectId,
                value.kind,
                value.statement,
                Number(value.private),
                value.privateTerms.length === 0 ? null : JSON.stringify(value.privateTerms),
                value.since,
                value.expiresAt,
                value.source,
                value.messageId,
                value.messageAt,
                value.quote,
                value.askedMessageId,
                value.askedQuote,
                value.eventId,
                value.subject,
                value.confirmedAt,
                value.disputedAt,
                value.closedAt,
                value.closedAs,
                value.replacedBy,
                value.createdAt
            )
            return result.changes > 0
        },
        closeEntry: (
            dotId: string,
            id: string,
            as: DotEntryClosing,
            now: number,
            replacedBy: string | null = null
        ) => closeEntry.run(dotId, id, now, as, replacedBy),
        reopenEntry: (dotId: string, id: string) => reopenEntry.run(dotId, id),
        confirmEntry: (dotId: string, id: string, now: number) => confirmEntry.run(dotId, id, now),
        disputeEntry: (dotId: string, id: string, now: number) => disputeEntry.run(dotId, id, now),
        removeEntry: (dotId: string, id: string) => removeEntry.run(dotId, id),
        memoryChanged: (dotId: string, now: number) => setChanged.run(dotId, now),

        /**
         * Copies a message of the conversation. An id at or below the last one is ignored, so an
         * erased message never comes back. One that holds a credential is counted, never copied.
         */
        async say(dotId: string, value: DotMessageRecord): Promise<boolean> {
            return sql.transaction(async () => {
                const person = Number(value.author === 'person')
                if ((await said.run(dotId, value.id, value.saidAt, person)).changes === 0)
                    return false
                const searchable = searchableText(value.text)
                if (searchable !== null)
                    await insertMessage.run(
                        dotId,
                        value.id,
                        value.projectId,
                        value.author,
                        searchable.body,
                        searchable.terms,
                        value.saidAt
                    )
                return true
            }, 'immediate')
        },
        message: (dotId: string, id: number) => message.get(dotId, id),
        /** What the dot had just written when the person wrote this message, if anything. */
        answered: (dotId: string, messageId: number) => answered.get(dotId, messageId),
        /** Every message, for an erasure that must miss none. */
        messages: (dotId: string) => allMessages.all(dotId),
        /** The person's own messages after `after`, oldest first. */
        personMessages: (dotId: string, after: number, limit: number) =>
            messagesAfter.all(dotId, after, limit),
        /** The id just before the last `count` messages of the person up to `last`. */
        async recentPersonMessage(dotId: string, last: number, count: number): Promise<number> {
            const id = (await messagesBefore.get(dotId, last, count))?.id ?? null
            return id === null ? last : Number(id) - 1
        },
        messageIdsBetween: async (dotId: string, from: number, to: number) =>
            (await messagesBetween.all(dotId, from, to)).map(row => Number(row.id)),
        countMessages: async (dotId: string) =>
            Number((await countMessages.get(dotId))?.count ?? 0),
        /** Messages with a word that starts with `term`, or is exactly `term`. */
        async messageIdsWith(dotId: string, term: string, prefix: boolean): Promise<number[]> {
            const match = postgres
                ? `${term}${prefix ? ':*' : ''}`
                : `"${term}"${prefix ? '*' : ''}`
            return (await matching.all(dotId, match)).map(row => Number(row.id))
        },
        removeMessage: (dotId: string, id: number) => removeMessage.run(dotId, id),

        /** Every project something is kept about, optionally for one person or one project. */
        scopes: (userId: string | null, projectId: string | null) => scopes.all(userId, projectId),
        /** Erases what a dot holds about a project, and the messages it came from. */
        async removeProject(dotId: string, projectId: string): Promise<void> {
            await sql.transaction(async () => {
                for (const statement of [
                    `delete from dot_messages where dot_id = ?1 and (project_id = ?2 or message_id in (
                        select message_id from dot_entries where dot_id = ?1 and project_id = ?2
                            and message_id is not null
                        union select message_id from dot_directions
                            where dot_id = ?1 and project_id = ?2 and message_id is not null))`,
                    'delete from dot_entries where dot_id = ?1 and project_id = ?2',
                    ...['dot_lines', 'dot_cards', 'dot_happenings', 'dot_watches'].map(
                        table => `delete from ${table} where dot_id = ?1 and project_id = ?2`
                    ),
                    'delete from dot_directions where dot_id = ?1 and project_id = ?2',
                    'delete from dot_projects where dot_id = ?1 and project_id = ?2',
                ])
                    await sql.statement<never, [string, string]>(statement).run(dotId, projectId)
                await setStale.run(dotId, 1)
            }, 'immediate')
        },
        /** Every dot, or those of one person. */
        ids: async (userId: string | null) =>
            (
                await sql
                    .statement<{ id: string }, [string | null]>(
                        'select id from dots where cast(?1 as text) is null or user_id = ?1 order by id'
                    )
                    .all(userId)
            ).map(row => row.id),
        /** The model must no longer read what it was working with: something in it was erased. */
        staleConversation: (dotId: string) => setStale.run(dotId, 1),
        /** Erases everything a dot remembers; the dot stays, and nothing older is read again. */
        async removeMemory(dotId: string): Promise<void> {
            await sql.transaction(async () => {
                for (const table of ['dot_entries', 'dot_directions', 'dot_messages'])
                    await sql
                        .statement<never, [string]>(`delete from ${table} where dot_id = ?1`)
                        .run(dotId)
                await sql
                    .statement<never, [string]>(
                        `update dots set learned_message_id = last_message_id,
                            learning_failures = 0, conversation_stale = 1 where id = ?1`
                    )
                    .run(dotId)
                await setEvent.run(dotId, Number((await latestEvent.get())?.sequence ?? 0))
            }, 'immediate')
        },

        learned: (dotId: string, messageId: number, failures = 0) =>
            setLearned.run(dotId, messageId, failures),
        /** A turn failed on the model: how many in a row, when to try again, when it began. */
        turnFailed: (dotId: string, failures: number, retryAt: number, outageAt: number) =>
            setTurnFailed.run(dotId, failures, retryAt, outageAt),
        /** A turn came through again: the outage spacing and its notice are forgotten. */
        turnRecovered: (dotId: string) => setTurnRecovered.run(dotId),
        /** Marks the one quiet notice of an outage as written; false when it already was. */
        outageNoticed: async (dotId: string, at: number): Promise<boolean> =>
            (await setOutageNotice.run(dotId, at)).changes > 0,
        /** Remembers which missing-model change was already told to the person. */
        modelNotice: (dotId: string, notice: string | null) => setModelNotice.run(dotId, notice),
        tidied: (dotId: string, now: number) => setTidied.run(dotId, now),
        /** Skips what happened so far, for a dot that does not learn. */
        async skipEvents(dotId: string): Promise<void> {
            await setEvent.run(dotId, Number((await latestEvent.get())?.sequence ?? 0))
        },
        readEvents: (dotId: string, sequence: number) => setEvent.run(dotId, sequence),
        latestEvent: async () => Number((await latestEvent.get())?.sequence ?? 0),
        /** Quiet conversations with something new from the person. */
        toLearn: async (quietSince: number, now: number) =>
            (await toLearn.all(quietSince, now)).map(row => row.id),
        toTidy: async (tidiedBefore: number, now: number) =>
            (await toTidy.all(tidiedBefore, now)).map(row => row.id),
        /** Takes the background work of a dot until `until`; false while another server has it. */
        claim: async (dotId: string, now: number, until: number) =>
            (await claim.run(dotId, now, until)).changes > 0,
        /** Gives it back; `next` keeps it closed for a while after a failure. */
        release: (dotId: string, until: number, next = 0) => release.run(dotId, until, next),

        async publicationFacts(
            projectId: string,
            after: number,
            limit: number
        ): Promise<DotPublicationFact[]> {
            return (await facts.all(after, projectId, limit)).map(row => {
                const metadata: unknown = row.metadata === null ? {} : JSON.parse(row.metadata)
                const at = (metadata as { scheduledAt?: unknown }).scheduledAt
                return {
                    sequence: Number(row.sequence),
                    eventId: row.eventId,
                    projectId: row.projectId,
                    action: publicationActions[row.action as keyof typeof publicationActions],
                    publicationId: row.publicationId,
                    channelName: row.channelName,
                    excerpt:
                        row.title?.trim() ||
                        (row.sourceContent === null
                            ? null
                            : summarizeSourceExcerpt(parseSourceContent(row.sourceContent))),
                    scheduledAt: typeof at === 'number' ? at : null,
                    occurredAt: Number(row.occurredAt),
                }
            })
        },
    }
}

export type DotStore = ReturnType<typeof createDotStore>
