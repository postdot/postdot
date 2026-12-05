import type { ChannelFieldBinding, ChannelProfileDefinition } from './channel-profile'
import { ChannelProfileCompiler } from './channel-profile'
import { DomainInvariantError } from './invariants'
import type { SourceContent } from './source-content'
import { hasValidationErrors, type ValidationResult, validationFailure } from './validation'

export type TargetContent = Readonly<Record<string, unknown>>

export interface TargetMediaReference {
    readonly bindingId: string
    readonly itemIndex: number
    readonly contentPath: string
    readonly assetId: string
    readonly accessibilityText: string | null
    readonly role: string | null
}

/**
 * Maps only Postdot-owned source semantics. Provider-specific fields must be
 * supplied as an explicit target override by the caller.
 */
export function adaptSourceContentToProfile(
    source: SourceContent,
    profile: ChannelProfileDefinition
): TargetContent {
    const target: Record<string, unknown> = {}

    for (const binding of profile.fieldBindings) {
        const value = sourceValueForBinding(source, binding)
        if (value !== undefined) setJsonPointer(target, binding.path, value)
    }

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
 */
export function extractTargetMediaReferences(
    profile: ChannelProfileDefinition,
    content: TargetContent
): readonly TargetMediaReference[] {
    const references: TargetMediaReference[] = []

    for (const binding of profile.fieldBindings) {
        if (binding.semantic !== 'ordered_media') continue

        const media = readJsonPointer(content, binding.path)
        if (media === undefined) continue
        if (!Array.isArray(media)) {
            throw new DomainInvariantError(
                'invalid_content',
                `Media binding ${binding.id} must resolve to an array`
            )
        }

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
                contentPath: appendJsonPointer(binding.path, itemIndex),
                assetId: assetId.trim(),
                accessibilityText:
                    accessibilityText === undefined ? null : accessibilityText.trim(),
                role: binding.role ?? null,
            })
        }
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
        const kept = media.filter(item => {
            const assetId = readJsonPointer(item, binding.item.assetIdPath)
            return typeof assetId !== 'string' || !omitted.has(assetId.trim())
        })
        if (kept.length !== media.length) setJsonPointer(target, binding.path, kept)
    }
    return target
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

function readJsonPointer(root: unknown, pointer: string): unknown {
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
