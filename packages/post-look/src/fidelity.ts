import {
    type ChannelProfileDefinition,
    type ContentExclusion,
    contentExclusions,
    foldText,
    type MediaFamily,
    type TextFold,
    type TextMeasure,
    textMeasureFor,
} from '@postdot/core'

import type { PostTextRule } from './looks'

export interface PreviewFidelity {
    /** Cuts text where this destination stops showing it, or null when it declares no rule. */
    readonly fold: ((text: string) => TextFold) | null
    /** What this destination will not publish, from the publish validation's own rules. */
    readonly exclusions: readonly ContentExclusion[]
}

/** One attached asset and what its original is; null while that is not known. */
export interface PreviewMedia {
    readonly assetId: string
    readonly family: MediaFamily | null
}

type FidelityProfile = Pick<ChannelProfileDefinition, 'fieldBindings' | 'capabilities'>

interface TextTarget {
    readonly path: string
    readonly limit: number | null
    readonly maxGraphemes: number | null
    readonly maxLength: number | null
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
    readonly rule: PostTextRule | undefined
    readonly profile: unknown
    /** The channel content being edited; its media is read from it when the caller has it. */
    readonly content?: Readonly<Record<string, unknown>> | null
    /** The text this channel will publish, already read through its own binding. */
    readonly text: string
    readonly media: readonly PreviewMedia[]
}): PreviewFidelity {
    const target = textTarget(input.profile)
    const exclusions = isProfile(input.profile)
        ? contentExclusions(
              input.profile,
              contentAsPublished(input.profile, target, input),
              exclusionOptions(input.rule, target, input.media)
          )
        : []

    return { fold: folderFor(input.rule, target), exclusions }
}

/**
 * How a channel's main text is counted, and up to how much it takes: the network's own count
 * against the limit of the channel's profile. Null when the profile declares no limit.
 */
export function channelTextMeasure(
    profile: unknown,
    rule: PostTextRule | undefined
): TextMeasure | null {
    const target = textTarget(profile)
    if (target === null) return null
    if (rule?.unit === 'weighted' && target.weightedLimit !== null) {
        return { count: rule.count, unit: 'weighted', limit: target.weightedLimit }
    }
    if (rule?.unit === 'graphemes' && target.limit !== null) {
        return { count: rule.count, unit: 'graphemes', limit: target.limit }
    }
    return textMeasureFor({
        maxGraphemes: target.maxGraphemes ?? undefined,
        maxLength: target.maxLength,
    })
}

/**
 * The content the publish validation would see, assembled from what the preview shows: the
 * channel's own text and media at the paths its profile declares. A preview of text held
 * outside the channel content, as the composer does, is measured the same way.
 */
function contentAsPublished(
    profile: FidelityProfile,
    target: TextTarget | null,
    input: {
        readonly content?: Readonly<Record<string, unknown>> | null
        readonly text: string
        readonly media: readonly PreviewMedia[]
    }
): Readonly<Record<string, unknown>> {
    const content: Record<string, unknown> = { ...input.content }
    if (target !== null && input.text.trim() !== '') setPointer(content, target.path, input.text)

    const mediaBinding = profile.fieldBindings.find(binding => binding.semantic === 'ordered_media')
    if (mediaBinding === undefined || mediaBinding.semantic !== 'ordered_media') return content
    if (input.media.length === 0) return content

    setPointer(
        content,
        mediaBinding.path,
        input.media.map(({ assetId }) => {
            const item: Record<string, unknown> = {}
            setPointer(item, mediaBinding.item.assetIdPath, assetId)
            return item
        })
    )
    return content
}

function folderFor(
    rule: PostTextRule | undefined,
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
    rule: PostTextRule | undefined,
    target: TextTarget | null,
    media: readonly PreviewMedia[]
): Parameters<typeof contentExclusions>[2] {
    const algorithm = rule?.unit === 'weighted' ? target?.weightedAlgorithm : null
    const weighted =
        rule === undefined || algorithm === null || algorithm === undefined
            ? undefined
            : { [algorithm]: rule.count }

    const families = new Map<string, MediaFamily>()
    for (const { assetId, family } of media) if (family !== null) families.set(assetId, family)
    if (families.size === 0) return { weighted }

    return { weighted, assets: { familyFor: id => families.get(id) ?? null } }
}

/** The channel's text target, with the limits its profile declares for it. */
function textTarget(profile: unknown): TextTarget | null {
    if (!isRecord(profile)) return null
    const bindings = Array.isArray(profile.fieldBindings) ? profile.fieldBindings : []
    const binding: unknown = bindings.find(
        item => isRecord(item) && item.semantic === 'primary_text'
    )
    if (!isRecord(binding) || typeof binding.path !== 'string') return null

    const capabilities = isRecord(profile.capabilities) ? profile.capabilities : null
    const textFields = Array.isArray(capabilities?.textFields) ? capabilities.textFields : []
    const capability: unknown = textFields.find(
        item => isRecord(item) && item.bindingId === binding.id
    )
    if (!isRecord(capability)) return null

    const weightedLimit = positive(capability.maxWeightedLength)
    const maxGraphemes = positive(capability.maxGraphemes)
    const maxLength = positive(capability.maxLength)
    return {
        path: binding.path,
        limit: maxGraphemes ?? maxLength,
        maxGraphemes,
        maxLength,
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
