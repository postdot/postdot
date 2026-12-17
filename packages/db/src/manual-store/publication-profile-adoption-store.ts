import { DomainInvariantError, requireNonBlank, requireTimestamp } from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'
import type { AdoptPublicationDraftProfileInput } from '../manual-store'
import {
    canonicalJson,
    contentHash,
    invalidProfileError,
    invalidTargetContentError,
    isRecord,
    parseProfile,
    requirePositiveRevision,
} from './content-codec'
import { toWorkingDraft } from './mappers'
import type { PublicationAuthoringStoreOptions } from './publication-authoring-store'
import type { WorkingDraftRow } from './rows'

export function createPublicationProfileAdoptionStore(
    database: DatabaseHandle,
    options: PublicationAuthoringStoreOptions & {
        loadWorkingDraft: (
            projectId: string,
            publicationId: string
        ) => Promise<WorkingDraftRow | null>
        supersedePendingApprovalRequest: (
            projectId: string,
            publicationId: string,
            actorId: string,
            timestamp: number
        ) => Promise<unknown>
    }
) {
    const sql = database.sql
    const adopt = defineTransaction(database, async (input: AdoptPublicationDraftProfileInput) => {
        const actor = await options.loadActor(input.projectId, input.subjectId)
        const publication = await options.loadPublication(input.projectId, input.publicationId)
        if (actor === null || publication === null) return null
        if (
            ['ready', 'publishing', 'published', 'ambiguous', 'cancelled'].includes(
                publication.state
            )
        ) {
            throw new DomainInvariantError(
                'invalid_transition',
                'This publication cannot adopt a profile'
            )
        }
        const draft = await options.loadWorkingDraft(input.projectId, input.publicationId)
        const channel = await options.loadChannel(input.projectId, publication.channelId)
        const source = await options.loadPostSource(input.projectId, publication.postId)
        if (draft === null || channel === null || source === null) {
            throw new DomainInvariantError('invalid_input', 'Publication draft unavailable')
        }
        if (
            channel.state !== 'active' ||
            (await options.loadActiveJob(input.projectId, input.publicationId))?.state === 'running'
        ) {
            throw new DomainInvariantError('invalid_transition', 'Profile adoption is unavailable')
        }
        if (
            draft.revision !== input.expectedRevision ||
            draft.profileVersionId !== input.expectedProfileVersionId ||
            draft.sourceRevision !== input.expectedSourceRevision ||
            source.sourceRevision !== input.expectedSourceRevision ||
            channel.profileVersionId !== input.activeProfileVersionId
        ) {
            throw new DomainInvariantError(
                'write_conflict',
                'The draft, source or active profile changed; review the adaptation again'
            )
        }
        if (draft.profileVersionId === channel.profileVersionId) {
            throw new DomainInvariantError(
                'invalid_transition',
                'The draft already uses the active profile'
            )
        }
        if (
            !isRecord(input.targetContent) ||
            (input.previousLocalContent !== undefined && !isRecord(input.previousLocalContent))
        ) {
            throw new DomainInvariantError(
                'invalid_content',
                'Adaptation content must be a JSON object'
            )
        }
        const profile = await options.loadProfile(input.projectId, channel.profileVersionId)
        if (profile === null || profile.channelId !== channel.id)
            throw new DomainInvariantError('invalid_input', 'Profile unavailable')
        const compiled = options.profileCompiler.compile(parseProfile(profile.profileJson))
        if (!compiled.ok) throw invalidProfileError(compiled.issues)
        const validation = compiled.value.validate(input.targetContent)
        const issues = [
            ...validation.issues,
            ...(await options.assessWorkingDraftMedia(
                compiled.value.profile,
                input.targetContent,
                input.projectId,
                input.subjectId
            )),
        ]
        if (!validation.ok || issues.length > 0) throw invalidTargetContentError(issues)
        const media = await options.resolveTargetMedia(
            compiled.value.profile,
            input.targetContent,
            input.projectId,
            input.subjectId
        )
        const timestamp = requireTimestamp(options.now(), 'now')
        const targetId = options.createId()
        const sequence =
            ((
                await sql
                    .statement<{ sequence: number }, [string, string]>(
                        'select coalesce(max(sequence), 0) as sequence from publication_target_revisions where project_id = ?1 and publication_id = ?2'
                    )
                    .get(input.projectId, input.publicationId)
            )?.sequence ?? 0) + 1
        await options.insertTargetRevision({
            id: targetId,
            projectId: input.projectId,
            publicationId: input.publicationId,
            sequence,
            profileVersionId: profile.id,
            sourceRevision: draft.sourceRevision,
            deliveryMode: publication.deliveryMode,
            mediaReferenceCount: media.length,
            contentJson: canonicalJson(input.targetContent),
            contentHash: contentHash(input.targetContent),
            profileHash: compiled.value.profile.profileHash,
            schemaHash: compiled.value.profile.schemaHash,
            validationIssuesJson: '[]',
            createdByActorId: actor.id,
            createdAt: timestamp,
        })
        for (const [position, entry] of media.entries())
            await options.insertTargetRevisionMedia({
                id: options.createId(),
                projectId: input.projectId,
                targetRevisionId: targetId,
                position,
                assetId: entry.reference.assetId,
                representationId: entry.representation.id,
                contentPath: entry.reference.contentPath,
                role: entry.reference.role,
                accessibilityText: entry.accessibilityText,
                threadPosition: entry.reference.threadPosition,
                createdAt: timestamp,
            })
        const snapshotId = options.createId()
        await sql
            .statement(`insert into publication_draft_adoptions
            (id, project_id, publication_id, profile_version_id, adopted_profile_version_id, snapshot_json, local_content_json, target_revision_id, created_by_actor_id, created_at, sequence)
            values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, coalesce((select max(previous.sequence) from publication_draft_adoptions as previous where previous.project_id = ?2 and previous.publication_id = ?3), 0) + 1)`)
            .run(
                snapshotId,
                input.projectId,
                input.publicationId,
                draft.profileVersionId,
                profile.id,
                canonicalJson(toWorkingDraft(draft)),
                input.previousLocalContent === undefined
                    ? null
                    : canonicalJson(input.previousLocalContent),
                targetId,
                actor.id,
                timestamp
            )
        const updated = await sql
            .statement(`update publication_working_drafts set profile_version_id = ?1, content_json = ?2,
            revision = revision + 1, review_state = 'compatible', validation_issues_json = '[]', last_assessed_profile_version_id = ?1,
            updated_by_actor_id = ?3, updated_at = ?4 where project_id = ?5 and publication_id = ?6 and revision = ?7`)
            .run(
                profile.id,
                canonicalJson(input.targetContent),
                actor.id,
                timestamp,
                input.projectId,
                input.publicationId,
                input.expectedRevision
            )
        if (updated.changes !== 1)
            throw new DomainInvariantError('write_conflict', 'The draft changed during adoption')
        await options.supersedePendingApprovalRequest(
            input.projectId,
            input.publicationId,
            actor.id,
            timestamp
        )
        await options.insertAuditEvent({
            id: options.createId(),
            projectId: input.projectId,
            actorId: actor.id,
            action: 'publication.profile_adopted',
            entityType: 'publication',
            entityId: input.publicationId,
            metadataJson: JSON.stringify({
                snapshotId,
                targetRevisionId: targetId,
                previousProfileVersionId: draft.profileVersionId,
                profileVersionId: profile.id,
                previousDraftRevision: draft.revision,
                draftRevision: draft.revision + 1,
            }),
            createdAt: timestamp,
        })
        const result = await options.loadWorkingDraft(input.projectId, input.publicationId)
        return result === null ? null : toWorkingDraft(result)
    })
    return {
        async assessPublicationDraftAdoption(input: AdoptPublicationDraftProfileInput) {
            return database.sql.transaction(async () => {
                const publication = await options.loadPublication(
                    input.projectId,
                    input.publicationId
                )
                if (
                    publication === null ||
                    (await options.loadActor(input.projectId, input.subjectId)) === null
                )
                    return null
                const channel = await options.loadChannel(input.projectId, publication.channelId)
                if (channel === null || channel.profileVersionId !== input.activeProfileVersionId)
                    throw new DomainInvariantError('write_conflict', 'The active profile changed')
                const profile = await options.loadProfile(input.projectId, channel.profileVersionId)
                if (profile === null)
                    throw new DomainInvariantError('invalid_input', 'Profile unavailable')
                const compiled = options.profileCompiler.compile(parseProfile(profile.profileJson))
                if (!compiled.ok) throw invalidProfileError(compiled.issues)
                const validation = compiled.value.validate(input.targetContent)
                const issues = [
                    ...validation.issues,
                    ...(await options.assessWorkingDraftMedia(
                        compiled.value.profile,
                        input.targetContent,
                        input.projectId,
                        input.subjectId
                    )),
                ]
                return {
                    valid: validation.ok && issues.length === 0,
                    issues: issues.map(issue => ({ ...issue })),
                }
            }, 'immediate')
        },
        adoptPublicationDraftProfile(input: AdoptPublicationDraftProfileInput) {
            return adopt.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationId: requireNonBlank(input.publicationId, 'publicationId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
                expectedRevision: requirePositiveRevision(input.expectedRevision),
                expectedSourceRevision: requirePositiveRevision(input.expectedSourceRevision),
                expectedProfileVersionId: requireNonBlank(
                    input.expectedProfileVersionId,
                    'expectedProfileVersionId'
                ),
                activeProfileVersionId: requireNonBlank(
                    input.activeProfileVersionId,
                    'activeProfileVersionId'
                ),
            })
        },
        async listPublicationDraftAdoptions(
            projectId: string,
            publicationId: string,
            subjectId: string
        ) {
            return database.sql.transaction(async () => {
                if (
                    (await options.loadActor(projectId, subjectId)) === null ||
                    (await options.loadPublication(projectId, publicationId)) === null
                )
                    return null
                return (
                    await sql
                        .statement<
                            {
                                id: string
                                snapshotJson: string
                                localContentJson: string | null
                                adoptedProfileVersionId: string
                                targetRevisionId: string
                                createdAt: number
                            },
                            [string, string]
                        >(`
                select id, snapshot_json as snapshotJson, local_content_json as localContentJson,
                adopted_profile_version_id as adoptedProfileVersionId, target_revision_id as targetRevisionId, created_at as createdAt
                from publication_draft_adoptions where project_id = ?1 and publication_id = ?2 order by created_at desc, sequence desc
            `)
                        .all(projectId, publicationId)
                ).map(row => ({
                    id: row.id,
                    draft: JSON.parse(row.snapshotJson),
                    localContent:
                        row.localContentJson === null ? null : JSON.parse(row.localContentJson),
                    adoptedProfileVersionId: row.adoptedProfileVersionId,
                    targetRevisionId: row.targetRevisionId,
                    createdAt: row.createdAt,
                }))
            }, 'deferred')
        },
    }
}
