import { readActedThrough, requireNonBlank, type ActedThrough } from '@postdot/core'

import type { DatabaseHandle } from '../client'
import { parseSourceContent } from './content-codec'
import { summarizeSourceExcerpt } from './mappers'
import type { ActorRow } from './rows'

/**
 * The project activity feed: audit events named for people, not for the
 * journal. Every entry resolves its actor, its post and its channel version
 * so the Studio (and phone) feed can say "Camille moved Interview to Fri
 * 18:00" instead of dumping raw actions. The naming itself stays in the
 * clients, which already turn actions and metadata into sentences for the
 * per-post history; this store only enriches and filters.
 *
 * `kind` groups actions by their first segment: posts (`post.*`),
 * publications (`publication.*`), comments (`post_comment.*`), approvals
 * (`publication.approval_*`) and channels (`channel.*`).
 */

export type ProjectActivityKind = 'post' | 'publication' | 'comment' | 'approval' | 'channel'

export interface ProjectActivityEntry {
    readonly id: string
    readonly actorId: string
    readonly actorName: string
    /** The agent, key or client that acted for this person, when one did. */
    readonly via: ActedThrough | null
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly postId: string | null
    readonly postTitle: string | null
    readonly publicationId: string | null
    readonly channelId: string | null
    readonly channelName: string | null
    readonly metadata: Readonly<Record<string, unknown>>
    readonly createdAt: number
}

export interface ListProjectActivityInput {
    readonly projectId: string
    readonly subjectId: string
    readonly personUserId?: string | null
    readonly kind?: ProjectActivityKind | null
    readonly limit?: number
    /** The last entry of the page already read: the answer starts right after it. */
    readonly after?: string | null
}

export interface ProjectActivityPage {
    readonly entries: readonly ProjectActivityEntry[]
    /** Pass it as `after` for older entries; null once the first entry was reached. */
    readonly nextCursor: string | null
}

export const projectActivityDefaultLimit = 50
export const projectActivityMaximumLimit = 100

export interface ProjectActivityStoreOptions {
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
}

interface ActivityRow {
    readonly id: string
    readonly actorId: string
    readonly actorName: string | null
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
    readonly viaKind: string | null
    readonly viaName: string | null
}

const kindPatterns: Readonly<Record<ProjectActivityKind, string>> = {
    post: 'post.%',
    publication: 'publication.%',
    comment: 'post_comment.%',
    approval: 'publication.approval%',
    channel: 'channel.%',
}

const activityColumns = `
    e."id" as id,
    e."actor_id" as actorId,
    a."display_name" as actorName,
    e."action" as action,
    e."entity_type" as entityType,
    e."entity_id" as entityId,
    e."metadata_json" as metadataJson,
    e."created_at" as createdAt,
    e."via_kind" as viaKind,
    e."via_name" as viaName`

export function createProjectActivityStore(
    database: DatabaseHandle,
    options: ProjectActivityStoreOptions
) {
    const sql = database.sql

    // One statement per combination of filters, so each keeps its own plan.
    function listStatement(filters: { person: boolean; kind: boolean; after: boolean }) {
        return sql.statement<
            ActivityRow,
            [projectId: string, limit: number, personUserId: string, pattern: string, after: string]
        >(
            `select ${activityColumns}
               from "audit_events" e
               left join "actors" a on a."project_id" = e."project_id" and a."id" = e."actor_id"
              where e."project_id" = ?1 and e."workspace_id" is null
                ${
                    filters.person
                        ? `and e."actor_id" in (
                               select "id" from "actors"
                                where "project_id" = ?1 and "subject_id" = ?3
                           )`
                        : 'and cast(?3 as text) is not null'
                }
                ${filters.kind ? 'and e."action" like ?4' : 'and cast(?4 as text) is not null'}
                ${
                    filters.after
                        ? `and e."sequence" < (
                               select "sequence" from "audit_events"
                                where "project_id" = ?1 and "id" = ?5
                           )`
                        : 'and cast(?5 as text) is not null'
                }
              order by e."sequence" desc
              limit ?2`
        )
    }

    async function loadByIds<T extends { readonly id: string }>(
        table: string,
        columns: string,
        projectId: string,
        ids: readonly string[]
    ): Promise<Map<string, T>> {
        const byId = new Map<string, T>()
        const unique = [...new Set(ids)]
        for (let start = 0; start < unique.length; start += 100) {
            const chunk = unique.slice(start, start + 100)
            const placeholders = chunk.map((_, index) => `?${index + 2}`).join(', ')
            const rows = await sql
                .statement<T, [string, ...string[]]>(
                    `select ${columns} from ${table}
                  where "project_id" = ?1 and "id" in (${placeholders})`
                )
                .all(projectId, ...chunk)
            for (const row of rows) byId.set(row.id, row)
        }
        return byId
    }

    function parseMetadata(metadataJson: string | null): Readonly<Record<string, unknown>> {
        if (metadataJson === null) return {}
        try {
            const parsed: unknown = JSON.parse(metadataJson)
            return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
                ? (parsed as Record<string, unknown>)
                : {}
        } catch {
            return {}
        }
    }

    function metadataText(metadata: Readonly<Record<string, unknown>>, key: string): string | null {
        const value = metadata[key]
        return typeof value === 'string' && value.trim().length > 0 ? value : null
    }

    return {
        async listProjectActivity(
            input: ListProjectActivityInput
        ): Promise<ProjectActivityPage | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const actor = await options.loadActor(
                projectId,
                requireNonBlank(input.subjectId, 'subjectId')
            )
            if (actor === null) return null

            const limit = Math.min(
                Math.max(Math.trunc(input.limit ?? projectActivityDefaultLimit), 1),
                projectActivityMaximumLimit
            )
            const personUserId =
                input.personUserId === null || input.personUserId === undefined
                    ? null
                    : requireNonBlank(input.personUserId, 'personUserId')
            const pattern = input.kind ? kindPatterns[input.kind] : null

            const after = input.after ?? null
            // One row past the page says whether older entries exist.
            const found = await listStatement({
                person: personUserId !== null,
                kind: pattern !== null,
                after: after !== null,
            }).all(projectId, limit + 1, personUserId ?? '', pattern ?? '', after ?? '')
            const rows = found.slice(0, limit)

            const parsed = rows.map(row => ({ row, metadata: parseMetadata(row.metadataJson) }))

            const postIds: string[] = []
            const publicationIds: string[] = []
            for (const { row, metadata } of parsed) {
                const fromMetadataPost = metadataText(metadata, 'postId')
                const fromMetadataPublication = metadataText(metadata, 'publicationId')
                if (row.entityType === 'post') postIds.push(row.entityId)
                if (row.entityType === 'publication') publicationIds.push(row.entityId)
                if (fromMetadataPost !== null) postIds.push(fromMetadataPost)
                if (fromMetadataPublication !== null) publicationIds.push(fromMetadataPublication)
            }

            const posts = await loadByIds<{
                id: string
                title: string | null
                sourceContent: string
            }>('"posts"', '"id", "title", "source_content" as sourceContent', projectId, postIds)
            const publications = await loadByIds<{ id: string; postId: string; channelId: string }>(
                '"publications"',
                '"id", "post_id" as postId, "channel_id" as channelId',
                projectId,
                publicationIds
            )
            const channelIds: string[] = [...publications.values()].map(
                publication => publication.channelId
            )
            for (const { row, metadata } of parsed) {
                const channelId = metadataText(metadata, 'channelId')
                if (channelId !== null) channelIds.push(channelId)
                if (row.entityType === 'channel') channelIds.push(row.entityId)
            }
            const channels = await loadByIds<{ id: string; name: string }>(
                '"project_channel_contexts"',
                '"id", "name"',
                projectId,
                channelIds
            )

            const entries = parsed.map(({ row, metadata }) => {
                const publicationId =
                    row.entityType === 'publication'
                        ? row.entityId
                        : metadataText(metadata, 'publicationId')
                const publication =
                    publicationId !== null ? (publications.get(publicationId) ?? null) : null
                const postId =
                    row.entityType === 'post'
                        ? row.entityId
                        : (metadataText(metadata, 'postId') ?? publication?.postId ?? null)
                const post = postId !== null ? (posts.get(postId) ?? null) : null
                const channelId =
                    metadataText(metadata, 'channelId') ??
                    publication?.channelId ??
                    (row.entityType === 'channel' ? row.entityId : null)
                const channel = channelId !== null ? (channels.get(channelId) ?? null) : null
                return {
                    id: row.id,
                    actorId: row.actorId,
                    actorName: row.actorName?.trim() || row.actorId,
                    via: readActedThrough(row.viaKind, row.viaName),
                    action: row.action,
                    entityType: row.entityType,
                    entityId: row.entityId,
                    postId,
                    postTitle:
                        post === null
                            ? null
                            : post.title?.trim() ||
                              summarizeSourceExcerpt(parseSourceContent(post.sourceContent)) ||
                              null,
                    publicationId,
                    channelId,
                    channelName: channel?.name ?? null,
                    metadata,
                    createdAt: row.createdAt,
                }
            })
            return {
                entries,
                nextCursor: found.length > limit ? (rows.at(-1)?.id ?? null) : null,
            }
        },
    }
}
