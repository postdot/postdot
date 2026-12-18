import {
    assessChannelProfileChange,
    type ChannelProfileDefinition,
    type ChannelProfileImpactAssessment,
    type ChannelProfileImpactCandidate,
    type ValidationIssue,
} from '@postdot/core'

import type { DatabaseHandle } from '../client'
import { invalidProfileError, parseJsonObject } from './content-codec'
import type {
    ProfileImpactTargetRow,
    ProfileImpactWorkingDraftRow,
    ProfileRow,
    TargetRevisionMediaRow,
} from './rows'

export interface ChannelProfileImpactAssessorOptions {
    readonly parseProfile: (value: string) => ChannelProfileDefinition
    readonly validateWorkingDraftMedia: (
        profile: ChannelProfileDefinition,
        content: unknown,
        projectId: string,
        subjectId: string
    ) => Promise<readonly ValidationIssue[]>
    readonly validatePinnedTargetMedia: (
        profile: ChannelProfileDefinition,
        content: unknown,
        projectId: string,
        subjectId: string,
        pinnedMedia: readonly TargetRevisionMediaRow[]
    ) => Promise<readonly ValidationIssue[]>
}

export interface ChannelProfileImpactResult {
    readonly assessment: ChannelProfileImpactAssessment
    readonly workingDraftRows: readonly ProfileImpactWorkingDraftRow[]
    readonly targetRows: readonly ProfileImpactTargetRow[]
}

export function createChannelProfileImpactAssessor(
    database: DatabaseHandle,
    options: ChannelProfileImpactAssessorOptions
) {
    const sql = database.sql

    const listProfileImpactWorkingDraftsStatement = sql.statement<
        ProfileImpactWorkingDraftRow,
        [projectId: string, channelId: string]
    >(`
        select drafts.id,
               drafts.publication_id as publicationId,
               drafts.content_json as contentJson,
               drafts.profile_version_id as profileVersionId,
               publications.delivery_mode as deliveryMode,
               drafts.revision
        from publication_working_drafts as drafts
        inner join publications
            on publications.project_id = drafts.project_id
           and publications.id = drafts.publication_id
        where drafts.project_id = ?1
          and publications.channel_id = ?2
          and publications.state in ('draft', 'planned', 'scheduled', 'ready', 'failed')
        order by drafts.id
    `)
    const listProfileImpactTargetsStatement = sql.statement<
        ProfileImpactTargetRow,
        [projectId: string, channelId: string]
    >(`
        select publications.id,
               publications.id as publicationId,
               publications.target_revision_id as targetRevisionId,
               target_revisions.content_json as contentJson,
               target_revisions.profile_version_id as profileVersionId,
               publications.delivery_mode as deliveryMode,
               publications.scheduled_at as scheduledAt,
               publications.state
        from publications
        inner join publication_target_revisions as target_revisions
            on target_revisions.project_id = publications.project_id
           and target_revisions.id = publications.target_revision_id
           and target_revisions.publication_id = publications.id
        where publications.project_id = ?1
          and publications.channel_id = ?2
          and publications.target_revision_id is not null
          and publications.state in ('planned', 'scheduled', 'ready')
          and not exists (
              select 1
              from jobs
              where jobs.project_id = publications.project_id
                and jobs.publication_id = publications.id
                and jobs.state = 'running'
                and jobs.effect_started_at is not null
          )
        order by publications.scheduled_at, publications.id
    `)
    const listTargetRevisionMediaStatement = sql.statement<
        TargetRevisionMediaRow,
        [projectId: string, targetRevisionId: string]
    >(`
        select id,
               project_id as projectId,
               target_revision_id as targetRevisionId,
               asset_id as assetId,
               representation_id as representationId,
               position,
               content_path as contentPath,
               role,
               accessibility_text as accessibilityText,
               thread_position as threadPosition
        from publication_revision_media
        where project_id = ?1
          and target_revision_id = ?2
        order by position, id
    `)

    return async (
        projectId: string,
        channelId: string,
        currentProfileRow: ProfileRow,
        proposedProfileRow: ProfileRow,
        subjectId: string
    ): Promise<ChannelProfileImpactResult> => {
        const workingDraftRows = await listProfileImpactWorkingDraftsStatement.all(
            projectId,
            channelId
        )
        const targetRows = await listProfileImpactTargetsStatement.all(projectId, channelId)
        const targetMediaByPublicationId = new Map<string, readonly TargetRevisionMediaRow[]>()

        for (const target of targetRows) {
            targetMediaByPublicationId.set(
                target.publicationId,
                await listTargetRevisionMediaStatement.all(projectId, target.targetRevisionId)
            )
        }

        const assessmentInput = {
            currentProfile: options.parseProfile(currentProfileRow.profileJson),
            proposedProfile: options.parseProfile(proposedProfileRow.profileJson),
            workingDrafts: workingDraftRows.map(row => ({
                id: row.publicationId,
                kind: 'working_draft' as const,
                content: parseJsonObject(row.contentJson, 'publication working draft content'),
                deliveryMode: row.deliveryMode,
            })),
            pendingTargets: targetRows.map(row => ({
                id: row.publicationId,
                kind: 'pending_target' as const,
                content: parseJsonObject(row.contentJson, 'publication target content'),
                deliveryMode: row.deliveryMode,
            })),
        }
        const validateMedia = async (
            candidate: ChannelProfileImpactCandidate,
            profile: ChannelProfileDefinition
        ): Promise<readonly ValidationIssue[]> => {
            if (candidate.kind === 'working_draft') {
                return options.validateWorkingDraftMedia(
                    profile,
                    candidate.content,
                    projectId,
                    subjectId
                )
            }

            const target = targetRows.find(row => row.publicationId === candidate.id)
            if (target === undefined) {
                return [
                    profileAssessmentIssue(
                        'profile.target_missing',
                        'The pending target could not be loaded during profile assessment'
                    ),
                ]
            }

            return options.validatePinnedTargetMedia(
                profile,
                candidate.content,
                projectId,
                subjectId,
                targetMediaByPublicationId.get(target.publicationId) ?? []
            )
        }
        const assessmentResult = await assessChannelProfileChangeAsync(
            assessmentInput,
            validateMedia
        )
        if (!assessmentResult.ok) throw invalidProfileError(assessmentResult.issues)

        return {
            assessment: assessmentResult.value,
            workingDraftRows,
            targetRows,
        }
    }
}

function profileAssessmentIssue(code: string, message: string, path = '/media'): ValidationIssue {
    return { path, code, message, severity: 'error', source: 'capability' }
}

type ChannelProfileChangeInput = Parameters<typeof assessChannelProfileChange>[0]

/**
 * Runs the synchronous, pure domain assessment with media validation that
 * reads the database (ADR-097). A first pass records which candidates the
 * domain validates against which profile; their media issues are computed
 * sequentially and the assessment is repeated with those results, so media
 * validation applies exactly where the domain asks for it.
 */
export async function assessChannelProfileChangeAsync(
    input: Omit<ChannelProfileChangeInput, 'validateMedia'>,
    validateMedia: (
        candidate: ChannelProfileImpactCandidate,
        profile: ChannelProfileDefinition
    ) => Promise<readonly ValidationIssue[]>
): Promise<ReturnType<typeof assessChannelProfileChange>> {
    const requested: [ChannelProfileImpactCandidate, ChannelProfileDefinition][] = []
    assessChannelProfileChange({
        ...input,
        validateMedia: (candidate, profile) => {
            requested.push([candidate, profile])
            return []
        },
    })
    const mediaIssues = new Map<ChannelProfileImpactCandidate, readonly ValidationIssue[]>()
    for (const [candidate, profile] of requested) {
        mediaIssues.set(candidate, await validateMedia(candidate, profile))
    }
    return assessChannelProfileChange({
        ...input,
        validateMedia: candidate => mediaIssues.get(candidate) ?? [],
    })
}
