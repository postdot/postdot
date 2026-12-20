import Type, { type Static } from 'typebox'

import type { ChannelProfileDefinition } from './channel-profile'

/**
 * Composer writing help (proposals only): the schemas of the stateless assist endpoint and the
 * pure warning checks the Studio and the API share. The assistant proposes a text; the person
 * accepts it in the composer, which applies it through the same reducer actions as typing.
 * Nothing here calls a model or persists anything.
 */

export const composerAssistActions = [
    'improve',
    'fix-grammar',
    'shorten',
    'fit-channel',
    'change-tone',
    'translate',
    'adapt-channel',
    'custom',
] as const
export type ComposerAssistAction = (typeof composerAssistActions)[number]

export const composerAssistActionSchema = Type.Union([
    Type.Literal('improve'),
    Type.Literal('fix-grammar'),
    Type.Literal('shorten'),
    Type.Literal('fit-channel'),
    Type.Literal('change-tone'),
    Type.Literal('translate'),
    Type.Literal('adapt-channel'),
    Type.Literal('custom'),
])

/** The longest freeform instruction a custom proposal accepts. */
export const composerAssistCustomInstructionMaxLength = 500

/** The longest generated alt text a proposal may carry. */
export const composerAssistAltTextMaxLength = 1000

export const composerAssistTones = ['professional', 'casual', 'enthusiastic', 'serious'] as const
export type ComposerAssistTone = (typeof composerAssistTones)[number]

export const composerAssistToneSchema = Type.Union([
    Type.Literal('professional'),
    Type.Literal('casual'),
    Type.Literal('enthusiastic'),
    Type.Literal('serious'),
])

/** The text field a proposal targets. */
export const composerAssistFieldSchema = Type.Union([Type.Literal('title'), Type.Literal('body')])
export type ComposerAssistField = Static<typeof composerAssistFieldSchema>

/** Where the text lives: the shared post text or one channel's own version. */
export const composerAssistScopeSchema = Type.Union([
    Type.Object({ kind: Type.Literal('shared') }),
    Type.Object({
        kind: Type.Literal('channel'),
        /** The composition target id, so an accept edits exactly this channel version. */
        targetId: Type.String({ minLength: 1, maxLength: 100 }),
        channelId: Type.String({ minLength: 1, maxLength: 100 }),
        channelName: Type.String({ minLength: 1, maxLength: 200 }),
    }),
])
export type ComposerAssistScope = Static<typeof composerAssistScopeSchema>

/** A channel the shared text must also satisfy, for adapt-channel and fit-channel. */
export const composerAssistChannelConstraintSchema = Type.Object({
    targetId: Type.String({ minLength: 1, maxLength: 100 }),
    channelId: Type.String({ minLength: 1, maxLength: 100 }),
    channelName: Type.String({ minLength: 1, maxLength: 200 }),
    /** Plain character limit of the channel body, when the profile declares one. */
    maxLength: Type.Optional(Type.Integer({ minimum: 1, maximum: 100000 })),
})
export type ComposerAssistChannelConstraint = Static<typeof composerAssistChannelConstraintSchema>

export const composerAssistRequestSchema = Type.Object({
    action: composerAssistActionSchema,
    projectId: Type.String({ minLength: 1, maxLength: 100 }),
    scope: composerAssistScopeSchema,
    field: composerAssistFieldSchema,
    /** The current full text of the field. */
    text: Type.String({ minLength: 1, maxLength: 20000 }),
    /** The selected range inside `text`, when the action targets a selection. */
    selection: Type.Optional(
        Type.Object({
            start: Type.Integer({ minimum: 0 }),
            end: Type.Integer({ minimum: 1 }),
        })
    ),
    /** change-tone only. */
    tone: Type.Optional(composerAssistToneSchema),
    /** translate only: a locale code such as `fr` or `ar`. */
    targetLanguage: Type.Optional(Type.String({ minLength: 2, maxLength: 12 })),
    /**
     * custom only: what the person asked the writing help to do with the text. The bound
     * lives in the schema; the service also requires it (non-blank) for a custom request,
     * because the schema alone cannot say "required when action is custom".
     */
    instruction: Type.Optional(
        Type.String({ minLength: 1, maxLength: composerAssistCustomInstructionMaxLength })
    ),
    /** fit-channel and adapt-channel: the channels whose limits the text must satisfy. */
    channels: Type.Optional(
        Type.Array(composerAssistChannelConstraintSchema, { minItems: 1, maxItems: 20 })
    ),
})
export type ComposerAssistRequest = Static<typeof composerAssistRequestSchema>

export const composerAssistWarningCodes = [
    'over-limit',
    'links-changed',
    'mentions-changed',
] as const
export type ComposerAssistWarningCode = (typeof composerAssistWarningCodes)[number]

export const composerAssistWarningSchema = Type.Object({
    code: Type.Union([
        Type.Literal('over-limit'),
        Type.Literal('links-changed'),
        Type.Literal('mentions-changed'),
    ]),
    /** The channel whose limit is exceeded, for over-limit. */
    channelName: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    /** The link the proposal removed or replaced, for links-changed. */
    from: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
    /** The link the proposal added or replaced it with, for links-changed. */
    to: Type.Optional(Type.String({ minLength: 1, maxLength: 2048 })),
})
export type ComposerAssistWarning = Static<typeof composerAssistWarningSchema>

/** One channel version proposed by adapt-channel. */
export const composerAssistVersionSchema = Type.Object({
    targetId: Type.String({ minLength: 1, maxLength: 100 }),
    channelId: Type.String({ minLength: 1, maxLength: 100 }),
    channelName: Type.String({ minLength: 1, maxLength: 200 }),
    proposedText: Type.String({ maxLength: 20000 }),
    warnings: Type.Array(composerAssistWarningSchema, { maxItems: 10 }),
})
export type ComposerAssistVersion = Static<typeof composerAssistVersionSchema>

export const composerAssistProposalSchema = Type.Union([
    Type.Object({
        kind: Type.Literal('single'),
        action: composerAssistActionSchema,
        scope: composerAssistScopeSchema,
        field: composerAssistFieldSchema,
        /** The text the proposal replaces: the selection, or the whole field. */
        originalText: Type.String({ maxLength: 20000 }),
        proposedText: Type.String({ maxLength: 20000 }),
        warnings: Type.Array(composerAssistWarningSchema, { maxItems: 10 }),
        /** custom only: the instruction the proposal followed, echoed for the card. */
        instruction: Type.Optional(
            Type.String({ minLength: 1, maxLength: composerAssistCustomInstructionMaxLength })
        ),
    }),
    Type.Object({
        kind: Type.Literal('adapt'),
        action: Type.Literal('adapt-channel'),
        scope: composerAssistScopeSchema,
        field: composerAssistFieldSchema,
        originalText: Type.String({ maxLength: 20000 }),
        versions: Type.Array(composerAssistVersionSchema, { minItems: 1, maxItems: 20 }),
    }),
])
export type ComposerAssistProposal = Static<typeof composerAssistProposalSchema>

const urlPattern = /https?:\/\/[^\s…)\]]+/giu
const mentionPattern = /(?:^|\s)@([\p{L}\p{N}_.-]+)/giu

function matchedTexts(pattern: RegExp, text: string): string[] {
    return [...text.matchAll(pattern)].map(match => match[0])
}

function sortedMatches(pattern: RegExp, text: string): string[] {
    return matchedTexts(pattern, text)
        .map(match => match.toLowerCase())
        .toSorted()
}

/**
 * The warnings a proposal carries, computed from the original and proposed text alone:
 * a channel limit the proposal exceeds, and links or mentions the proposal dropped or added.
 * The Studio shows its own exact counts beside these hints; weighted platform rules stay
 * a Studio concern.
 */
export function composerAssistWarnings(
    originalText: string,
    proposedText: string,
    channels: readonly { readonly channelName: string; readonly maxLength?: number }[] = []
): ComposerAssistWarning[] {
    const warnings: ComposerAssistWarning[] = []
    for (const channel of channels) {
        if (channel.maxLength !== undefined && proposedText.length > channel.maxLength) {
            warnings.push({ code: 'over-limit', channelName: channel.channelName })
        }
    }
    const originalLinks = matchedTexts(urlPattern, originalText)
    const proposedLinks = matchedTexts(urlPattern, proposedText)
    if (
        originalLinks
            .map(link => link.toLowerCase())
            .toSorted()
            .join('') !==
        proposedLinks
            .map(link => link.toLowerCase())
            .toSorted()
            .join('')
    ) {
        // Name the links that changed so the person can check them: pair a removed link
        // with an added one by position, and list any unpaired side on its own.
        const removed = originalLinks.filter(link => !proposedLinks.includes(link))
        const added = proposedLinks.filter(link => !originalLinks.includes(link))
        const pairs = Math.min(removed.length, added.length)
        for (let index = 0; index < pairs && warnings.length < 6; index++) {
            warnings.push({ code: 'links-changed', from: removed[index], to: added[index] })
        }
        for (let index = pairs; index < removed.length && warnings.length < 6; index++) {
            warnings.push({ code: 'links-changed', from: removed[index] })
        }
        for (let index = pairs; index < added.length && warnings.length < 6; index++) {
            warnings.push({ code: 'links-changed', to: added[index] })
        }
    }
    if (
        sortedMatches(mentionPattern, originalText).join('') !==
        sortedMatches(mentionPattern, proposedText).join('')
    ) {
        warnings.push({ code: 'mentions-changed' })
    }
    return warnings
}

/** The text a selection targets: the selected range when valid, otherwise the whole text. */
export function composerAssistTargetText(
    text: string,
    selection: { readonly start: number; readonly end: number } | undefined
): { readonly originalText: string; readonly start: number; readonly end: number } {
    if (
        selection !== undefined &&
        selection.start >= 0 &&
        selection.end > selection.start &&
        selection.end <= text.length
    ) {
        return {
            originalText: text.slice(selection.start, selection.end),
            start: selection.start,
            end: selection.end,
        }
    }
    return { originalText: text, start: 0, end: text.length }
}

function schemaLimitAtPath(schema: unknown, path: string): number | undefined {
    let node: unknown = schema
    for (const rawSegment of path.split('/').slice(1)) {
        const segment = rawSegment.replace(/~1/gu, '/').replace(/~0/gu, '~')
        if (Array.isArray(node)) {
            if (!/^\d+$/u.test(segment)) return undefined
            node = node[Number(segment)]
        } else if (typeof node === 'object' && node !== null) {
            const record = node as Record<string, unknown>
            const properties = record.properties
            node =
                typeof properties === 'object' &&
                properties !== null &&
                segment in (properties as Record<string, unknown>)
                    ? (properties as Record<string, unknown>)[segment]
                    : record[segment]
        } else {
            return undefined
        }
        if (node === undefined) return undefined
    }
    if (typeof node !== 'object' || node === null) return undefined
    const limit = (node as Record<string, unknown>).maxLength
    return typeof limit === 'number' && Number.isSafeInteger(limit) && limit > 0 ? limit : undefined
}

/**
 * The plain character limit a channel profile declares for the field: the least of the content
 * schema limit at the bound path and the text capability limit. A weighted-length field carries
 * no plain limit. The server resolves this from the stored active profile; a client-sent limit
 * is never authoritative.
 */
export function composerAssistChannelLimit(
    profile: ChannelProfileDefinition,
    field: ComposerAssistField
): number | undefined {
    const wanted = field === 'title' ? 'headline' : 'primary_text'
    const binding =
        profile.fieldBindings.find(item => item.semantic === wanted) ??
        profile.fieldBindings.find(item => item.semantic === 'primary_text')
    if (binding === undefined) return undefined
    const capability = profile.capabilities.textFields.find(item => item.bindingId === binding.id)
    if (capability?.maxWeightedLength !== undefined && capability.maxWeightedLength !== null) {
        return undefined
    }
    const candidates = [
        schemaLimitAtPath(profile.contentSchema, binding.path),
        capability?.maxLength ?? undefined,
    ].filter((value): value is number => value !== undefined)
    return candidates.length === 0 ? undefined : Math.min(...candidates)
}

/**
 * Asks for alt text for one attached project image. The filename, media type, any text
 * already written and the post text are context for the fallback when the configured
 * model cannot see the image; none of them is trusted as authoritative about the picture.
 */
export const composerAssistAltTextRequestSchema = Type.Object({
    projectId: Type.String({ minLength: 1, maxLength: 100 }),
    assetId: Type.String({ minLength: 1, maxLength: 100 }),
    filename: Type.Optional(Type.String({ maxLength: 500 })),
    mimeType: Type.Optional(Type.String({ maxLength: 100 })),
    /** Alt text already written for this attachment, when the person asks to replace it. */
    accessibilityText: Type.Optional(Type.String({ maxLength: 1000 })),
    /** The post text the image attaches to, as context for the fallback description. */
    postText: Type.Optional(Type.String({ maxLength: 20000 })),
})
export type ComposerAssistAltTextRequest = Static<typeof composerAssistAltTextRequestSchema>

/** One generated alt text, returned for the person to review in the alt-text field. */
export const composerAssistAltTextProposalSchema = Type.Object({
    assetId: Type.String({ minLength: 1, maxLength: 100 }),
    proposedText: Type.String({ minLength: 1, maxLength: composerAssistAltTextMaxLength }),
})
export type ComposerAssistAltTextProposal = Static<typeof composerAssistAltTextProposalSchema>

/**
 * Bounds a model's alt-text answer for the field: trimmed, one pair of wrapping quotes
 * removed, whitespace runs collapsed, and cut at the alt-text limit on a word boundary
 * when possible. An answer with nothing left answers as an empty string.
 */
export function composerAssistAltText(value: string): string {
    let text = value.trim().replace(/\s+/gu, ' ')
    if (text.length >= 2) {
        const first = text[0]
        const last = text[text.length - 1]
        if ((first === '"' || first === "'") && last === first) text = text.slice(1, -1).trim()
    }
    if (text.length <= composerAssistAltTextMaxLength) return text
    const cut = text.slice(0, composerAssistAltTextMaxLength)
    const boundary = cut.lastIndexOf(' ')
    return (boundary > 0 ? cut.slice(0, boundary) : cut).trim()
}

/** Splices a proposed text into the field at the range the request targeted. */
export function composerAssistApplyProposal(
    text: string,
    range: { readonly start: number; readonly end: number },
    proposedText: string
): string {
    return text.slice(0, range.start) + proposedText + text.slice(range.end)
}
