import { Type, type Static } from 'typebox'

import type { ChannelProfileDefinition } from './channel-profile'

/**
 * GIF picker model and the per-channel delivery decision.
 *
 * A GIF is a provider reference, never a stored file: the post carries the provider's media
 * URL. Whether a channel receives the GIF as a link or as an uploaded file is decided per
 * channel, because platforms differ and because only the key holder may accept the provider's
 * terms for the upload path.
 */

/**
 * The GIF search services Postdot can talk to. A self-hoster registers the key, so the choice
 * is theirs: Klipy asks for a platform registration, GIPHY hands out a developer key in a
 * couple of minutes.
 */
export const gifProviderSchema = Type.Union([Type.Literal('klipy'), Type.Literal('giphy')])

export type GifProvider = Static<typeof gifProviderSchema>

/** Every provider, for surfaces that offer the choice and for stored values to be checked. */
export const gifProviders = ['klipy', 'giphy'] as const satisfies readonly GifProvider[]

/** Klipy, so an installation that stored a key before GIPHY existed keeps searching. */
export const defaultGifProvider: GifProvider = 'klipy'

/**
 * What a provider requires beside its results. The terms of both name the search placeholder
 * verbatim and want the service's own name on every GIF, so the values travel with the results
 * rather than living in each surface.
 */
export interface GifProviderAttribution {
    readonly searchPlaceholder: string
    readonly siteName: string
    readonly siteUrl: string
}

export const gifProviderAttributions: Record<GifProvider, GifProviderAttribution> = {
    klipy: {
        searchPlaceholder: 'Search KLIPY',
        siteName: 'KLIPY',
        siteUrl: 'https://klipy.com',
    },
    giphy: {
        searchPlaceholder: 'Search GIPHY',
        siteName: 'GIPHY',
        siteUrl: 'https://giphy.com',
    },
}

export function gifProviderAttribution(provider: GifProvider): GifProviderAttribution {
    return gifProviderAttributions[provider]
}

/**
 * Platforms whose client renders a linked GIF as an animation: Bluesky builds a link card from
 * the URL in the post text, Discord unfurls it. Every other platform shows a static preview, so
 * the GIF needs a file of its own there.
 */
export const gifLinkProviderIds: readonly string[] = ['bluesky', 'discord']

export function gifLinkRenders(providerId: string): boolean {
    return gifLinkProviderIds.includes(providerId)
}

/**
 * Platforms whose adapter can take the GIF bytes and hand them to the platform's own media
 * pipeline. Everywhere else the GIF stays a link or is left out with a reason, never a broken
 * half applied upload.
 */
export const gifUploadProviderIds: readonly string[] = ['x', 'mastodon', 'telegram', 'linkedin']

export function gifUploadSupported(providerId: string): boolean {
    return gifUploadProviderIds.includes(providerId)
}

/** One picked GIF, as the provider described it. */
export const gifReferenceSchema = Type.Object(
    {
        provider: gifProviderSchema,
        id: Type.String({ minLength: 1, maxLength: 200 }),
        url: Type.String({ minLength: 1, maxLength: 2_048 }),
        title: Type.String({ maxLength: 500 }),
        previewUrl: Type.String({ maxLength: 2_048 }),
        width: Type.Optional(Type.Integer({ minimum: 1, maximum: 100_000 })),
        height: Type.Optional(Type.Integer({ minimum: 1, maximum: 100_000 })),
    },
    { additionalProperties: false }
)

export type GifReference = Static<typeof gifReferenceSchema>

export const gifDeliveryKinds = ['link', 'reupload', 'omitted'] as const

export type GifDeliveryKind = (typeof gifDeliveryKinds)[number]

/**
 * Why a channel got no GIF. Each reason is a message key the surfaces translate; the codes stay
 * stable so a publication result recorded today still reads correctly later.
 */
export const gifOmissionReasons = [
    /** The platform needs a file and the channel has not opted in to download and re-upload. */
    'reupload_not_enabled',
    /** The platform needs a file, the channel opted in, and the download or upload failed. */
    'reupload_failed',
    /** The post text leaves no room for the link. */
    'no_room',
    /** The platform needs a file and Postdot cannot hand this profile a GIF it can upload. */
    'provider_not_supported',
    /** The channel's own attachments already fill the one media slot this post can carry. */
    'attachment_conflict',
] as const

export type GifOmissionReason = (typeof gifOmissionReasons)[number]

export type GifDelivery =
    | { readonly delivery: 'link' }
    | { readonly delivery: 'reupload' }
    | { readonly delivery: 'omitted'; readonly reason: GifOmissionReason }

export interface GifDeliveryInput {
    readonly providerId: string
    /** The channel's opt-in, off unless the key holder turned it on. */
    readonly reuploadEnabled: boolean
}

/**
 * How this channel receives the GIF. A link is always preferred: it rehosts nothing and is what
 * the provider's terms allow. The upload path is reached only where a link does not animate and
 * only for a channel that opted in.
 */
export function decideGifDelivery(input: GifDeliveryInput): GifDelivery {
    if (gifLinkRenders(input.providerId)) return { delivery: 'link' }
    if (!gifUploadSupported(input.providerId))
        return { delivery: 'omitted', reason: 'provider_not_supported' }
    return input.reuploadEnabled
        ? { delivery: 'reupload' }
        : { delivery: 'omitted', reason: 'reupload_not_enabled' }
}

/** Characters a link needs on top of the URL: one separating space. */
const linkOverhead = 1

/**
 * The post text with the GIF link appended, or null when the profile is too short to hold it.
 * The caller keeps its own text when the result would exceed the platform's limit.
 */
export function appendGifLink(text: string, url: string, limit: number): string | null {
    const separator = text.trim() === '' ? '' : ' '
    const next = `${text}${separator}${url}`
    const room = limit - linkOverhead
    return next.length <= room ? next : null
}

/** The provider a built-in profile publishes to; a custom profile has no provider here. */
export function gifProviderOfProfile(profile: ChannelProfileDefinition): string {
    const execution = profile.execution
    return execution.kind === 'built_in' ? execution.contractId : ''
}

/** Profile paths that can carry the GIF on this platform. */
interface GifTargets {
    /** A property the platform reads as a link card, when the profile declares it. */
    readonly linkCard: string | null
    /** Where the post text lives, so the platform that unfurls a URL can be given one. */
    readonly text: string | null
}

function gifTargetsFor(profile: ChannelProfileDefinition): GifTargets {
    const schema = profile.contentSchema
    const properties =
        isRecord(schema) && isRecord(schema.properties) ? schema.properties : undefined
    // Bluesky reads `/external` as `app.bsky.embed.external`, so the URL becomes a card there.
    const linkCard =
        properties !== undefined &&
        isRecord(properties.external) &&
        isRecord(properties.external.properties) &&
        isRecord(properties.external.properties.uri)
            ? '/external'
            : null
    const textBinding = profile.fieldBindings.find(binding => binding.semantic === 'primary_text')
    return { linkCard, text: textBinding?.path ?? null }
}

/** The binding that owns the text path, so its capability can be looked up. */
function textBindingIdOf(profile: ChannelProfileDefinition, path: string): string {
    return profile.fieldBindings.find(binding => binding.path === path)?.id ?? ''
}

/**
 * The card record the platform's schema asks for. Bluesky's lexicon requires a title and a
 * description beside the address, so both carry the provider's own description of the GIF.
 */
function linkCardOf(
    profile: ChannelProfileDefinition,
    gif: GifReference
): Readonly<Record<string, unknown>> {
    const schema = profile.contentSchema
    const properties =
        isRecord(schema) && isRecord(schema.properties) && isRecord(schema.properties.external)
            ? schema.properties.external
            : undefined
    const declared =
        properties !== undefined && isRecord(properties.properties)
            ? properties.properties
            : undefined
    const label = gif.title.trim() === '' ? 'GIF' : gif.title.trim()
    return {
        uri: gif.url,
        ...(declared !== undefined && 'title' in declared ? { title: label.slice(0, 3000) } : {}),
        ...(declared !== undefined && 'description' in declared
            ? { description: label.slice(0, 10_000) }
            : {}),
    }
}

export interface GifTargetContentInput {
    readonly content: Readonly<Record<string, unknown>>
    readonly profile: ChannelProfileDefinition
    readonly gif: GifReference
    /** The channel's opt-in, off unless the key holder turned it on. */
    readonly reuploadEnabled: boolean
}

export interface GifTargetContentResult {
    readonly content: Readonly<Record<string, unknown>>
    readonly delivery: GifDeliveryKind
    readonly omittedReason: GifOmissionReason | null
}

/**
 * Seeds this channel's content from the post's GIF, and says how the channel will receive it.
 *
 * A platform that animates a link gets the link in the shape it reads: a link card property, or
 * the post text where the platform unfurls URLs. A platform that needs a file keeps its content
 * untouched here; the worker downloads and uploads the GIF at publish time, and only when the
 * channel opted in. Nothing is written when the channel gets no GIF, so the omission is the
 * recorded decision rather than a half applied one.
 */
export function applyGifToTargetContent(input: GifTargetContentInput): GifTargetContentResult {
    const decided = decideGifDelivery({
        providerId: gifProviderOfProfile(input.profile),
        reuploadEnabled: input.reuploadEnabled,
    })
    if (decided.delivery === 'omitted')
        return {
            content: input.content,
            delivery: 'omitted',
            omittedReason: decided.reason,
        }
    if (decided.delivery === 'reupload')
        return { content: input.content, delivery: 'reupload', omittedReason: null }

    const targets = gifTargetsFor(input.profile)
    if (targets.linkCard !== null)
        return {
            content: withJsonPointer(
                input.content,
                targets.linkCard,
                linkCardOf(input.profile, input.gif)
            ),
            delivery: 'link',
            omittedReason: null,
        }
    if (targets.text === null)
        return {
            content: input.content,
            delivery: 'omitted',
            omittedReason: 'provider_not_supported',
        }

    const textPath = targets.text
    const current = readJsonPointer(input.content, textPath)
    // The platform's own limit for the field that carries the text, when the profile states
    // one. Null means the native maximum is unknown, so the conservative default applies.
    const textField = input.profile.capabilities.textFields.find(
        field => field.bindingId === textBindingIdOf(input.profile, textPath)
    )
    const limit = textField?.maxLength ?? 2_000
    const next = appendGifLink(typeof current === 'string' ? current : '', input.gif.url, limit)
    if (next === null)
        return { content: input.content, delivery: 'omitted', omittedReason: 'no_room' }
    return {
        content: withJsonPointer(input.content, textPath, next),
        delivery: 'link',
        omittedReason: null,
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function segments(pointer: string): string[] {
    return pointer
        .split('/')
        .slice(1)
        .map(segment => segment.replaceAll('~1', '/').replaceAll('~0', '~'))
}

function readJsonPointer(root: unknown, pointer: string): unknown {
    let current: unknown = root
    for (const segment of segments(pointer)) {
        if (!isRecord(current)) return undefined
        current = current[segment]
    }
    return current
}

/** A copy with one pointer set, so the caller's content is never mutated in place. */
function withJsonPointer(
    root: Readonly<Record<string, unknown>>,
    pointer: string,
    value: unknown
): Readonly<Record<string, unknown>> {
    const next = structuredClone(root) as Record<string, unknown>
    const path = segments(pointer)
    let current = next
    for (const [index, segment] of path.entries()) {
        if (index === path.length - 1) {
            current[segment] = value
            break
        }
        const existing = current[segment]
        if (isRecord(existing)) {
            current = existing
            continue
        }
        const created: Record<string, unknown> = {}
        current[segment] = created
        current = created
    }
    return next
}
