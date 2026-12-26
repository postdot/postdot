import { createRequire } from 'node:module'

import { builtInChannelProfilePresets } from '../apps/api/src/modules/projects/channel-profile-presets'
import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    type DatabaseHandle,
} from '../packages/db/src/client'
import { runMigrations } from '../packages/db/src/migrations'
import { insertMany, mulberry32, pad, PERF_NOW, perfId, textFor, type Row } from './perf-seed'

/**
 * Deterministic scale seed for the release performance rerun (round 3,
 * branch perf/scale-08). One workspace, one project, one signed-in user,
 * twelve channels on real built-in profiles (the same resolver the dev demo
 * seeds through, via builtInChannelProfilePresets), 50 tags, 5,000 posts
 * over the 18 months past and 3 months ahead of the anchor, fanned out to
 * 15,000 publications in mixed states (published, scheduled, planned,
 * ready, failed, ambiguous, cancelled, drafts), thread posts with execution
 * revisions and confirmed thread messages, 2,000 media assets referenced
 * from post source content, inbox comments with replies, provider analytics
 * snapshots and 18 months of audit facts.
 *
 * Rows are written with direct SQL in batched multi-row inserts inside one
 * transaction, the way scripts/perf-seed.ts seeds round 2's benchmark; the
 * dev demo's HTTP seeding cannot reach this scale (one request per post).
 * Ids are zero-padded sequential strings or UUID-shaped from a seeded PRNG,
 * so two runs on either engine insert identical rows except the credential
 * password hash, whose scrypt salt is random by design.
 *
 * The seeded user can sign in over HTTP with SCALE_EMAIL / SCALE_PASSWORD,
 * which the API timing and Studio interaction scripts rely on.
 *
 * usage: perf-scale-seed.ts [--sqlite <path> | --postgres-url <url>] [--posts N | --large]
 * SQLite is the default engine; the path defaults to a file in the OS temp
 * directory. Pass --postgres-url to seed a local PostgreSQL instead.
 */

export const SCALE_NOW = PERF_NOW
export const SCALE_PROJECT_ID = 'scale-project'
export const SCALE_SUBJECT_ID = 'scale-user'
export const SCALE_EMAIL = 'scale@example.invalid'
export const SCALE_PASSWORD = 'scale-perf-password-2026'
export const SCALE_PAST_MS = 548 * 86_400_000 /* 18 months */
export const SCALE_AHEAD_MS = 92 * 86_400_000 /* 3 months */

// better-auth is a dependency of packages/auth, not of the root workspace, so
// the credential hash comes through a require anchored at that package.
const authRequire = createRequire(new URL('../packages/auth/package.json', import.meta.url))
const { hashPassword } = authRequire('better-auth/crypto') as {
    hashPassword: (password: string) => Promise<string>
}

/** Real built-in profiles, in channel order; the first is the manual desk. */
export const SCALE_CHANNEL_PROFILES = [
    'manual-message',
    'mastodon',
    'bluesky',
    'linkedin',
    'telegram',
    'misskey',
    'pixelfed',
    'reddit',
    'medium',
    'discord',
    'matrix',
    'wordpress',
] as const

/** Providers whose published publications carry thread continuations. */
const threadProviders = new Set(['mastodon', 'bluesky', 'misskey', 'threads'])

/** Providers whose published publications carry analytics snapshots. */
const analyticsProviders = new Set([
    'mastodon',
    'bluesky',
    'linkedin',
    'reddit',
    'medium',
    'wordpress',
    'discord',
])

export interface ScaleSeedOptions {
    readonly large?: boolean
    readonly posts?: number
    readonly tags?: number
    readonly media?: number
}

export interface ScaleSeedResult {
    readonly projectId: string
    readonly subjectId: string
    readonly email: string
    readonly password: string
    readonly channelIds: readonly string[]
    readonly tagIds: readonly string[]
    /** A published publication with a target revision, for editor-state reads. */
    readonly editorPublicationId: string
    /** Calendar windows the timing script reads. */
    readonly monthRange: { readonly from: number; readonly to: number }
    readonly weekRange: { readonly from: number; readonly to: number }
    readonly counts: {
        readonly posts: number
        readonly publications: number
        readonly tags: number
        readonly media: number
        readonly comments: number
        readonly threadMessages: number
        readonly analyticsSnapshots: number
        readonly auditEvents: number
    }
}

export async function seedScaleDatabase(
    database: DatabaseHandle,
    options: ScaleSeedOptions = {}
): Promise<ScaleSeedResult> {
    const large = options.large === true
    const postCount = large ? 20000 : (options.posts ?? 5000)
    const projects = Array.from({ length: large ? 20 : 1 }, (_, i) =>
        i === 0 ? SCALE_PROJECT_ID : `scale-project-${i}`
    )
    // Interleave projects so each has both historical and upcoming work.
    const projectFor = (i: number) =>
        projects[!large || i % 2 === 0 ? 0 : 1 + (Math.floor(i / 2) % 19)]!
    const channelProfiles = Array.from(
        { length: large ? 5 : 1 },
        () => SCALE_CHANNEL_PROFILES
    ).flat()
    const actorFor = (project: string) =>
        project === SCALE_PROJECT_ID ? 'scale-actor' : `actor-${project}`
    const tagFor = (project: string, tag: string) =>
        project === SCALE_PROJECT_ID ? tag : `${project}-${tag}`
    const tagCount = options.tags ?? 50
    const mediaCount = large ? 10000 : (options.media ?? 2000)
    const rng = mulberry32(0x5ca1e_2026)
    const workspaceId = 'scale-workspace'
    const actorId = 'scale-actor'
    const workspaceActorId = 'scale-workspace-actor'
    const start = SCALE_NOW - SCALE_PAST_MS
    const channelIds = channelProfiles.map((_, i) => `scale-channel-${pad(i, 2)}`)
    const profileVersionIds = channelIds.map((_, i) => `scale-profile-${pad(i, 2)}`)
    const tagIds = Array.from({ length: tagCount }, (_, i) => `scale-tag-${pad(i, 2)}`)
    const profiles = channelProfiles.map(profileId => {
        const preset = builtInChannelProfilePresets.find(candidate => candidate.id === profileId)
        if (preset === undefined) throw new Error(`No built-in profile preset ${profileId}`)
        return preset.profile
    })
    const passwordHash = await hashPassword(SCALE_PASSWORD)

    // Media asset ids are drawn first so post source content can reference them.
    const assetIds = Array.from({ length: mediaCount }, () => perfId(rng))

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
            projects.map((id, i) => [
                id,
                i === 0 ? 'Scale Project' : `Project ${i}`,
                'UTC',
                workspaceId,
                start,
                start,
            ])
        )
        await insertMany(
            database,
            'user',
            ['id', 'name', 'email', 'email_verified', 'created_at', 'updated_at'],
            [[SCALE_SUBJECT_ID, 'Scale User', SCALE_EMAIL, 1, start, start]]
        )
        await insertMany(
            database,
            'account',
            ['id', 'account_id', 'provider_id', 'user_id', 'password', 'created_at', 'updated_at'],
            [
                [
                    'scale-account-credential',
                    SCALE_SUBJECT_ID,
                    'credential',
                    SCALE_SUBJECT_ID,
                    passwordHash,
                    start,
                    start,
                ],
            ]
        )
        await insertMany(
            database,
            'instance_memberships',
            ['id', 'user_id', 'role', 'state', 'created_at', 'updated_at'],
            [
                [
                    `instance-membership:${SCALE_SUBJECT_ID}`,
                    SCALE_SUBJECT_ID,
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
            [[`member:${SCALE_SUBJECT_ID}`, workspaceId, SCALE_SUBJECT_ID, 'owner', start]]
        )
        await insertMany(
            database,
            'project_user_grants',
            ['id', 'project_id', 'user_id', 'role', 'created_at', 'updated_at'],
            projects.map(id => [
                `grant:${SCALE_SUBJECT_ID}:${id}`,
                id,
                SCALE_SUBJECT_ID,
                'owner',
                start,
                start,
            ])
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
                ...projects.map(id => [
                    actorFor(id),
                    id,
                    null,
                    null,
                    'human',
                    SCALE_SUBJECT_ID,
                    'Scale User',
                    start,
                    start,
                ]),
                [
                    workspaceActorId,
                    null,
                    workspaceId,
                    actorId,
                    'human',
                    SCALE_SUBJECT_ID,
                    'Scale User',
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
                'execution_mode',
                'created_at',
                'updated_at',
            ],
            channelIds.map((channelId, i) => [
                channelId,
                workspaceId,
                `${channelProfiles[i]} desk${large ? i : ''}`,
                profileVersionIds[i]!,
                'active',
                null,
                1,
                channelProfiles[i] === 'manual-message' ? 'manual' : 'automatic',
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
                profiles[i]!.id,
                profiles[i]!.version,
                profiles[i]!.origin,
                'active',
                1,
                JSON.stringify(profiles[i]),
                profiles[i]!.profileHash,
                profiles[i]!.schemaHash,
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
            projects.flatMap(id =>
                channelIds.map(channelId => [
                    id,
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
        )
        await insertMany(
            database,
            'channel_managers',
            ['channel_id', 'project_id', 'workspace_id'],
            channelIds.map(channelId => [channelId, SCALE_PROJECT_ID, workspaceId])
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
            projects.flatMap(id =>
                tagIds.map((tagId, i) => [
                    tagFor(id, tagId),
                    id,
                    `Tag ${pad(i, 2)}`,
                    `tag ${pad(i, 2)}`,
                    'active',
                    null,
                    start,
                    start,
                ])
            )
        )

        const postRows: Row[] = []
        const postCreated: number[] = []
        const postIds: string[] = []
        for (let i = 0; i < postCount; i += 1) {
            // Posts are created over the 18 months past; their publications
            // carry the schedule into the 3 months ahead.
            const created =
                start + Math.floor(((i + rng()) / postCount) * (SCALE_PAST_MS - 3_600_000))
            postCreated.push(created)
            const postId = perfId(rng)
            postIds.push(postId)
            const text = textFor(rng, i)
            const mediaRoll = rng()
            const media =
                mediaRoll < 0.3
                    ? [
                          {
                              assetId:
                                  assetIds[
                                      large ? i % mediaCount : Math.floor(rng() * mediaCount)
                                  ]!,
                              accessibilityText: `Cover card for post ${i}`,
                          },
                      ]
                    : mediaRoll < 0.36
                      ? [
                            {
                                assetId:
                                    assetIds[
                                        large ? i % mediaCount : Math.floor(rng() * mediaCount)
                                    ]!,
                                accessibilityText: `Cover card for post ${i}`,
                            },
                            {
                                assetId:
                                    assetIds[
                                        large ? i % mediaCount : Math.floor(rng() * mediaCount)
                                    ]!,
                                accessibilityText: `Second image for post ${i}`,
                            },
                        ]
                      : []
            postRows.push([
                postId,
                projectFor(i),
                `Post ${pad(i, 6)}`,
                JSON.stringify({
                    headline: `Post ${pad(i, 6)}`,
                    body: { text, format: 'plain_text' },
                    media,
                }),
                1,
                actorFor(projectFor(i)),
                created,
                created + Math.floor(rng() * 3_600_000),
                null,
                null,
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
        const executionRevisionRows: Row[] = []
        const threadMessageRows: Row[] = []
        const auditRows: Row[] = []
        const commentRows: Row[] = []
        const replyRows: Row[] = []
        const analyticsRows: Row[] = []
        let editorPublicationId: string | null = null
        let publicationIndex = 0
        const channelCount = channelIds.length
        const futureBoundary = SCALE_NOW + SCALE_AHEAD_MS

        // State mix by where the scheduled time falls relative to the anchor.
        const stateFor = (scheduledAt: number | null, roll: number): string => {
            if (scheduledAt === null) return 'draft'
            if (scheduledAt < SCALE_NOW - 45 * 86_400_000) {
                if (roll < (large ? 0.88 : 0.72)) return 'published'
                if (roll < (large ? 0.94 : 0.81)) return 'failed'
                if (roll < (large ? 0.96 : 0.9)) return 'cancelled'
                if (roll < (large ? 0.98 : 0.94)) return 'ambiguous'
                return 'draft'
            }
            if (scheduledAt < SCALE_NOW) {
                if (roll < 0.4) return 'published'
                if (roll < 0.48) return 'failed'
                if (roll < 0.66) return 'scheduled'
                if (roll < 0.74) return 'ready'
                if (roll < 0.8) return 'planned'
                if (roll < 0.88) return 'cancelled'
                return 'draft'
            }
            if (roll < 0.42) return 'scheduled'
            if (roll < 0.7) return 'planned'
            if (roll < 0.78) return 'ready'
            return 'draft'
        }

        for (let i = 0; i < postCount; i += 1) {
            const created = postCreated[i]!
            const channelSlots = [
                i % channelCount,
                (i + 5) % channelCount,
                (i + 7) % channelCount,
            ].slice(0, large ? 2 : 3)
            const postBody = textFor(rng, i)
            for (const slot of channelSlots) {
                const publicationId = perfId(rng)
                publicationIndex += 1
                const channelId = channelIds[slot]!
                const profileVersionId = profileVersionIds[slot]!
                const profileId = channelProfiles[slot]!
                const deliveryMode =
                    profileId === 'manual-message' ? 'manual' : rng() < 0.3 ? 'manual' : 'automatic'
                // Drafts stay undated; every other state draws a scheduled time
                // between the post's creation and the ahead boundary.
                const dated = rng() > (large ? 0.01 : 0.18)
                const scheduledAt = dated
                    ? created + Math.floor(rng() * (futureBoundary - created))
                    : null
                const state = stateFor(scheduledAt, rng())
                const finalScheduledAt = state === 'draft' ? null : scheduledAt
                const needsRevision = state !== 'draft' && state !== 'cancelled'
                const revisionId = needsRevision ? perfId(rng) : null
                const publishedAt =
                    state === 'published' && finalScheduledAt !== null
                        ? finalScheduledAt + 300_000
                        : null
                const updated = created + Math.floor(rng() * 7_200_000)
                const reviewState = rng() < 0.08 ? 'review_required' : 'compatible'
                publicationRows.push([
                    publicationId,
                    projectFor(i),
                    postIds[i]!,
                    channelId,
                    revisionId,
                    deliveryMode,
                    reviewState,
                    state,
                    finalScheduledAt,
                    publishedAt,
                    null,
                    state === 'published' ? `https://example.invalid/${publicationId}` : null,
                    state === 'failed' || state === 'ambiguous'
                        ? 'provider rejected the request'
                        : null,
                    actorFor(projectFor(i)),
                    finalScheduledAt === null ? null : actorFor(projectFor(i)),
                    actorFor(projectFor(i)),
                    state === 'published' ? actorFor(projectFor(i)) : null,
                    profileVersionId,
                    '[]',
                    created,
                    updated,
                ])
                const contentJson = JSON.stringify({ body: postBody })
                draftRows.push([
                    `scale-draft-${pad(publicationIndex, 6)}`,
                    projectFor(i),
                    publicationId,
                    profileVersionId,
                    1,
                    JSON.stringify({
                        body: { text: postBody, format: 'plain_text' },
                        media: [],
                    }),
                    contentJson,
                    reviewState,
                    '[]',
                    null,
                    1,
                    actorFor(projectFor(i)),
                    created,
                    updated + Math.floor(rng() * 3_600_000),
                ])
                if (revisionId !== null) {
                    revisionRows.push([
                        revisionId,
                        projectFor(i),
                        publicationId,
                        1,
                        profileVersionId,
                        1,
                        deliveryMode,
                        0,
                        contentJson,
                        `sha256:content-${publicationIndex}`,
                        profiles[slot]!.profileHash,
                        profiles[slot]!.schemaHash,
                        '[]',
                        actorFor(projectFor(i)),
                        created + 60_000,
                    ])
                }
                const tagRoll = rng()
                const tagTotal = tagRoll < 0.3 ? 0 : tagRoll < 0.75 ? 1 : tagRoll < 0.93 ? 2 : 3
                const chosenTags = new Set<number>()
                while (chosenTags.size < tagTotal) chosenTags.add(Math.floor(rng() * tagCount))
                for (const tagIndex of chosenTags) {
                    publicationTagRows.push([
                        projectFor(i),
                        publicationId,
                        tagFor(projectFor(i), tagIds[tagIndex]!),
                        created,
                    ])
                }
                const auditMeta = JSON.stringify({ channelId, deliveryMode })
                auditRows.push([
                    `scale-audit-${pad(auditRows.length, 7)}`,
                    projectFor(i),
                    null,
                    actorFor(projectFor(i)),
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
                    const at = (publishedAt ?? finalScheduledAt ?? created) + 600_000
                    auditRows.push([
                        `scale-audit-${pad(auditRows.length, 7)}`,
                        projectFor(i),
                        null,
                        actorFor(projectFor(i)),
                        action,
                        'publication',
                        publicationId,
                        auditMeta,
                        1,
                        null,
                        null,
                        at,
                    ])
                    auditRows.push([
                        `scale-audit-${pad(auditRows.length, 7)}`,
                        projectFor(i),
                        null,
                        actorFor(projectFor(i)),
                        'publication.execution.claimed',
                        'publication',
                        publicationId,
                        JSON.stringify({
                            channelId,
                            deliveryMode,
                            jobId: `scale-job-${publicationId}`,
                            runAt: finalScheduledAt,
                        }),
                        1,
                        null,
                        null,
                        at - 300_000,
                    ])
                    if (state === 'published') {
                        auditRows.push([
                            `scale-audit-${pad(auditRows.length, 7)}`,
                            projectFor(i),
                            null,
                            actorFor(projectFor(i)),
                            'publication.execution.succeeded',
                            'publication',
                            publicationId,
                            auditMeta,
                            1,
                            null,
                            null,
                            at,
                        ])
                    }
                }
                if (large) auditRows.length = i + 1
                const runAt = finalScheduledAt ?? created
                if (state === 'scheduled' || state === 'ready' || state === 'publishing') {
                    jobRows.push([
                        `scale-job-${publicationId}`,
                        projectFor(i),
                        publicationId,
                        'pending',
                        runAt,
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
                // Thread posts: a published automatic publication on a
                // thread-capable provider keeps its succeeded job, execution
                // revision and confirmed continuation messages.
                const isThread =
                    state === 'published' &&
                    deliveryMode === 'automatic' &&
                    threadProviders.has(profileId) &&
                    rng() < 0.1
                if (isThread) {
                    const jobId = `scale-job-${publicationId}`
                    const completedAt = (publishedAt ?? runAt) + 600_000
                    const claimedAt = completedAt - 600_000
                    const startedAt = completedAt - 300_000
                    jobRows.push([
                        jobId,
                        projectFor(i),
                        publicationId,
                        'succeeded',
                        runAt,
                        1,
                        null,
                        actorFor(projectFor(i)),
                        claimedAt,
                        null,
                        startedAt,
                        startedAt,
                        completedAt,
                        null,
                        created,
                        completedAt,
                    ])
                    const executionRevisionId = perfId(rng)
                    executionRevisionRows.push([
                        executionRevisionId,
                        projectFor(i),
                        jobId,
                        publicationId,
                        revisionId,
                        profileVersionId,
                        'automatic',
                        0,
                        contentJson,
                        `sha256:content-${publicationIndex}`,
                        profiles[slot]!.profileHash,
                        profiles[slot]!.schemaHash,
                        completedAt - 300_000,
                        null,
                    ])
                    const messageCount = 2 + Math.floor(rng() * 3)
                    for (let position = 0; position < messageCount; position += 1) {
                        threadMessageRows.push([
                            projectFor(i),
                            executionRevisionId,
                            position,
                            'confirmed',
                            `scale-thread-${publicationIndex}-${position}`,
                            `https://example.invalid/${publicationId}/thread-${position}`,
                            null,
                            null,
                        ])
                    }
                }
                if (editorPublicationId === null && state === 'published' && revisionId !== null) {
                    editorPublicationId = publicationId
                }
                if (state === 'published' && rng() < 0.5) {
                    const commentTotal = large
                        ? Number(commentRows.length < 5000)
                        : rng() < 0.7
                          ? 1
                          : 2
                    for (let c = 0; c < commentTotal; c += 1) {
                        const uri = `at://scale.example/${publicationId}/comment-${c}`
                        const commentedAt =
                            (publishedAt ?? runAt) +
                            3_600_000 * (c + 1) +
                            Math.floor(rng() * 86_400_000)
                        commentRows.push([
                            projectFor(i),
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
                                `scale-reply-${pad(replyRows.length, 6)}`,
                                projectFor(i),
                                publicationId,
                                actorFor(projectFor(i)),
                                uri,
                                uri,
                                'Thanks for reading.',
                                `scale-conn-${slot}`,
                                'scale-cred',
                                'scale-acct',
                                `scale-record-${replyRows.length}`,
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
                // Analytics snapshots: provider metric observations fetched
                // after publication, the shape the performance screen reads.
                if (state === 'published' && analyticsProviders.has(profileId) && rng() < 0.5) {
                    const fetchedBase = (publishedAt ?? runAt) + 86_400_000
                    const fetches = rng() < 0.5 ? 1 : 2
                    const metrics = [
                        { name: 'impressions', value: Math.floor(rng() * 10_000) },
                        { name: 'likes', value: Math.floor(rng() * 500) },
                        { name: 'replies', value: Math.floor(rng() * 100) },
                    ]
                    for (let f = 0; f < fetches; f += 1) {
                        const fetchedAt = fetchedBase + f * 7 * 86_400_000
                        for (const metric of metrics) {
                            analyticsRows.push([
                                perfId(rng),
                                projectFor(i),
                                profileId,
                                'content',
                                `scale-external-${publicationId}`,
                                null,
                                null,
                                'publication',
                                publicationId,
                                metric.name,
                                metric.value + f * Math.floor(rng() * 50),
                                'count',
                                'latest',
                                null,
                                null,
                                fetchedAt,
                                fetchedAt,
                                'measured',
                                'fresh',
                                'provider-api',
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
                start + Math.floor(((i + rng()) / Math.max(mediaCount, 1)) * SCALE_PAST_MS)
            const assetId = assetIds[i]!
            mediaAssetRows.push([
                assetId,
                projectFor(i),
                `${kind.family}-${pad(i, 5)}.${kind.extension}`,
                rng() < 0.5 ? `Accessibility note ${i}` : null,
                'ready',
                null,
                null,
                null,
                null,
                null,
                actorFor(projectFor(i)),
                created,
                created,
            ])
            mediaRepresentationRows.push([
                `${assetId}-original`,
                projectFor(i),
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
            'publication_execution_revisions',
            [
                'id',
                'project_id',
                'job_id',
                'publication_id',
                'target_revision_id',
                'profile_version_id',
                'delivery_mode',
                'media_reference_count',
                'content_json',
                'content_hash',
                'profile_hash',
                'schema_hash',
                'created_at',
                'destination_snapshot_json',
            ],
            executionRevisionRows
        )
        await insertMany(
            database,
            'publication_thread_messages',
            [
                'project_id',
                'execution_revision_id',
                'position',
                'state',
                'external_id',
                'external_url',
                'external_cid',
                'error_message',
            ],
            threadMessageRows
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
            'provider_analytics_observations',
            [
                'id',
                'project_id',
                'provider',
                'subject_type',
                'provider_subject_id',
                'provider_subject_label',
                'provider_content_revision_id',
                'postdot_entity_type',
                'postdot_entity_id',
                'metric_name',
                'value',
                'unit',
                'aggregation',
                'reporting_period_start',
                'reporting_period_end',
                'observed_at',
                'fetched_at',
                'availability',
                'freshness',
                'provenance',
            ],
            analyticsRows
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
            throw new Error('scale seed produced no published publication')
        const monthStart = Date.UTC(2026, 10, 1)
        return {
            projectId: SCALE_PROJECT_ID,
            subjectId: SCALE_SUBJECT_ID,
            email: SCALE_EMAIL,
            password: SCALE_PASSWORD,
            channelIds,
            tagIds,
            editorPublicationId,
            monthRange: { from: monthStart, to: monthStart + 30 * 86_400_000 },
            weekRange: { from: SCALE_NOW - 7 * 86_400_000, to: SCALE_NOW },
            counts: {
                posts: postCount,
                publications: publicationRows.length,
                tags: tagCount * projects.length,
                media: mediaCount,
                comments: commentRows.length,
                threadMessages: threadMessageRows.length,
                analyticsSnapshots: analyticsRows.length,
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
    const posts = Number(flagValue(args, '--posts') ?? 5000)
    if (sqlitePath !== undefined && postgresUrl !== undefined) {
        throw new Error(
            'usage: perf-scale-seed.ts [--sqlite <path> | --postgres-url <url>] [--posts N | --large]'
        )
    }
    const opened =
        postgresUrl !== undefined
            ? { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl) }
            : {
                  kind: 'sqlite' as const,
                  database: createDatabase(
                      sqlitePath ?? `${process.env.TMPDIR ?? '/tmp'}/postdot-perf-scale.sqlite`
                  ),
              }
    const database: DatabaseHandle = opened.database
    try {
        const started = performance.now()
        await runMigrations(database)
        const result = await seedScaleDatabase(database, { posts, large: args.includes('--large') })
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
