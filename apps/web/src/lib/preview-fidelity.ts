import {
    type ChannelProfileDefinition,
    type ContentExclusion,
    type MediaFamily,
    type TextFold,
    type TextMeasure,
    contentExclusions,
    foldText,
} from '@postdot/core'

import { readyRepresentation } from '@/components/media-asset-card'
import type { MediaReference } from '@/lib/api'
import { getTargetEditorFields } from '@/lib/target-editor'
import type { PreviewTextRule, ProviderDefinition } from '@/providers/contract'

export interface PreviewFidelity {
    /** Cuts text where this destination stops showing it, or null when it declares no rule. */
    readonly fold: ((text: string) => TextFold) | null
    /** What this destination will not publish, from the publish validation's own rules. */
    readonly exclusions: readonly ContentExclusion[]
}

type FidelityProfile = Pick<ChannelProfileDefinition, 'fieldBindings' | 'capabilities'>

interface TextTarget {
    readonly path: string
    readonly bindingId: string
    readonly limit: number | null
    readonly weightedAlgorithm: string | null
    readonly weightedLimit: number | null
}

/**
 * Resolves how one destination measures, folds and refuses a publication.
 *
 * The limits come from the channel's profile, which is what the publish validation compiles;
 * the counting and the fold point come from the provider package, which owns the platform's
 * rule. Nothing here re-states either one (ADR-091).
 */
export function previewFidelity(input: {
    readonly definition: ProviderDefinition | undefined
    readonly profile: unknown
    /** The channel content being edited; its media is read from it when the caller has it. */
    readonly content?: Readonly<Record<string, unknown>> | null
    /** The text this channel will publish, already read through its own binding. */
    readonly text: string
    readonly media: readonly MediaReference[]
}): PreviewFidelity {
    const rule = input.definition?.preview.text
    const target = previewTextTarget(input.profile)
    const exclusions = isProfile(input.profile)
        ? contentExclusions(
              input.profile,
              contentAsPublished(input.profile, input),
              exclusionOptions(rule, target, input.media)
          )
        : []

    return { fold: folderFor(rule, target), exclusions }
}

/**
 * The content the publish validation would see, assembled from what the preview shows: the
 * channel's own text and media at the paths its profile declares. A preview of text held
 * outside the channel content, as the composer does, is measured the same way.
 */
function contentAsPublished(
    profile: FidelityProfile,
    input: {
        readonly content?: Readonly<Record<string, unknown>> | null
        readonly text: string
        readonly media: readonly MediaReference[]
    }
): Readonly<Record<string, unknown>> {
    const content: Record<string, unknown> = { ...input.content }
    const target = previewTextTarget(profile)
    if (target !== null && input.text.trim() !== '') setPointer(content, target.path, input.text)

    const mediaBinding = profile.fieldBindings.find(binding => binding.semantic === 'ordered_media')
    if (mediaBinding === undefined || mediaBinding.semantic !== 'ordered_media') return content
    if (input.media.length === 0) return content

    setPointer(
        content,
        mediaBinding.path,
        input.media.map(reference => {
            const item: Record<string, unknown> = {}
            setPointer(item, mediaBinding.item.assetIdPath, reference.asset.id)
            return item
        })
    )
    return content
}

function folderFor(
    rule: PreviewTextRule | undefined,
    target: TextTarget | null
): ((text: string) => TextFold) | null {
    if (rule === undefined || target === null) return null

    const limit = (rule.unit === 'weighted' ? target.weightedLimit : target.limit) ?? rule.foldAt
    if (limit === undefined || limit <= 0) return null

    const measure: TextMeasure = { count: rule.count, unit: rule.unit, limit }
    // A feed never shows more than what publishes, so the fold point stays inside the limit.
    const foldAt = Math.min(rule.foldAt ?? limit, limit)
    return (text: string) => foldText(text, measure, foldAt)
}

function exclusionOptions(
    rule: PreviewTextRule | undefined,
    target: TextTarget | null,
    media: readonly MediaReference[]
): Parameters<typeof contentExclusions>[2] {
    const algorithm = rule?.unit === 'weighted' ? target?.weightedAlgorithm : null
    const weighted =
        rule === undefined || algorithm === null || algorithm === undefined
            ? undefined
            : { [algorithm]: rule.count }

    const families = new Map<string, MediaFamily>()
    for (const reference of media) {
        const family = readyRepresentation(reference)?.family
        if (family !== null && family !== undefined) families.set(reference.asset.id, family)
    }
    if (families.size === 0) return { weighted }

    return { weighted, assets: { familyFor: id => families.get(id) ?? null } }
}

/** The channel's text target, with the limits its profile declares for it. */
function previewTextTarget(profile: unknown): TextTarget | null {
    const field = getTargetEditorFields(profile).find(
        item => item.semantic === 'primary_text' && item.kind === 'text'
    )
    if (field === undefined) return null

    const capabilities =
        isRecord(profile) && isRecord(profile.capabilities) ? profile.capabilities : null
    const textFields = Array.isArray(capabilities?.textFields) ? capabilities.textFields : []
    const capability = textFields.find(item => isRecord(item) && item.bindingId === field.bindingId)
    if (!isRecord(capability)) return null

    const weightedLimit = positive(capability.maxWeightedLength)
    return {
        path: field.path,
        bindingId: field.bindingId,
        limit: positive(capability.maxGraphemes) ?? positive(capability.maxLength),
        weightedAlgorithm:
            weightedLimit !== null && typeof capability.weightedLengthAlgorithm === 'string'
                ? capability.weightedLengthAlgorithm
                : null,
        weightedLimit,
    }
}

function isProfile(value: unknown): value is FidelityProfile {
    return (
        isRecord(value) &&
        Array.isArray(value.fieldBindings) &&
        isRecord(value.capabilities) &&
        Array.isArray(value.capabilities.textFields) &&
        Array.isArray(value.capabilities.mediaFields)
    )
}

function setPointer(root: Record<string, unknown>, pointer: string, value: unknown): void {
    if (!pointer.startsWith('/')) return
    const segments = pointer
        .slice(1)
        .split('/')
        .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))

    let current = root
    for (const segment of segments.slice(0, -1)) {
        const next = current[segment]
        if (!isRecord(next)) {
            const created: Record<string, unknown> = {}
            current[segment] = created
            current = created
            continue
        }
        current = next
    }
    const last = segments.at(-1)
    if (last !== undefined) current[last] = value
}

function positive(value: unknown): number | null {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}
