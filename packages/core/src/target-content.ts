import type { ChannelFieldBinding, ChannelProfileDefinition } from './channel-profile'
import { ChannelProfileCompiler } from './channel-profile'
import { applyGifToTargetContent, type GifDeliveryKind, type GifOmissionReason } from './gif'
import { DomainInvariantError } from './invariants'
import type { SourceContent } from './source-content'
import { THREAD_CONTENT_PATH, THREAD_MEDIA_PROPERTY } from './thread'
import { hasValidationErrors, type ValidationResult, validationFailure } from './validation'

export type TargetContent = Readonly<Record<string, unknown>>

export interface TargetMediaReference {
    readonly bindingId: string
    readonly itemIndex: number
    readonly contentPath: string
    readonly assetId: string
    readonly accessibilityText: string | null
    readonly role: string | null
    /**
     * The continuation message this attachment belongs to, counted from the first reply.
     * Null is the channel's first message, which carries the publication's own media.
     */
    readonly threadPosition: number | null
}

/** How this channel's copy of the post receives the post's GIF. */
export interface GifSourceOptions {
    /**
     * The channel's opt-in to downloading a provider GIF and re-uploading it. Off unless the
     * person who registered the provider key turned it on for this channel.
     */
    readonly reuploadEnabled: boolean
    /** Receives the decision taken for the channel, so it can be recorded with the revision. */
    readonly onDecide?: (decision: GifTargetDecision) => void
}

export interface GifTargetDecision {
    readonly delivery: GifDeliveryKind
    readonly omittedReason: GifOmissionReason | null
}

/**
 * Maps only Postdot-owned source semantics. Provider-specific fields must be
 * supplied as an explicit target override by the caller.
 *
 * A GIF on the post becomes this channel's copy of it here, because only the
 * profile knows where the platform reads a link: a card property, the text, or
 * nothing at all when the platform needs a file that is fetched at publish time.
 */
export function adaptSourceContentToProfile(
    source: SourceContent,
    profile: ChannelProfileDefinition,
    gif?: GifSourceOptions
): TargetContent {
    const target: Record<string, unknown> = {}

    for (const binding of profile.fieldBindings) {
        const value = sourceValueForBinding(source, binding)
        if (value !== undefined) setJsonPointer(target, binding.path, value)
    }

    if (source.gif !== undefined && gif !== undefined) {
        const applied = applyGifToTargetContent({
            content: target,
            profile,
            gif: source.gif,
            reuploadEnabled: gif.reuploadEnabled,
        })
        gif.onDecide?.({
            delivery: applied.delivery,
            omittedReason: applied.omittedReason,
        })
        return applied.content
    }

    return target
}

/** Replaces the main text of one channel version and keeps everything else it holds. */
export function setTargetPrimaryText(
    profile: ChannelProfileDefinition,
    content: TargetContent,
    text: string
): TargetContent {
    const target = structuredClone(content) as Record<string, unknown>
    for (const binding of profile.fieldBindings)
        if (binding.semantic === 'primary_text') setJsonPointer(target, binding.path, text)
    return target
}

/** Explicitly replace source-owned copy and attachments, preserving other target fields. */
export function applySourceContentToTarget(
    source: SourceContent,
    profile: ChannelProfileDefinition,
    content: TargetContent
): TargetContent {
    const target = structuredClone(content) as Record<string, unknown>
    for (const binding of profile.fieldBindings) {
        if (!['primary_text', 'headline', 'ordered_media'].includes(binding.semantic)) continue
        const value = sourceValueForBinding(source, binding)
        if (value !== undefined) setJsonPointer(target, binding.path, value)
        else {
            const segments = binding.path
                .slice(1)
                .split('/')
                .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
            let parent: unknown = target
            for (const segment of segments.slice(0, -1)) {
                parent = isRecord(parent) ? parent[segment] : undefined
            }
            const key = segments.at(-1)
            if (isRecord(parent) && key !== undefined) delete parent[key]
        }
    }
    return target
}

/**
 * Adds media after those one channel version already shows. Null when the channel has no place
 * for media, or shows all of them.
 */
export function addMediaToTarget(
    profile: ChannelProfileDefinition,
    content: TargetContent,
    added: SourceContent['media']
): TargetContent | null {
    const binding = profile.fieldBindings.find(field => field.semantic === 'ordered_media')
    if (binding === undefined) return null
    const shown = new Set(extractTargetMediaReferences(profile, content).map(item => item.assetId))
    const missing = added.filter(item => !shown.has(item.assetId))
    if (missing.length === 0) return null
    const current = readJsonPointer(content, binding.path)
    const target = structuredClone(content) as Record<string, unknown>
    setJsonPointer(target, binding.path, [
        ...(Array.isArray(current) ? current : []),
        ...(sourceValueForBinding({ media: missing }, binding) as readonly unknown[]),
    ])
    return target
}

export function validateTargetContent(
    profile: ChannelProfileDefinition,
    content: unknown
): ValidationResult<TargetContent> {
    const compiled = new ChannelProfileCompiler().compile(profile)
    if (!compiled.ok) return validationFailure(compiled.issues)

    const result = compiled.value.validate(content)
    if (!result.ok || hasValidationErrors(result.issues)) return result
    return result
}

/**
 * Extracts the media identities from a validated target payload. The returned
 * paths point to the media item, so persistence can prove which content field
 * each immutable representation satisfies.
 *
 * A continuation message carries its own attachments at `/thread/<n>/media`, in the same item
 * shape the destination declares, and they follow the first message's own media so a pinned
 * media list reads back in content order.
 */
export function extractTargetMediaReferences(
    profile: ChannelProfileDefinition,
    content: TargetContent
): readonly TargetMediaReference[] {
    const references: TargetMediaReference[] = []

    for (const binding of profile.fieldBindings) {
        if (binding.semantic !== 'ordered_media') continue

        const media = readJsonPointer(content, binding.path)
        if (media !== undefined) {
            if (!Array.isArray(media)) {
                throw new DomainInvariantError(
                    'invalid_content',
                    `Media binding ${binding.id} must resolve to an array`
                )
            }
            references.push(
                ...mediaItemReferences(binding, media, null, index =>
                    appendJsonPointer(binding.path, index)
                )
            )
        }

        const thread = readJsonPointer(content, THREAD_CONTENT_PATH)
        if (!Array.isArray(thread)) continue
        for (const [threadPosition, part] of thread.entries()) {
            if (!isRecord(part)) continue
            const partMedia = part[THREAD_MEDIA_PROPERTY]
            if (partMedia === undefined) continue
            if (!Array.isArray(partMedia)) {
                throw new DomainInvariantError(
                    'invalid_content',
                    `Thread message ${threadPosition + 1} of media binding ${binding.id} must resolve to an array`
                )
            }
            references.push(
                ...mediaItemReferences(binding, partMedia, threadPosition, index =>
                    appendJsonPointer(
                        THREAD_CONTENT_PATH,
                        threadPosition,
                        THREAD_MEDIA_PROPERTY,
                        index
                    )
                )
            )
        }
    }

    return references
}

function mediaItemReferences(
    binding: Extract<ChannelFieldBinding, { semantic: 'ordered_media' }>,
    media: readonly unknown[],
    threadPosition: number | null,
    contentPathFor: (itemIndex: number) => string
): readonly TargetMediaReference[] {
    const references: TargetMediaReference[] = []
    for (const [itemIndex, item] of media.entries()) {
        if (!isRecord(item)) {
            throw new DomainInvariantError(
                'invalid_content',
                `Media binding ${binding.id} item ${itemIndex} must be an object`
            )
        }

        const assetId = readJsonPointer(item, binding.item.assetIdPath)
        if (typeof assetId !== 'string' || assetId.trim().length === 0) {
            throw new DomainInvariantError(
                'invalid_content',
                `Media binding ${binding.id} item ${itemIndex} must contain a non-blank asset ID`
            )
        }

        const accessibilityText = binding.item.accessibilityTextPath
            ? readJsonPointer(item, binding.item.accessibilityTextPath)
            : undefined
        if (accessibilityText !== undefined && typeof accessibilityText !== 'string') {
            throw new DomainInvariantError(
                'invalid_content',
                `Media binding ${binding.id} item ${itemIndex} accessibility text must be a string`
            )
        }
        if (typeof accessibilityText === 'string' && accessibilityText.trim().length === 0) {
            throw new DomainInvariantError(
                'invalid_content',
                `Media binding ${binding.id} item ${itemIndex} accessibility text must not be blank`
            )
        }

        references.push({
            bindingId: binding.id,
            itemIndex,
            contentPath: contentPathFor(itemIndex),
            assetId: assetId.trim(),
            accessibilityText: accessibilityText === undefined ? null : accessibilityText.trim(),
            role: binding.role ?? null,
            threadPosition,
        })
    }
    return references
}

export function omitTargetMediaAssets(
    profile: ChannelProfileDefinition,
    content: TargetContent,
    omitted: ReadonlySet<string>
): TargetContent {
    if (omitted.size === 0) return content
    const target = structuredClone(content) as Record<string, unknown>
    for (const binding of profile.fieldBindings) {
        if (binding.semantic !== 'ordered_media') continue
        const media = readJsonPointer(target, binding.path)
        if (!Array.isArray(media)) continue
        const kept = withoutOmittedAssets(binding, media, omitted)
        if (kept.length !== media.length) setJsonPointer(target, binding.path, kept)
        // A continuation message whose last attachment expired loses its own media too.
        const thread = readJsonPointer(target, THREAD_CONTENT_PATH)
        if (!Array.isArray(thread)) continue
        for (const part of thread) {
            if (!isRecord(part)) continue
            const partMedia = part[THREAD_MEDIA_PROPERTY]
            if (!Array.isArray(partMedia)) continue
            const keptPart = withoutOmittedAssets(binding, partMedia, omitted)
            if (keptPart.length !== partMedia.length) part[THREAD_MEDIA_PROPERTY] = keptPart
        }
    }
    return target
}

function withoutOmittedAssets(
    binding: Extract<ChannelFieldBinding, { semantic: 'ordered_media' }>,
    media: readonly unknown[],
    omitted: ReadonlySet<string>
): readonly unknown[] {
    return media.filter(item => {
        const assetId = readJsonPointer(item, binding.item.assetIdPath)
        return typeof assetId !== 'string' || !omitted.has(assetId.trim())
    })
}

/**
 * Carries channel content from one profile to another by field meaning, for a channel that
 * changes platform (GH #146). The text stays the first message; a headline the new profile cannot
 * hold opens that text, so nothing written is lost. Media keep their order and descriptions, and
 * the new profile's media lists start empty when there was none. Tags carry across when both
 * profiles have them. Fields with no meaning in the new
 * profile, such as a language hint, are left behind with the previous version.
 */
export function convertTargetContentToProfile(
    content: TargetContent,
    from: ChannelProfileDefinition,
    to: ChannelProfileDefinition
): TargetContent {
    const first = (semantic: ChannelFieldBinding['semantic']) =>
        from.fieldBindings.find(binding => binding.semantic === semantic)
    const textOf = (semantic: 'primary_text' | 'headline' | 'language') => {
        const binding = first(semantic)
        const value = binding === undefined ? undefined : readJsonPointer(content, binding.path)
        return typeof value === 'string' && value.trim() !== '' ? value : undefined
    }
    const headline = textOf('headline')
    const text = textOf('primary_text')
    const language = textOf('language')
    const tagsBinding = first('tags')
    const tagValues =
        tagsBinding === undefined ? undefined : readJsonPointer(content, tagsBinding.path)
    const tags =
        Array.isArray(tagValues) && tagValues.length > 0 ? structuredClone(tagValues) : undefined
    const hasHeadline = to.fieldBindings.some(binding => binding.semantic === 'headline')
    const media: { assetId: string; accessibilityText?: string }[] = []
    for (const binding of from.fieldBindings) {
        if (binding.semantic !== 'ordered_media') continue
        const items = readJsonPointer(content, binding.path)
        if (!Array.isArray(items)) continue
        for (const item of items) {
            const assetId = readJsonPointer(item, binding.item.assetIdPath)
            if (typeof assetId !== 'string' || assetId.trim() === '') continue
            const description = binding.item.accessibilityTextPath
                ? readJsonPointer(item, binding.item.accessibilityTextPath)
                : undefined
            media.push({
                assetId,
                ...(typeof description === 'string' && description.trim() !== ''
                    ? { accessibilityText: description }
                    : {}),
            })
        }
    }

    const target: Record<string, unknown> = {}
    let mediaPlaced = false
    for (const binding of to.fieldBindings) {
        switch (binding.semantic) {
            case 'primary_text': {
                const value =
                    !hasHeadline && headline !== undefined
                        ? [headline, text].filter(part => part !== undefined).join('\n\n')
                        : text
                if (value !== undefined && readJsonPointer(target, binding.path) === undefined)
                    setJsonPointer(target, binding.path, value)
                break
            }
            case 'headline':
                if (headline !== undefined) setJsonPointer(target, binding.path, headline)
                break
            case 'language':
                if (language !== undefined) setJsonPointer(target, binding.path, language)
                break
            case 'ordered_media': {
                const items = mediaPlaced
                    ? []
                    : media.map(item => {
                          const next: Record<string, unknown> = {}
                          setJsonPointer(next, binding.item.assetIdPath, item.assetId)
                          if (
                              item.accessibilityText !== undefined &&
                              binding.item.accessibilityTextPath
                          )
                              setJsonPointer(
                                  next,
                                  binding.item.accessibilityTextPath,
                                  item.accessibilityText
                              )
                          return next
                      })
                mediaPlaced = true
                setJsonPointer(target, binding.path, items)
                break
            }
            case 'tags':
                if (tags !== undefined) setJsonPointer(target, binding.path, tags)
                break
        }
    }
    return target
}

function sourceValueForBinding(
    source: SourceContent,
    binding: ChannelFieldBinding
): unknown | undefined {
    switch (binding.semantic) {
        case 'primary_text':
            return source.body?.text
        case 'headline':
            return source.headline
        case 'language':
            return source.language
        case 'ordered_media':
            return source.media.map(media => {
                const item: Record<string, unknown> = {}
                setJsonPointer(item, binding.item.assetIdPath, media.assetId)
                if (media.accessibilityText !== undefined && binding.item.accessibilityTextPath) {
                    setJsonPointer(
                        item,
                        binding.item.accessibilityTextPath,
                        media.accessibilityText
                    )
                }
                return item
            })
        case 'tags':
            return undefined
    }
}

function setJsonPointer(target: Record<string, unknown>, pointer: string, value: unknown): void {
    const segments = pointer
        .slice(1)
        .split('/')
        .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
    let current = target

    for (const [index, segment] of segments.entries()) {
        if (index === segments.length - 1) {
            current[segment] = value
            return
        }

        const existing = current[segment]
        if (typeof existing === 'object' && existing !== null && !Array.isArray(existing)) {
            current = existing as Record<string, unknown>
            continue
        }

        const next: Record<string, unknown> = {}
        current[segment] = next
        current = next
    }
}

/** RFC 6901 read: the one pointer walk every profile binding resolves through. */
export function readJsonPointer(root: unknown, pointer: string): unknown {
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
        } else if (isRecord(current)) {
            current = current[segment]
        } else {
            return undefined
        }
    }

    return current
}

function appendJsonPointer(pointer: string, ...segments: (number | string)[]): string {
    return [pointer, ...segments.map(segment => String(segment))]
        .map((segment, index) =>
            index === 0 ? segment : segment.replaceAll('~', '~0').replaceAll('/', '~1')
        )
        .join('/')
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** The channel's main text, read through the profile's primary text binding. */
export function readPrimaryTargetText(
    profile: Pick<ChannelProfileDefinition, 'fieldBindings'>,
    content: TargetContent
): string | null {
    const binding = profile.fieldBindings.find(item => item.semantic === 'primary_text')
    const value = binding ? readJsonPointer(content, binding.path) : undefined
    return typeof value === 'string' ? value : null
}
