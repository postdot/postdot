import type { ChannelFieldBinding, ChannelProfileDefinition, MediaFamily } from './channel-profile'
import { type TextCountUnit, textMeasureFor } from './text-fold'

/** One reason part of a destination's content will not publish. */
export const contentExclusionKinds = [
    'text_over_limit',
    'media_over_limit',
    'media_unsupported',
] as const

export type ContentExclusionKind = (typeof contentExclusionKinds)[number]

export interface TextOverLimitExclusion {
    readonly kind: 'text_over_limit'
    readonly bindingId: string
    /** The content path whose text the destination will not accept. */
    readonly path: string
    readonly unit: TextCountUnit
    readonly count: number
    readonly limit: number
}

export interface MediaOverLimitExclusion {
    readonly kind: 'media_over_limit'
    readonly bindingId: string
    readonly path: string
    readonly count: number
    readonly limit: number
    /** How many items the destination will not accept. */
    readonly dropped: number
}

export interface MediaUnsupportedExclusion {
    readonly kind: 'media_unsupported'
    readonly bindingId: string
    readonly path: string
    readonly dropped: number
    readonly families: readonly MediaFamily[]
}

export type ContentExclusion =
    | TextOverLimitExclusion
    | MediaOverLimitExclusion
    | MediaUnsupportedExclusion

/** The representation family of each attached asset, for a destination that takes some only. */
export interface MediaAssetFamilies {
    readonly familyFor: (assetId: string) => MediaFamily | null
}

export interface ContentExclusionOptions {
    /**
     * The destination's own counters, by the algorithm its text field declares. A provider
     * package supplies these; without one a weighted field is read as graphemes.
     */
    readonly weighted?: Readonly<Record<string, (text: string) => number | null>>
    readonly assets?: MediaAssetFamilies
}

type ExclusionProfile = Pick<ChannelProfileDefinition, 'fieldBindings' | 'capabilities'>

/**
 * What a destination will not publish from this content, read from the same capability
 * declarations the publish validation compiles, so a preview and a refusal cannot disagree.
 */
export function contentExclusions(
    profile: ExclusionProfile,
    content: Readonly<Record<string, unknown>>,
    options: ContentExclusionOptions = {}
): readonly ContentExclusion[] {
    const exclusions: ContentExclusion[] = []

    for (const capability of profile.capabilities.textFields) {
        const binding = scalarBinding(profile, capability.bindingId)
        if (binding === undefined) continue

        const value = readPointer(content, binding.path)
        if (typeof value !== 'string' || value.trim() === '') continue

        const measure = textMeasureFor(
            capability,
            capability.weightedLengthAlgorithm === undefined
                ? undefined
                : options.weighted?.[capability.weightedLengthAlgorithm]
        )
        if (measure === null) continue

        const count = measure.count(value)
        if (count === null || Number.isNaN(count) || count <= measure.limit) continue

        exclusions.push({
            kind: 'text_over_limit',
            bindingId: binding.id,
            path: binding.path,
            unit: measure.unit,
            count,
            limit: measure.limit,
        })
    }

    for (const capability of profile.capabilities.mediaFields) {
        const binding = mediaBinding(profile, capability.bindingId)
        if (binding === undefined) continue

        const items = readPointer(content, binding.path)
        if (!Array.isArray(items)) continue

        if (items.length > capability.maxItems) {
            exclusions.push({
                kind: 'media_over_limit',
                bindingId: binding.id,
                path: binding.path,
                count: items.length,
                limit: capability.maxItems,
                dropped: items.length - capability.maxItems,
            })
        }

        const families = options.assets
        if (families === undefined) continue

        let unsupported = 0
        for (const item of items) {
            const assetId = readPointer(item, binding.item.assetIdPath)
            if (typeof assetId !== 'string') continue
            const family = families.familyFor(assetId)
            if (family === null || capability.families.includes(family)) continue
            unsupported += 1
        }
        if (unsupported === 0) continue

        exclusions.push({
            kind: 'media_unsupported',
            bindingId: binding.id,
            path: binding.path,
            dropped: unsupported,
            families: capability.families,
        })
    }

    return exclusions
}

/** True when the destination will publish everything in this content. */
export function publishesEverything(
    profile: ExclusionProfile,
    content: Readonly<Record<string, unknown>>,
    options: ContentExclusionOptions = {}
): boolean {
    return contentExclusions(profile, content, options).length === 0
}

function scalarBinding(
    profile: ExclusionProfile,
    bindingId: string
): ChannelFieldBinding | undefined {
    return profile.fieldBindings.find(
        binding => binding.id === bindingId && binding.semantic !== 'ordered_media'
    )
}

function mediaBinding(
    profile: ExclusionProfile,
    bindingId: string
): Extract<ChannelFieldBinding, { semantic: 'ordered_media' }> | undefined {
    return profile.fieldBindings.find(
        binding => binding.id === bindingId && binding.semantic === 'ordered_media'
    ) as Extract<ChannelFieldBinding, { semantic: 'ordered_media' }> | undefined
}

function readPointer(root: unknown, pointer: string): unknown {
    if (pointer === '') return root
    if (!pointer.startsWith('/')) return undefined

    let current: unknown = root
    for (const segment of pointer
        .slice(1)
        .split('/')
        .map(value => value.replaceAll('~1', '/').replaceAll('~0', '~'))) {
        if (Array.isArray(current)) {
            if (!/^\d+$/.test(segment)) return undefined
            current = current[Number(segment)]
        } else if (typeof current === 'object' && current !== null) {
            current = (current as Record<string, unknown>)[segment]
        } else {
            return undefined
        }
    }

    return current
}
