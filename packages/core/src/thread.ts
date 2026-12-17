import type { ChannelFieldBinding, ChannelProfileDefinition } from './channel-profile'
import { DomainInvariantError } from './invariants'
import type { ValidationIssue } from './validation'

/** Postdot's authoring envelope, not a remote platform limit. */
export const MAX_THREAD_MESSAGES = 25

/** Where a channel's continuation messages live in its content. */
export const THREAD_CONTENT_PATH = '/thread'

/** The property a continuation message carries its own media in. */
export const THREAD_MEDIA_PROPERTY = 'media'

/** One attachment of a continuation message, in the destination's own item shape. */
export interface ThreadMediaItem {
    readonly assetId: string
    readonly accessibilityText?: string
}

export interface ThreadContinuation {
    readonly text: string
    /**
     * What this message publishes on its own. A message without media keeps working, so a
     * thread written before per-message media reads back unchanged.
     */
    readonly media: readonly ThreadMediaItem[]
}

/**
 * Destination-native continuations leave the reusable source unchanged.
 *
 * Each continuation takes its media limits from the profile's own media field, so a provider
 * package keeps declaring how many attachments a message carries and how long their
 * description may be (ADR-091).
 */
export function withThreadAuthoring(
    profile: ChannelProfileDefinition,
    revision: string,
    maxLength: number
): ChannelProfileDefinition {
    if (profile.execution.kind !== 'built_in')
        throw new DomainInvariantError(
            'invalid_content',
            'Thread authoring requires a native execution contract'
        )
    const schema = profile.contentSchema as Record<string, unknown> & {
        properties: Record<string, unknown>
    }
    const media = threadMediaSchema(profile, schema.properties)
    return {
        ...profile,
        version: profile.version + 1,
        profileHash: `${profile.profileHash}-thread`,
        schemaHash: `${profile.schemaHash}-thread`,
        contentSchema: {
            ...schema,
            properties: {
                ...schema.properties,
                thread: {
                    type: 'array',
                    maxItems: MAX_THREAD_MESSAGES - 1,
                    items: {
                        type: 'object',
                        properties: {
                            text: { type: 'string', minLength: 1, maxLength },
                            ...(media === undefined ? {} : { [THREAD_MEDIA_PROPERTY]: media }),
                        },
                        required: ['text'],
                        additionalProperties: false,
                    },
                },
            },
        },
        capabilities: {
            ...profile.capabilities,
            revision: `${profile.capabilities.revision}-thread`,
        },
        execution: { ...profile.execution, revision },
    }
}

/** The profile's own media array, copied into each continuation message. */
function threadMediaSchema(
    profile: ChannelProfileDefinition,
    properties: Record<string, unknown>
): unknown {
    const binding: ChannelFieldBinding | undefined = profile.fieldBindings.find(
        field => field.semantic === 'ordered_media'
    )
    if (binding === undefined) return undefined
    const property = binding.path.slice(1)
    if (binding.path === '' || !binding.path.startsWith('/') || property.includes('/')) {
        throw new DomainInvariantError(
            'invalid_content',
            'Thread authoring requires a media field at the top level of the content'
        )
    }
    return properties[property]
}

export function readThreadContinuations(
    content: Readonly<Record<string, unknown>>
): readonly ThreadContinuation[] | null {
    if (content.thread === undefined) return []
    if (!Array.isArray(content.thread) || content.thread.length >= MAX_THREAD_MESSAGES) return null
    const result: ThreadContinuation[] = []
    for (const item of content.thread) {
        if (
            !item ||
            typeof item !== 'object' ||
            Array.isArray(item) ||
            Object.keys(item).some(key => key !== 'text' && key !== THREAD_MEDIA_PROPERTY) ||
            typeof item.text !== 'string' ||
            !item.text.trim()
        )
            return null
        const media = readThreadMedia((item as Record<string, unknown>)[THREAD_MEDIA_PROPERTY])
        if (media === null) return null
        result.push({ text: item.text, media })
    }
    return result
}

function readThreadMedia(value: unknown): readonly ThreadMediaItem[] | null {
    if (value === undefined) return []
    if (!Array.isArray(value)) return null
    const media: ThreadMediaItem[] = []
    for (const entry of value) {
        if (
            !entry ||
            typeof entry !== 'object' ||
            Array.isArray(entry) ||
            Object.keys(entry).some(key => key !== 'assetId' && key !== 'accessibilityText')
        )
            return null
        const attachment = entry as Record<string, unknown>
        const assetId = attachment.assetId
        if (typeof assetId !== 'string' || !assetId.trim()) return null
        const accessibilityText = attachment.accessibilityText
        if (
            accessibilityText !== undefined &&
            (typeof accessibilityText !== 'string' || !accessibilityText.trim())
        )
            return null
        media.push({
            assetId: assetId.trim(),
            ...(accessibilityText === undefined
                ? {}
                : { accessibilityText: accessibilityText.trim() }),
        })
    }
    return media
}

export function threadValidationIssues(
    content: Readonly<Record<string, unknown>>,
    validText: (text: string) => boolean
): ValidationIssue[] {
    const thread = readThreadContinuations(content)
    const issue = (path: string): ValidationIssue => ({
        path,
        code: 'content.thread_invalid',
        message: 'Each thread message must contain text within the destination limits',
        severity: 'error',
        source: 'capability',
    })
    if (thread === null) return [issue('/thread')]
    return thread.flatMap((message, index) =>
        validText(message.text) ? [] : [issue(`/thread/${index}/text`)]
    )
}
