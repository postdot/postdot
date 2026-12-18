import {
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    type Post,
    type ProjectTag,
    type Publication,
} from '@postdot/core'

import { CadenceConflictError, createChannelCadenceStore } from '../channel-cadence'
import { slotInstant } from '../channel-slots'
import type { DatabaseHandle } from '../client'
import type {
    CancelPublicationsInput,
    CreatedPost,
    CreatePostInput,
    ReschedulePublicationsInput,
} from '../manual-store'
import type {
    ListProjectTagsInput,
    ListPublicationTagsInput,
    ReplacePublicationTagsInput,
} from '../taxonomy-store'
import { toActor, toPublication } from './mappers'
import type { ProjectMemberApprovalPolicy } from './project-approval-policy'
import type { ActorRow, PublicationChannelRow, PublicationRow } from './rows'
import { publicationColumns } from './sql-fragments'

export interface BulkEditShift {
    readonly amount: number
    readonly unit: 'hours' | 'days'
}

export interface BulkEditPublicationsInput {
    readonly projectId: string
    readonly subjectId: string
    readonly postIds: readonly string[]
    readonly addTagIds?: readonly string[]
    readonly removeTagIds?: readonly string[]
    readonly addChannelIds?: readonly string[]
    readonly removeChannelIds?: readonly string[]
    readonly shift?: BulkEditShift
}

export type BulkEditRefusalCode =
    | 'published'
    | 'approval_required'
    | 'cadence_limit'
    | 'invalid_state'
    | 'not_found'

export interface BulkEditRefusal {
    readonly postId: string
    readonly code: BulkEditRefusalCode
}

export interface BulkEditPublicationsResult {
    readonly appliedPostIds: readonly string[]
    readonly refused: readonly BulkEditRefusal[]
}

interface AuditEventInsert {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface PublicationBulkEditStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly getPost: (projectId: string, postId: string, subjectId: string) => Promise<Post | null>
    readonly createPublicationsForPost: (
        input: CreatePostInput,
        post: Post
    ) => Promise<CreatedPost | null>
    readonly reschedulePublications: (
        input: ReschedulePublicationsInput
    ) => Promise<Publication[] | null>
    readonly cancelPublications: (input: CancelPublicationsInput) => Promise<Publication[] | null>
    readonly listProjectTags: (input: ListProjectTagsInput) => Promise<ProjectTag[] | null>
    readonly listPublicationTags: (input: ListPublicationTagsInput) => Promise<ProjectTag[] | null>
    readonly replacePublicationTags: (
        input: ReplacePublicationTagsInput
    ) => Promise<ProjectTag[] | null>
    readonly loadApprovalPolicy: (
        projectId: string,
        subjectId: string
    ) => Promise<ProjectMemberApprovalPolicy>
    readonly loadChannel: (
        projectId: string,
        channelId: string
    ) => Promise<PublicationChannelRow | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

const hourMs = 3_600_000

function zonedParts(at: number, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).formatToParts(at)
    const part = (name: string) => Number(parts.find(item => item.type === name)!.value)
    return {
        year: part('year'),
        month: part('month'),
        day: part('day'),
        hour: part('hour') % 24,
        minute: part('minute'),
    }
}

/**
 * One post's new time under a bulk shift: hours move the instant, days move
 * the civil time in the project zone (the same shape as the calendar's
 * "move by" dialog), so a shift across a DST change keeps the wall time and
 * every post keeps its spacing.
 */
function shiftedInstant(at: number, shift: BulkEditShift, timeZone: string): number | null {
    if (shift.unit === 'hours') return at + shift.amount * hourMs
    const parts = zonedParts(at, timeZone)
    const civil = new Date(Date.UTC(parts.year, parts.month - 1, parts.day))
    civil.setUTCDate(civil.getUTCDate() + shift.amount)
    const base = {
        year: civil.getUTCFullYear(),
        month: civil.getUTCMonth() + 1,
        day: civil.getUTCDate(),
        hour: parts.hour,
        minute: parts.minute,
    }
    // A wall time inside a spring-forward gap has no instant; the next valid
    // civil hour is the closest honest landing.
    const direct = slotInstant(base, timeZone)
    if (direct !== null) return direct
    const rolled = new Date(
        Date.UTC(base.year, base.month - 1, base.day, base.hour + 1, base.minute)
    )
    return slotInstant(
        {
            year: rolled.getUTCFullYear(),
            month: rolled.getUTCMonth() + 1,
            day: rolled.getUTCDate(),
            hour: rolled.getUTCHours(),
            minute: rolled.getUTCMinutes(),
        },
        timeZone
    )
}

function refusalCode(error: unknown): BulkEditRefusalCode | null {
    if (error instanceof CadenceConflictError) return 'cadence_limit'
    if (error instanceof DomainInvariantError) {
        if (error.code === 'approval_required') return 'approval_required'
        if (error.code === 'invalid_time' || error.code === 'invalid_transition')
            return 'invalid_state'
    }
    return null
}

/**
 * Bulk edit, one API call: tags add/remove, channel add/remove and a time
 * shift across the selected posts. Each post is validated before anything on
 * it changes (published work, the approval gate, channel cadence), then
 * applied through the same sub-stores the single-post paths use, so it lands
 * atomically per post; a post that cannot take the change is refused with
 * its reason and the rest still apply.
 */
export function createPublicationBulkEditStore(
    database: DatabaseHandle,
    options: PublicationBulkEditStoreOptions
) {
    const sql = database.sql
    const cadence = createChannelCadenceStore(database)
    const loadPostPublicationsStatement = sql.statement<PublicationRow, [string, string]>(`
        select ${publicationColumns}
        from publications
        where publications.project_id = ?1 and publications.post_id = ?2
        order by publications.created_at, publications.id
    `)
    const loadProjectTimeZoneStatement = sql.statement<{ readonly timeZone: string }, [string]>(`
        select time_zone as timeZone from projects where id = ?1
    `)

    return {
        async bulkEditPublications(
            input: BulkEditPublicationsInput
        ): Promise<BulkEditPublicationsResult | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const actorRow = await options.loadActor(projectId, subjectId)
            if (actorRow === null) return null
            const actor = toActor(actorRow)
            const timestamp = requireTimestamp(options.now(), 'now')

            const postIds = input.postIds.map(id => requireNonBlank(id, 'postId'))
            if (postIds.length === 0 || new Set(postIds).size !== postIds.length)
                throw new DomainInvariantError('invalid_input', 'postIds must not repeat')
            const addTagIds = [...new Set(input.addTagIds ?? [])]
            const removeTagIds = [...new Set(input.removeTagIds ?? [])]
            const addChannelIds = [...new Set(input.addChannelIds ?? [])]
            const removeChannelIds = [...new Set(input.removeChannelIds ?? [])]
            if (
                addTagIds.some(id => removeTagIds.includes(id)) ||
                addChannelIds.some(id => removeChannelIds.includes(id))
            )
                throw new DomainInvariantError(
                    'invalid_input',
                    'A tag or channel cannot be both added and removed'
                )
            if (
                input.shift !== undefined &&
                (!Number.isSafeInteger(input.shift.amount) ||
                    input.shift.amount === 0 ||
                    Math.abs(input.shift.amount) > 3660)
            )
                throw new DomainInvariantError('invalid_input', 'Shift amount is out of range')
            if (
                addTagIds.length === 0 &&
                removeTagIds.length === 0 &&
                addChannelIds.length === 0 &&
                removeChannelIds.length === 0 &&
                input.shift === undefined
            )
                throw new DomainInvariantError('invalid_input', 'Nothing to change')

            // Tags being added must be assignable tags of this project.
            if (addTagIds.length > 0) {
                const activeTagIds = new Set(
                    ((await options.listProjectTags({ projectId, subjectId })) ?? []).map(
                        tag => tag.id
                    )
                )
                if (addTagIds.some(id => !activeTagIds.has(id)))
                    throw new DomainInvariantError(
                        'invalid_input',
                        'Every added tag must belong to the project'
                    )
            }

            const timeZone = (await loadProjectTimeZoneStatement.get(projectId))?.timeZone ?? 'UTC'
            const appliedPostIds: string[] = []
            const refused: BulkEditRefusal[] = []

            for (const postId of postIds) {
                const post = await options.getPost(projectId, postId, subjectId)
                if (post === null) {
                    refused.push({ postId, code: 'not_found' })
                    continue
                }
                const live = (await loadPostPublicationsStatement.all(projectId, postId))
                    .map(row => toPublication(row))
                    .filter(publication => publication.state !== 'cancelled')
                if (live.length === 0) {
                    refused.push({ postId, code: 'invalid_state' })
                    continue
                }
                if (live.some(p => p.state === 'published' || p.state === 'publishing')) {
                    refused.push({ postId, code: 'published' })
                    continue
                }
                if (live.some(p => p.state === 'failed' || p.state === 'ambiguous')) {
                    refused.push({ postId, code: 'invalid_state' })
                    continue
                }

                const liveChannelIds = new Set(live.map(p => p.channelId))
                const channelsToAdd = addChannelIds.filter(id => !liveChannelIds.has(id))
                const publicationsToRemove = live.filter(p =>
                    removeChannelIds.includes(p.channelId)
                )
                const remainingCount =
                    live.length - publicationsToRemove.length + channelsToAdd.length
                if (remainingCount < 1) {
                    refused.push({ postId, code: 'invalid_state' })
                    continue
                }

                // Scheduled work added by a member who needs approval is refused
                // before anything on this post changes.
                const scheduledLive = live.filter(p => p.state === 'scheduled')
                const plannedLive = live.filter(p => p.state === 'planned')
                if (
                    channelsToAdd.length > 0 &&
                    scheduledLive.length > 0 &&
                    (await options.loadApprovalPolicy(projectId, subjectId)).requiresApproval
                ) {
                    refused.push({ postId, code: 'approval_required' })
                    continue
                }

                const channelRows = new Map<string, PublicationChannelRow>()
                let channelsOk = true
                for (const channelId of channelsToAdd) {
                    const row = await options.loadChannel(projectId, channelId)
                    if (row === null || row.state !== 'active') {
                        channelsOk = false
                        break
                    }
                    channelRows.set(channelId, row)
                }
                if (!channelsOk) {
                    refused.push({ postId, code: 'invalid_state' })
                    continue
                }

                const shift = input.shift
                const shiftedTimes = new Map<string, number>()
                let shiftOk = true
                if (shift !== undefined) {
                    for (const publication of live) {
                        if (publication.state !== 'scheduled' && publication.state !== 'planned')
                            continue
                        if (publication.scheduledAt === null) continue
                        const at = shiftedInstant(publication.scheduledAt, shift, timeZone)
                        if (at === null || at <= timestamp) {
                            shiftOk = false
                            break
                        }
                        shiftedTimes.set(publication.id, at)
                    }
                }
                if (!shiftOk) {
                    refused.push({ postId, code: 'invalid_state' })
                    continue
                }

                // The time an added channel inherits: the post's own earliest
                // time, shifted with everything else.
                const earliestAt = (items: readonly Publication[]) =>
                    items.reduce<number | null>(
                        (earliest, p) =>
                            p.scheduledAt === null
                                ? earliest
                                : earliest === null || p.scheduledAt < earliest
                                  ? p.scheduledAt
                                  : earliest,
                        null
                    )
                const mirrorSource = earliestAt(scheduledLive) ?? earliestAt(plannedLive)
                const mirrorAt =
                    mirrorSource === null
                        ? null
                        : shift === undefined
                          ? mirrorSource
                          : (shiftedInstant(mirrorSource, shift, timeZone) ?? mirrorSource)
                const mirrorPlanned = scheduledLive.length === 0 && plannedLive.length > 0

                // Cadence verdict before mutating: the shifted scheduled work
                // plus any scheduled channel being added.
                const cadenceCandidates = [
                    ...live
                        .filter(p => p.state === 'scheduled')
                        .map(p => ({
                            id: p.id,
                            channelId: p.channelId,
                            at: shiftedTimes.get(p.id) ?? p.scheduledAt,
                        })),
                    ...(mirrorPlanned || mirrorAt === null
                        ? []
                        : channelsToAdd.map(channelId => ({
                              id: `bulk-edit:${options.createId()}`,
                              channelId,
                              at: mirrorAt,
                          }))),
                ]
                try {
                    await cadence.check({
                        projectId,
                        actorId: actor.id,
                        now: timestamp,
                        candidates: cadenceCandidates,
                    })
                } catch (error) {
                    const code = refusalCode(error)
                    if (code === null) throw error
                    refused.push({ postId, code })
                    continue
                }

                // Apply. Validation above covers every refusal this sequence
                // can still meet, so a failure here names the post and the
                // remaining posts continue.
                try {
                    const createdIds: string[] = []
                    if (channelsToAdd.length > 0) {
                        const created = await options.createPublicationsForPost(
                            {
                                projectId,
                                subjectId,
                                title: post.title,
                                sourceContent: post.sourceContent,
                                publications: channelsToAdd.map(channelId => ({
                                    channelId,
                                    deliveryMode:
                                        channelRows.get(channelId)?.executionMode === 'manual'
                                            ? 'manual'
                                            : 'automatic',
                                    scheduledAt: mirrorAt,
                                    planned: mirrorPlanned,
                                })),
                            },
                            post
                        )
                        if (created === null)
                            throw new DomainInvariantError(
                                'invalid_transition',
                                'Channels could not be added'
                            )
                        createdIds.push(...created.publications.map(p => p.id))
                    }

                    if (shift !== undefined && shiftedTimes.size > 0) {
                        await options.reschedulePublications({
                            projectId,
                            subjectId,
                            publicationIds: [...shiftedTimes.keys()],
                            scheduledAt: Math.min(...shiftedTimes.values()),
                            scheduledTimes: Object.fromEntries(shiftedTimes),
                        })
                    }

                    if (addTagIds.length > 0 || removeTagIds.length > 0) {
                        const removedIds = new Set(publicationsToRemove.map(p => p.id))
                        const tagTargets = [...live.map(p => p.id), ...createdIds].filter(
                            id => !removedIds.has(id)
                        )
                        for (const publicationId of tagTargets) {
                            const current =
                                (await options.listPublicationTags({
                                    projectId,
                                    publicationId,
                                    subjectId,
                                })) ?? []
                            const nextIds = [
                                ...new Set([
                                    ...current
                                        .map(tag => tag.id)
                                        .filter(id => !removeTagIds.includes(id)),
                                    ...addTagIds,
                                ]),
                            ]
                            await options.replacePublicationTags({
                                projectId,
                                publicationId,
                                subjectId,
                                tagIds: nextIds,
                            })
                        }
                    }

                    if (publicationsToRemove.length > 0) {
                        await options.cancelPublications({
                            projectId,
                            subjectId,
                            publicationIds: publicationsToRemove.map(p => p.id),
                        })
                    }
                } catch (error) {
                    const code = refusalCode(error)
                    if (code === null) throw error
                    refused.push({ postId, code })
                    continue
                }

                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: 'post.bulk_edited',
                    entityType: 'post',
                    entityId: postId,
                    metadataJson: JSON.stringify({
                        addTagIds,
                        removeTagIds,
                        addChannelIds: channelsToAdd,
                        removeChannelIds: [...new Set(publicationsToRemove.map(p => p.channelId))],
                        shift: shift ?? null,
                    }),
                    createdAt: timestamp,
                })
                appliedPostIds.push(postId)
            }

            return { appliedPostIds, refused }
        },
    }
}
