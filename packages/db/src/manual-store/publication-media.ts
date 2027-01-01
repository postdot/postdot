import {
    DomainInvariantError,
    extractTargetMediaReferences,
    type ChannelProfileDefinition,
    type MediaFieldCapability,
    type MediaRepresentation,
    type TargetContent,
    type TargetMediaReference,
    type ValidationIssue,
} from '@postdot/core'

import type { MediaAssetStore } from '../media-asset-store'
import { isRecord } from './content-codec'
import type { ResolvedTargetMedia, TargetRevisionMediaRow } from './rows'

function profileAssessmentIssue(code: string, message: string, path = '/media'): ValidationIssue {
    return { path, code, message, severity: 'error', source: 'capability' }
}

/**
 * The references of one media field, per message of the publication: its first message and
 * each continuation of a thread carry their own attachments, and the destination's limits
 * apply to each message on its own.
 */
function mediaGroupsFor(
    references: readonly TargetMediaReference[],
    bindingId: string
): (readonly TargetMediaReference[])[] {
    const groups = new Map<number | null, TargetMediaReference[]>()
    for (const reference of references) {
        if (reference.bindingId !== bindingId) continue
        const group = groups.get(reference.threadPosition) ?? []
        group.push(reference)
        groups.set(reference.threadPosition, group)
    }
    return [...groups.values()]
}

export async function assessWorkingDraftMedia(
    profile: ChannelProfileDefinition,
    content: unknown,
    projectId: string,
    subjectId: string,
    media: Pick<MediaAssetStore, 'getAsset'> | undefined,
    publicMediaUrlAvailable: boolean
): Promise<readonly ValidationIssue[]> {
    if (!isRecord(content)) {
        return [
            profileAssessmentIssue(
                'profile.content_not_object',
                'The working draft content is not a JSON object',
                ''
            ),
        ]
    }

    try {
        await resolveTargetMedia(
            profile,
            content,
            projectId,
            subjectId,
            media,
            publicMediaUrlAvailable
        )
        return []
    } catch (error) {
        return [
            profileAssessmentIssue(
                'profile.media_incompatible',
                error instanceof Error ? error.message : 'Media is incompatible with the profile'
            ),
        ]
    }
}

export async function assessPinnedTargetMedia(
    profile: ChannelProfileDefinition,
    content: unknown,
    projectId: string,
    subjectId: string,
    media: Pick<MediaAssetStore, 'getAsset'> | undefined,
    pinnedMedia: readonly TargetRevisionMediaRow[],
    publicMediaUrlAvailable: boolean
): Promise<readonly ValidationIssue[]> {
    if (!isRecord(content)) {
        return [
            profileAssessmentIssue(
                'profile.content_not_object',
                'The pending target content is not a JSON object',
                ''
            ),
        ]
    }

    let references: readonly TargetMediaReference[]
    try {
        references = extractTargetMediaReferences(profile, content)
    } catch (error) {
        return [
            profileAssessmentIssue(
                'profile.media_reference_invalid',
                error instanceof Error ? error.message : 'Media references are invalid'
            ),
        ]
    }

    const issues: ValidationIssue[] = []

    for (const capability of profile.capabilities.mediaFields) {
        for (const group of mediaGroupsFor(references, capability.bindingId)) {
            const first = group[0]!
            // Only the channel's first message can be required to carry media.
            if (first.threadPosition === null && group.length < (capability.minItems ?? 0)) {
                issues.push(
                    profileAssessmentIssue(
                        'profile.media_required',
                        `Media field ${capability.bindingId} requires at least ${capability.minItems} item(s)`,
                        `/capabilities/${capability.bindingId}`
                    )
                )
            }
            if (group.length > capability.maxItems) {
                issues.push(
                    profileAssessmentIssue(
                        'profile.media_limit_exceeded',
                        `Media field ${capability.bindingId} accepts at most ${capability.maxItems} item(s) per message`,
                        first.contentPath
                    )
                )
            }
        }
    }

    if (references.length === 0) {
        return issues
    }

    if (media === undefined) {
        return [
            profileAssessmentIssue(
                'profile.media_service_unavailable',
                'Media lifecycle service is required to assess pinned media'
            ),
        ]
    }

    if (pinnedMedia.length !== references.length) {
        issues.push(
            profileAssessmentIssue(
                'profile.media_snapshot_mismatch',
                'The persisted target media snapshot does not match its content'
            )
        )
    }

    // Keyed by media field and thread position, the unit the limit
    // describes. Keying by the reference object itself would total every
    // picture alone, since each reference is a fresh object.
    const totalBytesByMessage = new Map<string, number>()
    const assessedFamilies: {
        bindingId: string
        threadPosition: number | null
        representation: MediaRepresentation
    }[] = []
    for (const [position, reference] of references.entries()) {
        const pinned = pinnedMedia[position]
        if (pinned === undefined) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_snapshot_missing',
                    `No persisted media snapshot exists for ${reference.contentPath}`,
                    reference.contentPath
                )
            )
            continue
        }
        if (
            pinned.position !== position ||
            pinned.assetId !== reference.assetId ||
            pinned.contentPath !== reference.contentPath ||
            pinned.role !== reference.role
        ) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_snapshot_mismatch',
                    `The persisted media snapshot does not match ${reference.contentPath}`,
                    reference.contentPath
                )
            )
            continue
        }

        const asset = await media.getAsset(projectId, reference.assetId, subjectId)
        if (asset === null || asset.asset.state !== 'ready') {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_asset_unavailable',
                    `Media asset ${reference.assetId} is not available for publication`,
                    reference.contentPath
                )
            )
            continue
        }

        const expectedAccessibilityText =
            reference.accessibilityText ?? asset.asset.defaultAccessibilityText
        if (pinned.accessibilityText !== expectedAccessibilityText) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_snapshot_mismatch',
                    `The persisted accessibility text does not match ${reference.contentPath}`,
                    reference.contentPath
                )
            )
            continue
        }

        const representation = asset.representations.find(
            candidate => candidate.id === pinned.representationId && candidate.state === 'ready'
        )
        if (representation === undefined) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_representation_unavailable',
                    `Media representation ${pinned.representationId} is not ready`,
                    reference.contentPath
                )
            )
            continue
        }

        assessedFamilies.push({
            bindingId: reference.bindingId,
            threadPosition: reference.threadPosition,
            representation,
        })
        const capability = profile.capabilities.mediaFields.find(
            candidate => candidate.bindingId === reference.bindingId
        )
        if (capability !== undefined && !supportsMediaCapability(representation, capability)) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_representation_incompatible',
                    `Media representation ${pinned.representationId} is incompatible with field ${reference.bindingId}`,
                    reference.contentPath
                )
            )
        }
        if (capability?.accessibilityTextRequired && pinned.accessibilityText === null) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_accessibility_required',
                    `Media field ${reference.bindingId} requires accessibility text`,
                    reference.contentPath
                )
            )
        }
        if (capability?.publicUrlRequired && !publicMediaUrlAvailable) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_public_url_required',
                    `Media field ${reference.bindingId} requires public media delivery, which is not configured`,
                    reference.contentPath
                )
            )
        }

        const totalKey = `${reference.bindingId}:${reference.threadPosition}`
        const totalBytes = totalBytesByMessage.get(totalKey) ?? 0
        const nextTotalBytes = totalBytes + (representation.byteSize ?? 0)
        if (capability?.maxTotalBytes !== undefined && nextTotalBytes > capability.maxTotalBytes) {
            issues.push(
                profileAssessmentIssue(
                    'profile.media_total_size_exceeded',
                    `Media field ${reference.bindingId} exceeds its total byte limit`,
                    reference.contentPath
                )
            )
        }
        totalBytesByMessage.set(totalKey, nextTotalBytes)
    }

    const familyIssue = assessMediaFamilies(profile, assessedFamilies)
    if (familyIssue)
        issues.push(profileAssessmentIssue('profile.media_family_conflict', familyIssue))

    return issues
}

export async function resolveTargetMedia(
    profile: ChannelProfileDefinition,
    content: TargetContent,
    projectId: string,
    subjectId: string,
    media: Pick<MediaAssetStore, 'getAsset'> | undefined,
    publicMediaUrlAvailable: boolean
): Promise<readonly ResolvedTargetMedia[]> {
    const references = extractTargetMediaReferences(profile, content)
    if (references.length === 0) {
        for (const capability of profile.capabilities.mediaFields) {
            if ((capability.minItems ?? 0) > 0) {
                throw mediaContentError(
                    `Media field ${capability.bindingId} requires at least ${capability.minItems} item(s)`
                )
            }
        }
        return []
    }
    if (media === undefined) {
        throw mediaContentError('Media lifecycle service is required for media publications')
    }

    for (const capability of profile.capabilities.mediaFields) {
        for (const group of mediaGroupsFor(references, capability.bindingId)) {
            // Only the channel's first message can be required to carry media.
            if (group[0]!.threadPosition === null && group.length < (capability.minItems ?? 0)) {
                throw mediaContentError(
                    `Media field ${capability.bindingId} requires at least ${capability.minItems} item(s)`
                )
            }
            if (group.length > capability.maxItems) {
                throw mediaContentError(
                    `Media field ${capability.bindingId} accepts at most ${capability.maxItems} item(s) per message`
                )
            }
        }
    }

    const resolved: ResolvedTargetMedia[] = []
    const totalBytesByMessage = new Map<string, number>()
    for (const reference of references) {
        const capability = profile.capabilities.mediaFields.find(
            candidate => candidate.bindingId === reference.bindingId
        )
        const asset = await media.getAsset(projectId, reference.assetId, subjectId)
        if (asset === null || asset.asset.state !== 'ready') {
            throw mediaContentError(
                `Media asset ${reference.assetId} is not available for publication`
            )
        }

        const candidates = asset.representations
            .filter(representation => representation.state === 'ready')
            .sort(
                (left, right) =>
                    Number(right.kind === 'original') - Number(left.kind === 'original')
            )
        const representation = candidates.find(candidate =>
            capability === undefined ? true : supportsMediaCapability(candidate, capability)
        )
        if (representation === undefined) {
            throw mediaContentError(
                `Media asset ${reference.assetId} has no ready representation compatible with field ${reference.bindingId}`
            )
        }

        const accessibilityText =
            reference.accessibilityText ?? asset.asset.defaultAccessibilityText
        if (capability?.accessibilityTextRequired && accessibilityText === null) {
            throw mediaContentError(
                `Media field ${reference.bindingId} requires accessibility text for asset ${reference.assetId}`
            )
        }
        if (capability?.publicUrlRequired && !publicMediaUrlAvailable) {
            throw mediaContentError(
                `Media field ${reference.bindingId} requires public media delivery, which is not configured`
            )
        }

        const totalKey = `${reference.bindingId}:${reference.threadPosition}`
        const totalBytes = totalBytesByMessage.get(totalKey) ?? 0
        const nextTotalBytes = totalBytes + (representation.byteSize ?? 0)
        if (capability?.maxTotalBytes !== undefined && nextTotalBytes > capability.maxTotalBytes) {
            throw mediaContentError(
                `Media field ${reference.bindingId} exceeds its total byte limit`
            )
        }
        totalBytesByMessage.set(totalKey, nextTotalBytes)

        resolved.push({ reference, representation, accessibilityText })
    }

    const familyIssue = assessMediaFamilies(
        profile,
        resolved.map(item => ({
            bindingId: item.reference.bindingId,
            threadPosition: item.reference.threadPosition,
            representation: item.representation,
        }))
    )
    if (familyIssue) throw mediaContentError(familyIssue)
    return resolved
}

function assessMediaFamilies(
    profile: ChannelProfileDefinition,
    items: readonly {
        bindingId: string
        threadPosition: number | null
        representation: {
            family: string | null
            byteSize: number | null
            durationMs: number | null
        }
    }[]
): string | null {
    for (const capability of profile.capabilities.mediaFields) {
        // Each message of a thread is its own post, so it is judged on its own attachments.
        for (const message of new Set(items.map(item => item.threadPosition))) {
            const issue = assessMessageFamilies(
                capability,
                items
                    .filter(
                        item =>
                            item.bindingId === capability.bindingId &&
                            item.threadPosition === message
                    )
                    .map(item => item.representation)
            )
            if (issue !== null) return issue
        }
    }
    return null
}

function assessMessageFamilies(
    capability: MediaFieldCapability,
    representations: readonly {
        family: string | null
        byteSize: number | null
        durationMs: number | null
    }[]
): string | null {
    if (representations.length === 0) return null
    if (
        capability.allowMixedFamilies === false &&
        new Set(representations.map(item => item.family)).size > 1
    )
        return `Media field ${capability.bindingId} cannot mix media families`
    for (const constraint of capability.familyConstraints ?? []) {
        const family = representations.filter(item => item.family === constraint.family)
        if (constraint.maxItems !== undefined && family.length > constraint.maxItems)
            return `Media field ${capability.bindingId} accepts at most ${constraint.maxItems} ${constraint.family} item(s)`
        if (
            family.some(
                item =>
                    (constraint.minBytesPerItem !== undefined &&
                        (item.byteSize === null || item.byteSize < constraint.minBytesPerItem)) ||
                    (constraint.maxBytesPerItem !== undefined &&
                        (item.byteSize === null || item.byteSize > constraint.maxBytesPerItem)) ||
                    (constraint.duration?.minMilliseconds !== undefined &&
                        (item.durationMs === null ||
                            item.durationMs < constraint.duration.minMilliseconds)) ||
                    (constraint.duration?.maxMilliseconds !== undefined &&
                        (item.durationMs === null ||
                            item.durationMs > constraint.duration.maxMilliseconds))
            )
        )
            return `Media field ${capability.bindingId} violates its ${constraint.family} size or duration limits`
    }
    return null
}

function supportsMediaCapability(
    representation: MediaRepresentation,
    capability: MediaFieldCapability
): boolean {
    if (
        representation.family === null ||
        representation.detectedContentType === null ||
        representation.byteSize === null ||
        !capability.families.includes(representation.family) ||
        !capability.mimeTypes.some(pattern =>
            matchesMimeType(representation.detectedContentType!, pattern)
        )
    ) {
        return false
    }
    if (
        capability.maxBytesPerItem !== undefined &&
        representation.byteSize > capability.maxBytesPerItem
    ) {
        return false
    }
    if (
        capability.dimensions?.minWidth !== undefined &&
        (representation.width === null || representation.width < capability.dimensions.minWidth)
    ) {
        return false
    }
    if (
        capability.dimensions?.maxWidth !== undefined &&
        (representation.width === null || representation.width > capability.dimensions.maxWidth)
    ) {
        return false
    }
    if (
        capability.dimensions?.minHeight !== undefined &&
        (representation.height === null || representation.height < capability.dimensions.minHeight)
    ) {
        return false
    }
    if (
        capability.dimensions?.maxHeight !== undefined &&
        (representation.height === null || representation.height > capability.dimensions.maxHeight)
    ) {
        return false
    }
    if (
        capability.duration?.minMilliseconds !== undefined &&
        (representation.durationMs === null ||
            representation.durationMs < capability.duration.minMilliseconds)
    ) {
        return false
    }
    if (
        capability.duration?.maxMilliseconds !== undefined &&
        (representation.durationMs === null ||
            representation.durationMs > capability.duration.maxMilliseconds)
    ) {
        return false
    }
    return true
}

function matchesMimeType(contentType: string, pattern: string): boolean {
    const normalizedContentType = contentType.toLowerCase()
    const normalizedPattern = pattern.toLowerCase()
    return normalizedPattern.endsWith('/*')
        ? normalizedContentType.startsWith(normalizedPattern.slice(0, -1))
        : normalizedContentType === normalizedPattern
}

function mediaContentError(message: string): DomainInvariantError {
    return new DomainInvariantError('invalid_content', message)
}
