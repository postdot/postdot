import {
    weeklyDigestMetricLabels,
    type LibraryMethodKey,
    type MethodPortrait,
    type MethodTrial,
    type ProjectMethodOrigin,
    type ProjectMethodState,
    type ReadingFigures,
    type ReadingKind,
    type ReadingNetwork,
} from '@postdot/core'

import type { DatabaseHandle } from './client'
import { parseSourceContent } from './manual-store/content-codec'
import { summarizeSourceExcerpt } from './manual-store/mappers'

/** The methods of a project, and what was read of the accounts they come from (ADR-122). */

export interface ProjectMethodRecord {
    readonly id: string
    readonly projectId: string
    /** The bot that proposed it. */
    readonly dotId: string | null
    readonly key: LibraryMethodKey | null
    readonly origin: ProjectMethodOrigin
    /** Empty for one of ours: its text is in the code, in each language. */
    readonly name: string
    readonly serves: string
    readonly lines: readonly string[]
    readonly state: ProjectMethodState
    readonly portraits: readonly MethodPortrait[]
    readonly trial: MethodTrial | null
    readonly revision: number
    readonly createdBy: string | null
    readonly decidedBy: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ReadPost {
    readonly text: string
    readonly url: string | null
    readonly at: number | null
    readonly likes: number | null
    readonly kind: ReadingKind
}

export interface MethodReadingRecord {
    readonly id: string
    readonly projectId: string
    readonly methodId: string | null
    readonly name: string
    readonly network: ReadingNetwork
    readonly place: string | null
    readonly url: string | null
    readonly figures: ReadingFigures
    readonly posts: readonly ReadPost[]
    readonly readAt: number
}

/** A reading nobody made a method of is forgotten after so long. */
const readingKept = 7 * 24 * 60 * 60_000

const methodColumns = `id, project_id as "projectId", dot_id as "dotId", key, origin, name, serves,
    lines, state, portraits, trial, revision, created_by as "createdBy",
    decided_by as "decidedBy", created_at as "createdAt", updated_at as "updatedAt"`
const readingColumns = `id, project_id as "projectId", method_id as "methodId", name, network, place, url,
    figures, posts, read_at as "readAt"`

type Row = Record<string, unknown>
const json = (value: unknown) => (value === null ? null : (JSON.parse(String(value)) as unknown))
const readMethod = (row: Row) =>
    ({
        ...row,
        lines: json(row.lines),
        portraits: json(row.portraits),
        trial: json(row.trial),
        revision: Number(row.revision),
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    }) as ProjectMethodRecord
const readReading = (row: Row) =>
    ({
        ...row,
        figures: json(row.figures),
        posts: json(row.posts),
        readAt: Number(row.readAt),
    }) as MethodReadingRecord

export function createProjectMethodsStore({ sql }: DatabaseHandle) {
    type Value = string | number | null
    const all = (query: string, ...values: Value[]) =>
        sql.statement<Row, Value[]>(query).all(...values)
    const run = async (query: string, ...values: Value[]) =>
        (await sql.statement<void, Value[]>(query).run(...values)).changes > 0

    return {
        transaction: <T>(operation: () => Promise<T>): Promise<T> =>
            sql.transaction(operation, 'immediate'),
        async read(projectId: string, id: string): Promise<ProjectMethodRecord | null> {
            const [row] = await all(
                `select ${methodColumns} from project_methods where project_id = ?1 and id = ?2`,
                projectId,
                id
            )
            return row === undefined ? null : readMethod(row)
        },
        /** Every method the project met, whatever became of it, oldest first. */
        list: async (projectId: string): Promise<ProjectMethodRecord[]> =>
            (
                await all(
                    `select ${methodColumns} from project_methods where project_id = ?1
                     order by created_at, id`,
                    projectId
                )
            ).map(readMethod),
        add: (value: Omit<ProjectMethodRecord, 'dotId' | 'revision' | 'updatedAt'>) =>
            run(
                `insert into project_methods (id, project_id, key, origin, name, serves, lines, state,
                    portraits, trial, created_by, decided_by, created_at, updated_at)
                 values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13)
                 on conflict do nothing`,
                value.id,
                value.projectId,
                value.key,
                value.origin,
                value.name,
                value.serves,
                JSON.stringify(value.lines),
                value.state,
                JSON.stringify(value.portraits),
                value.trial === null ? null : JSON.stringify(value.trial),
                value.createdBy,
                value.decidedBy,
                value.createdAt
            ),
        /** Changes a method from the revision that was read; false when somebody was faster. */
        change: (
            before: ProjectMethodRecord,
            change: Partial<
                Pick<
                    ProjectMethodRecord,
                    'name' | 'serves' | 'lines' | 'state' | 'portraits' | 'trial' | 'decidedBy'
                >
            >,
            at: number
        ) => {
            const value = { ...before, ...change }
            return run(
                `update project_methods set name = ?3, serves = ?4, lines = ?5, state = ?6,
                    portraits = ?7, trial = ?8, decided_by = ?9, updated_at = ?10,
                    revision = revision + 1
                 where id = ?1 and revision = ?2`,
                before.id,
                before.revision,
                value.name,
                value.serves,
                JSON.stringify(value.lines),
                value.state,
                JSON.stringify(value.portraits),
                value.trial === null ? null : JSON.stringify(value.trial),
                value.decidedBy,
                at
            )
        },
        heldBy: (id: string, dotId: string) =>
            run('update project_methods set dot_id = ?2 where id = ?1', id, dotId),

        /** What the project published lately, with the likes that are known, newest first. */
        async ownPosts(
            projectId: string,
            limit: number
        ): Promise<(ReadPost & { readonly channelId: string; readonly channelName: string })[]> {
            const rows = await all(
                `select p.id, p.channel_id as "channelId", channels.name as "channelName",
                    p.published_at as at, posts.title, posts.source_content as content
                 from publications p
                 join channels on channels.id = p.channel_id
                 join posts on posts.project_id = p.project_id and posts.id = p.post_id
                 where p.project_id = ?1 and p.state = 'published'
                 order by p.published_at desc limit ?2`,
                projectId,
                limit
            )
            const likes = new Map<string, number>()
            for (const row of await all(
                `select o.postdot_entity_id as id, o.metric_name as name, max(o.value) as value
                 from provider_analytics_observations o
                 join publications p on p.id = o.postdot_entity_id
                 where p.project_id = ?1 and o.postdot_entity_type = 'publication'
                    and o.value is not null
                 group by o.postdot_entity_id, o.metric_name`,
                projectId
            ))
                if (weeklyDigestMetricLabels[String(row.name)] === 'likes')
                    likes.set(String(row.id), Number(row.value))
            const videos = new Set(
                (
                    await all(
                        'select id, original_filename as name from media_assets where project_id = ?1',
                        projectId
                    )
                ).flatMap(row =>
                    /\.(?:mp4|m4v|mov|webm)$/i.test(String(row.name)) ? String(row.id) : []
                )
            )
            return rows.map(row => {
                const content = parseSourceContent(String(row.content))
                return {
                    channelId: String(row.channelId),
                    channelName: String(row.channelName),
                    text: summarizeSourceExcerpt(content, 600) || String(row.title),
                    url: `/dashboard/projects/${projectId}/publications/${String(row.id)}`,
                    at: row.at === null ? null : Number(row.at),
                    likes: likes.get(String(row.id)) ?? null,
                    kind: content.media?.some(({ assetId }) => videos.has(assetId))
                        ? 'video'
                        : (content.media?.length ?? 0) > 0
                          ? 'image'
                          : 'text',
                }
            })
        },

        async addReading(value: MethodReadingRecord): Promise<void> {
            await run(
                'delete from method_readings where project_id = ?1 and method_id is null and read_at < ?2',
                value.projectId,
                value.readAt - readingKept
            )
            await run(
                `insert into method_readings (id, project_id, method_id, name, network, url, figures,
                    posts, read_at, place) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
                value.id,
                value.projectId,
                value.methodId,
                value.name,
                value.network,
                value.url,
                JSON.stringify(value.figures),
                JSON.stringify(value.posts),
                value.readAt,
                value.place
            )
        },
        async reading(projectId: string, id: string): Promise<MethodReadingRecord | null> {
            const [row] = await all(
                `select ${readingColumns} from method_readings where project_id = ?1 and id = ?2`,
                projectId,
                id
            )
            return row === undefined ? null : readReading(row)
        },
        /** Ties what was read to the method made of it. */
        useReading: (id: string, methodId: string) =>
            run('update method_readings set method_id = ?2 where id = ?1', id, methodId),
        /** What was read of others for the methods in use. */
        readingsInUse: async (projectId: string): Promise<MethodReadingRecord[]> =>
            (
                await all(
                    `select ${readingColumns} from method_readings
                     where project_id = ?1 and network <> 'project' and method_id in
                        (select id from project_methods where project_id = ?1 and state = 'kept')
                     order by read_at, id`,
                    projectId
                )
            ).map(readReading),
        /** Forgets the posts that were read for a method nobody uses. */
        forgetReadings: (methodId: string) =>
            run('delete from method_readings where method_id = ?1', methodId),
    }
}

export type ProjectMethodsStore = ReturnType<typeof createProjectMethodsStore>
