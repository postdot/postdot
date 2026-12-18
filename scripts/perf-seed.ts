import type { ChannelProfileDefinition } from '../packages/core/src/channel-profile'
import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    type DatabaseHandle,
} from '../packages/db/src/client'
import { runMigrations } from '../packages/db/src/migrations'

/**
 * Deterministic scale seed for the server performance benchmark
 * (.autonomos/benchmarks/server-performance-2026-12-16.md).
 *
 * One workspace, one project, one human actor, eight channels, 50 tags,
 * 5,000 posts fanned out to 15,000 publications, 2,000 media assets, about
 * 6,000 inbox comments and a year of audit facts. Ids are zero-padded
 * sequential strings and every choice comes from a seeded PRNG, so two runs
 * on either engine insert byte-identical rows. Rows are written with direct
 * SQL in batched multi-row inserts inside one transaction; shapes mirror
 * what the stores write (source content, working drafts, target revisions,
 * audit facts) closely enough for every read path under measurement.
 */

export const PERF_PROJECT_ID = 'perf-project'
export const PERF_SUBJECT_ID = 'perf-user'
export const PERF_NOW = Date.UTC(2026, 11, 16, 12, 0, 0)
export const PERF_YEAR_MS = 365 * 86_400_000

export interface PerfSeedOptions {
    readonly posts?: number
    readonly channels?: number
    readonly tags?: number
    readonly media?: number
}

export interface PerfSeedResult {
    readonly projectId: string
    readonly subjectId: string
    readonly channelIds: readonly string[]
    readonly tagIds: readonly string[]
    /** A published publication with a target revision, for editor-state reads. */
    readonly editorPublicationId: string
    /** Calendar windows the measurement script reads. */
    readonly monthRange: { readonly from: number; readonly to: number }
    readonly weekRange: { readonly from: number; readonly to: number }
    readonly counts: {
        readonly posts: number
        readonly publications: number
        readonly tags: number
        readonly media: number
        readonly comments: number
        readonly auditEvents: number
    }
}

const profile: ChannelProfileDefinition = {
    id: 'perf-provider',
    version: 1,
    profileHash: 'sha256:perf-provider-profile-v1',
    schemaHash: 'sha256:perf-provider-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: { body: { type: 'string', minLength: 1 } },
        required: ['body'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'body', semantic: 'primary_text', path: '/body' }],
    capabilities: {
        revision: 'perf-provider-v1',
        textFields: [
            {
                bindingId: 'body',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: 1_000_000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'perf-provider', revision: 'v1' },
}

/** Small deterministic PRNG (mulberry32); the seed is the whole contract. */
export function mulberry32(seed: number): () => number {
    let state = seed >>> 0
    return () => {
        state = (state + 0x6d2b79f5) | 0
        let value = state
        value = Math.imul(value ^ (value >>> 15), value | 1)
        value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
        return ((value ^ (value >>> 14)) >>> 0) / 4294967296
    }
}

export function pad(index: number, width: number): string {
    return String(index).padStart(width, '0')
}

/** UUID-shaped deterministic id: production ids are random UUIDs, and id order must not correlate with creation order. */
export function perfId(rng: () => number): string {
    const hex = (count: number) =>
        Array.from({ length: count }, () => Math.floor(rng() * 16).toString(16)).join('')
    return `${hex(8)}-${hex(4)}-4${hex(3)}-a${hex(3)}-${hex(12)}`
}

/** Multi-row inserts in chunks of 50 rows, inside the caller's transaction. */
export async function insertMany(
    database: DatabaseHandle,
    table: string,
    columns: readonly string[],
    rows: readonly (string | number | null)[][]
): Promise<void> {
    const chunkSize = 50
    for (let start = 0; start < rows.length; start += chunkSize) {
        const chunk = rows.slice(start, start + chunkSize)
        const params: (string | number | null)[] = []
        const tuples = chunk.map(row => {
            const marks = row.map(value => {
                params.push(value)
                return `?${params.length}`
            })
            return `(${marks.join(', ')})`
        })
        await database.sql
            .statement(`insert into "${table}" (${columns.join(', ')}) values ${tuples.join(', ')}`)
            .run(...params)
    }
}

export type Row = (string | number | null)[]

export const words = [
    'harbor',
    'garden',
    'market',
    'letter',
    'window',
    'bridge',
    'orchard',
    'signal',
    'village',
    'paper',
    'river',
    'summit',
    'meadow',
    'lantern',
    'cottage',
    'voyage',
] as const

export function textFor(rng: () => number, index: number): string {
    const first = words[Math.floor(rng() * words.length)]!
    const second = words[Math.floor(rng() * words.length)]!
    return `Field notes ${index}: the ${first} by the ${second} kept a steady record through the season, with careful counts of every arrival and departure.`
}

export async function seedPerformanceDatabase(
    database: DatabaseHandle,
    options: PerfSeedOptions = {}
): Promise<PerfSeedResult> {
    const postCount = options.posts ?? 5000
    const channelCount = options.channels ?? 8
    const tagCount = options.tags ?? 50
    const mediaCount = options.media ?? 2000
    const rng = mulberry32(0x5eed_2026)
    const workspaceId = 'perf-workspace'
    const actorId = 'perf-actor'
    const workspaceActorId = 'perf-workspace-actor'
    const start = PERF_NOW - PERF_YEAR_MS
    const channelIds = Array.from({ length: channelCount }, (_, i) => `perf-channel-${pad(i, 2)}`)
    const profileVersionIds = channelIds.map((_, i) => `perf-profile-${pad(i, 2)}`)
    const tagIds = Array.from({ length: tagCount }, (_, i) => `perf-tag-${pad(i, 2)}`)
    const deliveryModes = ['manual', 'automatic'] as const

    return database.sql.transaction(async () => {
        await insertMany(
            database,
            'organization',
            ['id', 'name', 'slug', 'created_at'],
            [[workspaceId, workspaceId, workspaceId, start]]
        )
        await insertMany(
            database,
            'workspaces',
            ['id', 'organization_id', 'name', 'slug', 'is_default', 'created_at', 'updated_at'],
            [[workspaceId, workspaceId, workspaceId, workspaceId, 1, start, start]]
        )
        await insertMany(
            database,
            'projects',
            ['id', 'name', 'time_zone', 'workspace_id', 'created_at', 'updated_at'],
            [[PERF_PROJECT_ID, 'Perf Project', 'UTC', workspaceId, start, start]]
        )
        await insertMany(
            database,
            'user',
            ['id', 'name', 'email', 'email_verified', 'created_at', 'updated_at'],
            [[PERF_SUBJECT_ID, 'Perf User', 'perf@example.invalid', 0, start, start]]
        )
        await insertMany(
            database,
            'instance_memberships',
            ['id', 'user_id', 'role', 'state', 'created_at', 'updated_at'],
            [
                [
                    `instance-membership:${PERF_SUBJECT_ID}`,
                    PERF_SUBJECT_ID,
                    'admin',
                    'enabled',
                    start,
                    start,
                ],
            ]
        )
        await insertMany(
            database,
            'member',
            ['id', 'organization_id', 'user_id', 'role', 'created_at'],
            [[`member:${PERF_SUBJECT_ID}`, workspaceId, PERF_SUBJECT_ID, 'owner', start]]
        )
        await insertMany(
            database,
            'project_user_grants',
            ['id', 'project_id', 'user_id', 'role', 'created_at', 'updated_at'],
            [[`grant:${PERF_SUBJECT_ID}`, PERF_PROJECT_ID, PERF_SUBJECT_ID, 'owner', start, start]]
        )
        await insertMany(
            database,
            'actors',
            [
                'id',
                'project_id',
                'workspace_id',
                'origin_actor_id',
                'kind',
                'subject_id',
                'display_name',
                'created_at',
                'updated_at',
            ],
            [
                [
                    actorId,
                    PERF_PROJECT_ID,
                    null,
                    null,
                    'human',
                    PERF_SUBJECT_ID,
                    'Perf User',
                    start,
                    start,
                ],
                [
                    workspaceActorId,
                    null,
                    workspaceId,
                    actorId,
                    'human',
                    PERF_SUBJECT_ID,
                    'Perf User',
                    start,
                    start,
                ],
            ]
        )
        await insertMany(
            database,
            'channels',
            [
                'id',
                'workspace_id',
                'name',
                'profile_version_id',
                'state',
                'archived_at',
                'revision',
                'created_at',
                'updated_at',
            ],
            channelIds.map((channelId, i) => [
                channelId,
                workspaceId,
                `Channel ${i + 1}`,
                profileVersionIds[i]!,
                'active',
                null,
                1,
                start,
                start,
            ])
        )
        await insertMany(
            database,
            'channel_profile_versions',
            [
                'id',
                'workspace_id',
                'channel_id',
                'profile_id',
                'version',
                'origin',
                'state',
                'revision',
                'profile_json',
                'profile_hash',
                'schema_hash',
                'created_by_actor_id',
                'created_at',
                'updated_at',
            ],
            channelIds.map((channelId, i) => [
                profileVersionIds[i]!,
                workspaceId,
                channelId,
                profile.id,
                profile.version,
                profile.origin,
                'active',
                1,
                JSON.stringify(profile),
                profile.profileHash,
                profile.schemaHash,
                workspaceActorId,
                start,
                start,
            ])
        )
        await insertMany(
            database,
            'project_channel_attachments',
            [
                'project_id',
                'channel_id',
                'workspace_id',
                'state',
                'origin',
                'attached_by_actor_id',
                'attached_at',
                'detached_at',
                'revision',
            ],
            channelIds.map(channelId => [
                PERF_PROJECT_ID,
                channelId,
                workspaceId,
                'active',
                'explicit',
                workspaceActorId,
                start,
                null,
                1,
            ])
        )
        await insertMany(
            database,
            'channel_managers',
            ['channel_id', 'project_id', 'workspace_id'],
            channelIds.map(channelId => [channelId, PERF_PROJECT_ID, workspaceId])
        )
        // project_channel_profiles rows are written by the attachment triggers.
        await insertMany(
            database,
            'project_tags',
            [
                'id',
                'project_id',
                'name',
                'normalized_name',
                'state',
                'archived_at',
                'created_at',
                'updated_at',
            ],
            tagIds.map((tagId, i) => [
                tagId,
                PERF_PROJECT_ID,
                `Tag ${pad(i, 2)}`,
                `tag ${pad(i, 2)}`,
                'active',
                null,
                start,
                start,
            ])
        )

        const postRows: Row[] = []
        const postCreated: number[] = []
        const postIds: string[] = []
        for (let i = 0; i < postCount; i += 1) {
            const created =
                start + Math.floor(((i + rng()) / postCount) * (PERF_YEAR_MS - 30 * 86_400_000))
            postCreated.push(created)
            const postId = perfId(rng)
            postIds.push(postId)
            const text = textFor(rng, i)
            const trashed = rng() < 0.01
            postRows.push([
                postId,
                PERF_PROJECT_ID,
                `Post ${pad(i, 6)}`,
                JSON.stringify({
                    headline: `Post ${pad(i, 6)}`,
                    body: { text, format: 'plain_text' },
                    media: [],
                }),
                1,
                actorId,
                created,
                created + Math.floor(rng() * 3_600_000),
                trashed ? created + 86_400_000 : null,
                trashed ? actorId : null,
            ])
        }
        await insertMany(
            database,
            'posts',
            [
                'id',
                'project_id',
                'title',
                'source_content',
                'source_revision',
                'created_by_actor_id',
                'created_at',
                'updated_at',
                'deleted_at',
                'deleted_by_actor_id',
            ],
            postRows
        )

        const publicationRows: Row[] = []
        const draftRows: Row[] = []
        const revisionRows: Row[] = []
        const publicationTagRows: Row[] = []
        const jobRows: Row[] = []
        const auditRows: Row[] = []
        const commentRows: Row[] = []
        const replyRows: Row[] = []
        let editorPublicationId: string | null = null
        let publicationIndex = 0
        const stateFor = (ageDays: number, roll: number): string => {
            if (ageDays > 45) {
                if (roll < 0.62) return 'published'
                if (roll < 0.7) return 'cancelled'
                if (roll < 0.78) return 'draft'
                if (roll < 0.85) return 'scheduled'
                if (roll < 0.9) return 'ready'
                if (roll < 0.95) return 'failed'
                return 'ambiguous'
            }
            if (roll < 0.2) return 'published'
            if (roll < 0.28) return 'cancelled'
            if (roll < 0.48) return 'draft'
            if (roll < 0.83) return 'scheduled'
            if (roll < 0.93) return 'ready'
            if (roll < 0.97) return 'failed'
            return 'publishing'
        }
        for (let i = 0; i < postCount; i += 1) {
            const created = postCreated[i]!
            const ageDays = (PERF_NOW - created) / 86_400_000
            const channelSlots = [i % channelCount, (i + 3) % channelCount, (i + 5) % channelCount]
            const postBody = textFor(rng, i)
            for (const slot of channelSlots) {
                const publicationId = perfId(rng)
                publicationIndex += 1
                const state = stateFor(ageDays, rng())
                const deliveryMode = deliveryModes[Math.floor(rng() * 2)]!
                const planned = created + 3_600_000 + Math.floor(rng() * 72 * 3_600_000)
                const hasSchedule =
                    state === 'scheduled' || state === 'ready' || state === 'publishing'
                // Scheduled work clusters around "now" (some of it future-dated), like a live queue.
                const scheduledAt =
                    state === 'scheduled'
                        ? PERF_NOW - 20 * 86_400_000 + Math.floor(rng() * 35 * 86_400_000)
                        : hasSchedule
                          ? planned
                          : rng() < 0.7
                            ? planned
                            : null
                const publishedAt = state === 'published' ? planned + 300_000 : null
                const updated = created + Math.floor(rng() * 7_200_000)
                const withRevision = state !== 'draft' && state !== 'cancelled'
                const revisionId = withRevision ? perfId(rng) : null
                const channelId = channelIds[slot]!
                const profileVersionId = profileVersionIds[slot]!
                publicationRows.push([
                    publicationId,
                    PERF_PROJECT_ID,
                    postIds[i]!,
                    channelId,
                    revisionId,
                    deliveryMode,
                    rng() < 0.08 ? 'review_required' : 'compatible',
                    state,
                    scheduledAt,
                    publishedAt,
                    null,
                    state === 'published' ? `https://example.invalid/${publicationId}` : null,
                    state === 'failed' || state === 'ambiguous'
                        ? 'provider rejected the request'
                        : null,
                    actorId,
                    scheduledAt === null ? null : actorId,
                    actorId,
                    state === 'published' ? actorId : null,
                    profileVersionId,
                    '[]',
                    created,
                    updated,
                ])
                const contentJson = JSON.stringify({ body: postBody })
                draftRows.push([
                    `perf-draft-${pad(publicationIndex, 6)}`,
                    PERF_PROJECT_ID,
                    publicationId,
                    profileVersionId,
                    1,
                    JSON.stringify({ body: { text: postBody, format: 'plain_text' }, media: [] }),
                    contentJson,
                    rng() < 0.08 ? 'review_required' : 'compatible',
                    '[]',
                    null,
                    1,
                    actorId,
                    created,
                    updated + Math.floor(rng() * 3_600_000),
                ])
                if (revisionId !== null) {
                    revisionRows.push([
                        revisionId,
                        PERF_PROJECT_ID,
                        publicationId,
                        1,
                        profileVersionId,
                        1,
                        deliveryMode,
                        0,
                        contentJson,
                        `sha256:content-${publicationIndex}`,
                        'sha256:perf-provider-profile-v1',
                        'sha256:perf-provider-schema-v1',
                        '[]',
                        actorId,
                        created + 60_000,
                    ])
                }
                const tagRoll = rng()
                const tagTotal = tagRoll < 0.3 ? 0 : tagRoll < 0.75 ? 1 : tagRoll < 0.93 ? 2 : 3
                const chosenTags = new Set<number>()
                while (chosenTags.size < tagTotal) chosenTags.add(Math.floor(rng() * tagCount))
                for (const tagIndex of chosenTags) {
                    publicationTagRows.push([
                        PERF_PROJECT_ID,
                        publicationId,
                        tagIds[tagIndex]!,
                        created,
                    ])
                }
                const auditMeta = JSON.stringify({ channelId, deliveryMode })
                auditRows.push([
                    `perf-audit-${pad(auditRows.length, 7)}`,
                    PERF_PROJECT_ID,
                    null,
                    actorId,
                    'publication.created',
                    'publication',
                    publicationId,
                    auditMeta,
                    1,
                    null,
                    null,
                    created,
                ])
                if (state === 'published' || state === 'failed' || state === 'ambiguous') {
                    const action =
                        state === 'published'
                            ? 'publication.published'
                            : state === 'failed'
                              ? 'publication.execution.failed'
                              : 'publication.execution.ambiguous'
                    auditRows.push([
                        `perf-audit-${pad(auditRows.length, 7)}`,
                        PERF_PROJECT_ID,
                        null,
                        actorId,
                        action,
                        'publication',
                        publicationId,
                        auditMeta,
                        1,
                        null,
                        null,
                        planned + 600_000,
                    ])
                    auditRows.push([
                        `perf-audit-${pad(auditRows.length, 7)}`,
                        PERF_PROJECT_ID,
                        null,
                        actorId,
                        'publication.execution.claimed',
                        'publication',
                        publicationId,
                        JSON.stringify({
                            channelId,
                            deliveryMode,
                            jobId: `perf-job-${publicationId}`,
                            runAt: planned,
                        }),
                        1,
                        null,
                        null,
                        planned + 300_000,
                    ])
                }
                if (state === 'scheduled' || state === 'ready' || state === 'publishing') {
                    jobRows.push([
                        `perf-job-${publicationId}`,
                        PERF_PROJECT_ID,
                        publicationId,
                        'pending',
                        scheduledAt,
                        0,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        null,
                        created,
                        created,
                    ])
                }
                if (editorPublicationId === null && state === 'published' && revisionId !== null) {
                    editorPublicationId = publicationId
                }
                if (state === 'published' && rng() < 0.55) {
                    const commentTotal = rng() < 0.7 ? 1 : 2
                    for (let c = 0; c < commentTotal; c += 1) {
                        const uri = `at://perf.example/${publicationId}/comment-${c}`
                        const commentedAt =
                            (publishedAt ?? planned) +
                            3_600_000 * (c + 1) +
                            Math.floor(rng() * 86_400_000)
                        commentRows.push([
                            PERF_PROJECT_ID,
                            publicationId,
                            uri,
                            null,
                            0,
                            `@reader-${pad(Math.floor(rng() * 400), 3)}.test`,
                            textFor(rng, publicationIndex),
                            commentedAt,
                            1,
                            null,
                            commentedAt,
                        ])
                        if (rng() < 0.3) {
                            replyRows.push([
                                `perf-reply-${pad(replyRows.length, 6)}`,
                                PERF_PROJECT_ID,
                                publicationId,
                                actorId,
                                uri,
                                uri,
                                'Thanks for reading.',
                                `perf-conn-${slot}`,
                                'perf-cred',
                                'perf-acct',
                                `perf-record-${replyRows.length}`,
                                rng() < 0.6 ? 'sent' : 'pending',
                                1,
                                null,
                                null,
                                null,
                                null,
                                null,
                                null,
                                commentedAt,
                                commentedAt,
                            ])
                        }
                    }
                }
            }
        }

        const mediaAssetRows: Row[] = []
        const mediaRepresentationRows: Row[] = []
        const mediaKinds = [
            { family: 'image', extension: 'jpg', contentType: 'image/jpeg', format: 'jpeg' },
            { family: 'video', extension: 'mp4', contentType: 'video/mp4', format: 'mp4' },
            { family: 'audio', extension: 'mp3', contentType: 'audio/mpeg', format: 'mp3' },
        ] as const
        for (let i = 0; i < mediaCount; i += 1) {
            const kind = mediaKinds[i % mediaKinds.length]!
            const created =
                start + Math.floor(((i + rng()) / Math.max(mediaCount, 1)) * PERF_YEAR_MS)
            const assetId = perfId(rng)
            mediaAssetRows.push([
                assetId,
                PERF_PROJECT_ID,
                `${kind.family}-${pad(i, 5)}.${kind.extension}`,
                rng() < 0.5 ? `Accessibility note ${i}` : null,
                'ready',
                null,
                null,
                null,
                null,
                null,
                actorId,
                created,
                created,
            ])
            mediaRepresentationRows.push([
                `${assetId}-original`,
                PERF_PROJECT_ID,
                assetId,
                'original',
                null,
                'ready',
                'local',
                `${assetId}/original`,
                kind.contentType,
                kind.contentType,
                kind.format,
                kind.family,
                10_000 + Math.floor(rng() * 4_990_000),
                pad(i + 1, 64).slice(-64),
                1200,
                800,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                null,
                created,
                created,
            ])
        }

        await insertMany(
            database,
            'publications',
            [
                'id',
                'project_id',
                'post_id',
                'channel_id',
                'target_revision_id',
                'delivery_mode',
                'review_state',
                'state',
                'scheduled_at',
                'published_at',
                'external_id',
                'external_url',
                'error_message',
                'created_by_actor_id',
                'scheduled_by_actor_id',
                'state_changed_by_actor_id',
                'published_by_actor_id',
                'last_assessed_profile_version_id',
                'profile_assessment_issues_json',
                'created_at',
                'updated_at',
            ],
            publicationRows
        )
        await insertMany(
            database,
            'publication_working_drafts',
            [
                'id',
                'project_id',
                'publication_id',
                'profile_version_id',
                'source_revision',
                'base_source_content',
                'content_json',
                'review_state',
                'validation_issues_json',
                'last_assessed_profile_version_id',
                'revision',
                'updated_by_actor_id',
                'created_at',
                'updated_at',
            ],
            draftRows
        )
        await insertMany(
            database,
            'publication_target_revisions',
            [
                'id',
                'project_id',
                'publication_id',
                'sequence',
                'profile_version_id',
                'source_revision',
                'delivery_mode',
                'media_reference_count',
                'content_json',
                'content_hash',
                'profile_hash',
                'schema_hash',
                'validation_issues_json',
                'created_by_actor_id',
                'created_at',
            ],
            revisionRows
        )
        await insertMany(
            database,
            'publication_tags',
            ['project_id', 'publication_id', 'tag_id', 'created_at'],
            publicationTagRows
        )
        await insertMany(
            database,
            'jobs',
            [
                'id',
                'project_id',
                'publication_id',
                'state',
                'run_at',
                'attempts',
                'claim_token',
                'claimed_by_actor_id',
                'claimed_at',
                'lease_expires_at',
                'effect_started_at',
                'started_at',
                'completed_at',
                'error_message',
                'created_at',
                'updated_at',
            ],
            jobRows
        )
        await insertMany(
            database,
            'audit_events',
            [
                'id',
                'project_id',
                'workspace_id',
                'actor_id',
                'action',
                'entity_type',
                'entity_id',
                'metadata_json',
                'event_version',
                'correlation_id',
                'causation_id',
                'created_at',
            ],
            auditRows
        )
        await insertMany(
            database,
            'project_inbox_comments',
            [
                'project_id',
                'publication_id',
                'comment_uri',
                'parent_uri',
                'depth',
                'author_handle',
                'body',
                'published_at',
                'can_reply',
                'external_url',
                'fetched_at',
            ],
            commentRows
        )
        await insertMany(
            database,
            'publication_comment_replies',
            [
                'id',
                'project_id',
                'publication_id',
                'actor_id',
                'root_uri',
                'parent_uri',
                'text',
                'connection_id',
                'credential_id',
                'account_id',
                'record_key',
                'state',
                'attempts',
                'claim_token',
                'lease_expires_at',
                'effect_started_at',
                'external_id',
                'external_url',
                'last_error',
                'created_at',
                'updated_at',
            ],
            replyRows
        )
        await insertMany(
            database,
            'media_assets',
            [
                'id',
                'project_id',
                'original_filename',
                'default_accessibility_text',
                'state',
                'archived_at',
                'deletion_requested_at',
                'deleted_at',
                'failure_code',
                'failure_message',
                'created_by_actor_id',
                'created_at',
                'updated_at',
            ],
            mediaAssetRows
        )
        await insertMany(
            database,
            'media_representations',
            [
                'id',
                'project_id',
                'asset_id',
                'kind',
                'source_representation_id',
                'state',
                'store_id',
                'object_key',
                'declared_content_type',
                'detected_content_type',
                'detected_format',
                'family',
                'byte_size',
                'sha256',
                'width',
                'height',
                'duration_ms',
                'page_count',
                'is_animated',
                'processor_id',
                'processor_version',
                'recipe_json',
                'failure_code',
                'failure_message',
                'created_at',
                'updated_at',
            ],
            mediaRepresentationRows
        )

        if (editorPublicationId === null)
            throw new Error('perf seed produced no published publication')
        const monthStart = Date.UTC(2026, 10, 1)
        return {
            projectId: PERF_PROJECT_ID,
            subjectId: PERF_SUBJECT_ID,
            channelIds,
            tagIds,
            editorPublicationId,
            monthRange: { from: monthStart, to: monthStart + 30 * 86_400_000 },
            weekRange: { from: PERF_NOW - 7 * 86_400_000, to: PERF_NOW },
            counts: {
                posts: postCount,
                publications: publicationRows.length,
                tags: tagCount,
                media: mediaCount,
                comments: commentRows.length,
                auditEvents: auditRows.length,
            },
        }
    })
}

function flagValue(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name)
    return index === -1 ? undefined : args[index + 1]
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const sqlitePath = flagValue(args, '--sqlite')
    const postgresUrl = flagValue(args, '--postgres-url')
    if ((sqlitePath === undefined) === (postgresUrl === undefined)) {
        throw new Error('usage: perf-seed.ts (--sqlite <path> | --postgres-url <url>)')
    }
    const opened =
        sqlitePath !== undefined
            ? { kind: 'sqlite' as const, database: createDatabase(sqlitePath) }
            : { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl!) }
    const database: DatabaseHandle = opened.database
    try {
        const started = performance.now()
        await runMigrations(database)
        const result = await seedPerformanceDatabase(database)
        console.log(
            JSON.stringify(
                {
                    engine: database.sql.dialect,
                    seedMs: Math.round(performance.now() - started),
                    ...result,
                },
                null,
                2
            )
        )
    } finally {
        if (opened.kind === 'sqlite') closeDatabase(opened.database)
        else await closePostgresDatabase(opened.database)
    }
}
