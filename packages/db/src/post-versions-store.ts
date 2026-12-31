import type { PostVersion, ProjectGuideline, ProjectGuidelineOrigin } from '@postdot/core'

import type { DatabaseHandle } from './client'

/** Versions of a post to choose from, and what a project keeps of how it speaks (ADR-121). */

export interface PostVersionsRecord {
    readonly id: string
    readonly projectId: string
    readonly dotId: string | null
    readonly subject: string
    readonly channels: readonly { readonly id: string; readonly scheduledAt: number }[]
    readonly media: readonly { readonly id: string; readonly description: string | null }[]
    readonly versions: readonly PostVersion[]
    readonly postId: string | null
    /** The publication of each channel, once there is a post. */
    readonly publications: Readonly<Record<string, string>>
    /** The post was made for this set: it may leave with the choice. */
    readonly made: boolean
    readonly chosen: number | null
    /** How the taken one is called, to compare; null when it mixes several. */
    readonly way: string | null
    readonly chosenAt: number | null
    readonly leftAt: number | null
    /** A choice under way. */
    readonly wanted: PostVersionsWanted | null
    readonly wantedUntil: number | null
    readonly revision: number
    readonly createdBy: string | null
    /** The method these are without and with (ADR-122). */
    readonly methodId: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface PostVersionsWanted {
    readonly chosen: number
    readonly texts: Readonly<Record<string, string>>
    readonly way: string | null
}

export interface VoiceNoteRecord {
    readonly id: string
    readonly projectId: string
    readonly kind: 'way' | 'language'
    readonly way: string
    readonly statement: string
    readonly origins: readonly ProjectGuidelineOrigin[]
    readonly state: 'waiting' | 'kept' | 'refused'
    readonly guidelineId: string | null
    readonly guidelineRevision: number | null
    readonly previous: ProjectGuideline | null
    readonly createdAt: number
    readonly updatedAt: number
}

const versionColumns = `id, project_id as "projectId", dot_id as "dotId", subject, channels, media,
    versions, post_id as "postId", publications, made, chosen, way, chosen_at as "chosenAt",
    left_at as "leftAt", wanted, wanted_until as "wantedUntil", revision,
    created_by as "createdBy", method_id as "methodId", created_at as "createdAt",
    updated_at as "updatedAt"`
const noteColumns = `id, project_id as "projectId", kind, way, statement, origins, state,
    guideline_id as "guidelineId", guideline_revision as "guidelineRevision", previous,
    created_at as "createdAt", updated_at as "updatedAt"`

type Row = Record<string, unknown>
const json = <T>(value: unknown) => (value === null ? null : JSON.parse(String(value))) as T
const number = (value: unknown) => (value === null ? null : Number(value))

const readVersions = (row: Row) =>
    ({
        ...row,
        channels: json(row.channels),
        media: json(row.media),
        versions: json(row.versions),
        publications: json(row.publications),
        wanted: json(row.wanted),
        made: Number(row.made) === 1,
        chosen: number(row.chosen),
        chosenAt: number(row.chosenAt),
        leftAt: number(row.leftAt),
        wantedUntil: number(row.wantedUntil),
        revision: Number(row.revision),
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    }) as PostVersionsRecord

const readNote = (row: Row) =>
    ({
        ...row,
        origins: json(row.origins),
        previous: json(row.previous),
        guidelineRevision: number(row.guidelineRevision),
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    }) as VoiceNoteRecord

export function createPostVersionsStore({ sql }: DatabaseHandle) {
    type Value = string | number | null
    const all = (query: string, ...values: Value[]) =>
        sql.statement<Row, Value[]>(query).all(...values)
    const one = async (query: string, ...values: Value[]) => (await all(query, ...values))[0]
    const run = async (query: string, ...values: Value[]) =>
        (await sql.statement<void, Value[]>(query).run(...values)).changes > 0

    return {
        transaction: <T>(operation: () => Promise<T>): Promise<T> =>
            sql.transaction(operation, 'immediate'),
        async read(projectId: string, id: string): Promise<PostVersionsRecord | null> {
            const row = await one(
                `select ${versionColumns} from post_versions where project_id = ?1 and id = ?2`,
                projectId,
                id
            )
            return row === undefined ? null : readVersions(row)
        },
        async forPost(projectId: string, postId: string) {
            const row = await one(
                `select ${versionColumns} from post_versions where project_id = ?1 and post_id = ?2 and chosen is not null order by chosen_at desc, id limit 1`,
                projectId,
                postId
            )
            return row === undefined ? null : readVersions(row)
        },
        /** Keeps a set once: the same call made again finds the one it made. */
        add: (
            value: Pick<
                PostVersionsRecord,
                | 'id'
                | 'projectId'
                | 'subject'
                | 'channels'
                | 'media'
                | 'versions'
                | 'postId'
                | 'publications'
                | 'createdBy'
                | 'methodId'
                | 'createdAt'
            >
        ) =>
            run(
                `insert into post_versions (id, project_id, subject, channels, media, versions,
                    post_id, publications, created_by, created_at, updated_at, method_id)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?11) on conflict (id) do nothing`,
                value.id,
                value.projectId,
                value.subject,
                JSON.stringify(value.channels),
                JSON.stringify(value.media),
                JSON.stringify(value.versions),
                value.postId,
                JSON.stringify(value.publications),
                value.createdBy,
                value.createdAt,
                value.methodId
            ),
        heldBy: (id: string, dotId: string) =>
            run('update post_versions set dot_id = ?2 where id = ?1', id, dotId),
        /**
         * Begins a choice, for one person at a time: a set seen in an older state, or on its way to
         * another choice, says no. One left in the middle is free again after `until`.
         */
        claim: (
            projectId: string,
            id: string,
            revision: number,
            wanted: PostVersionsWanted | null,
            at: number,
            until: number
        ) =>
            run(
                `update post_versions set wanted = coalesce(?4, wanted), wanted_until = ?6,
                    revision = revision + 1, updated_at = ?5
                 where project_id = ?1 and id = ?2 and revision = ?3
                    and (wanted_until is null or wanted_until < ?5)`,
                projectId,
                id,
                revision,
                wanted === null ? null : JSON.stringify(wanted),
                at,
                until
            ),
        /** Lets go of a choice that could not be made. */
        release: (id: string) =>
            run(
                `update post_versions set wanted = null, wanted_until = null,
                    revision = revision + 1 where id = ?1`,
                id
            ),
        /** Remembers the post as soon as it exists. */
        posted: (
            id: string,
            postId: string | null,
            publications: Readonly<Record<string, string>>
        ) =>
            run(
                'update post_versions set post_id = ?2, publications = ?3, made = 1 where id = ?1',
                id,
                postId,
                JSON.stringify(publications)
            ),
        /** Attaches channels to a channel-less set once channels exist, keeping the same texts. */
        attachChannels: (
            id: string,
            channels: PostVersionsRecord['channels'],
            versions: readonly PostVersion[],
            at: number
        ) =>
            run(
                `update post_versions set channels = ?2, versions = ?3,
                    wanted = null, wanted_until = null, revision = revision + 1, updated_at = ?4
                 where id = ?1`,
                id,
                JSON.stringify(channels),
                JSON.stringify(versions),
                at
            ),
        /** Ends a choice; `chosen` null when they take none. */
        settle: (
            id: string,
            value: {
                readonly chosen: number | null
                readonly way: string | null
                readonly versions: readonly PostVersion[]
                readonly at: number
            }
        ) =>
            run(
                `update post_versions set chosen = ?2, way = ?3, versions = ?4,
                    chosen_at = case when cast(?2 as integer) is null then null else ?5 end,
                    left_at = case when cast(?2 as integer) is null then ?5 else null end,
                    wanted = null, wanted_until = null, revision = revision + 1, updated_at = ?5
                 where id = ?1`,
                id,
                value.chosen,
                value.way,
                JSON.stringify(value.versions),
                value.at
            ),
        /** Channel-less sets where a version was taken and waits for a channel. */
        waitingForChannel: async (
            projectId: string,
            userId: string,
            since: number
        ): Promise<PostVersionsRecord[]> =>
            (
                await all(
                    `select ${versionColumns} from post_versions
                     where project_id = ?1 and created_by = ?2 and channels = '[]'
                        and chosen is not null and post_id is null and chosen_at >= ?3
                     order by chosen_at desc, id limit 5`,
                    projectId,
                    userId,
                    since
                )
            ).map(readVersions),
        /** The latest choices of a project, newest first. */
        choices: async (projectId: string, limit: number): Promise<PostVersionsRecord[]> =>
            (
                await all(
                    `select ${versionColumns} from post_versions
                     where project_id = ?1 and chosen_at is not null
                     order by chosen_at desc, id limit ?2`,
                    projectId,
                    limit
                )
            ).map(readVersions),
        /** What somebody was shown outside a bot since a moment. */
        shownTo: async (
            projectId: string,
            userId: string,
            since: number
        ): Promise<PostVersionsRecord[]> =>
            (
                await all(
                    `select ${versionColumns} from post_versions
                     where project_id = ?1 and created_by = ?2 and dot_id is null and created_at > ?3
                     order by created_at desc, id limit 2`,
                    projectId,
                    userId,
                    since
                )
            ).map(readVersions),
        /** What a bot showed that was answered since a moment. */
        answeredSince: async (dotId: string, since: number): Promise<PostVersionsRecord[]> =>
            (
                await all(
                    `select ${versionColumns} from post_versions
                     where dot_id = ?1 and (chosen_at > ?2 or left_at > ?2)
                     order by updated_at limit 10`,
                    dotId,
                    since
                )
            ).map(readVersions),

        async note(projectId: string, id: string): Promise<VoiceNoteRecord | null> {
            const row = await one(
                `select ${noteColumns} from voice_notes where project_id = ?1 and id = ?2`,
                projectId,
                id
            )
            return row === undefined ? null : readNote(row)
        },
        /** What was said of a way, or of the language, newest first. */
        notes: async (projectId: string): Promise<VoiceNoteRecord[]> =>
            (
                await all(
                    `select ${noteColumns} from voice_notes where project_id = ?1
                     order by created_at desc, id limit 100`,
                    projectId
                )
            ).map(readNote),
        addNote: (value: VoiceNoteRecord) =>
            run(
                `insert into voice_notes (id, project_id, kind, way, statement, origins, state,
                    guideline_id, guideline_revision, previous, created_at, updated_at)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 on conflict (id) do nothing`,
                value.id,
                value.projectId,
                value.kind,
                value.way,
                value.statement,
                JSON.stringify(value.origins),
                value.state,
                value.guidelineId,
                value.guidelineRevision,
                value.previous === null ? null : JSON.stringify(value.previous),
                value.createdAt,
                value.updatedAt
            ),
        /** Answers a note that is still in the state it was seen in. */
        settleNote: (
            id: string,
            from: VoiceNoteRecord['state'],
            value: Pick<
                VoiceNoteRecord,
                'state' | 'statement' | 'guidelineId' | 'guidelineRevision'
            >,
            at: number
        ) =>
            run(
                `update voice_notes set state = ?3, statement = ?4, guideline_id = ?5,
                    guideline_revision = ?6, updated_at = ?7 where id = ?1 and state = ?2`,
                id,
                from,
                value.state,
                value.statement,
                value.guidelineId,
                value.guidelineRevision,
                at
            ),
        rewordNote: (
            id: string,
            statement: string,
            origins: readonly ProjectGuidelineOrigin[],
            at: number
        ) =>
            run(
                `update voice_notes set statement = ?2, origins = ?3, updated_at = ?4
                 where id = ?1 and state = 'waiting'`,
                id,
                statement,
                JSON.stringify(origins),
                at
            ),
    }
}

export type PostVersionsStore = ReturnType<typeof createPostVersionsStore>
