import { Type, type Static } from 'typebox'

/**
 * GIF picker model and the per-channel delivery decision.
 *
 * A GIF is a provider reference, never a stored file: the post carries the provider's media
 * URL. Whether a channel receives the GIF as a link or as an uploaded file is decided per
 * channel, because platforms differ and because only the key holder may accept the provider's
 * terms for the upload path.
 */

export const gifProviders = ['klipy'] as const

export type GifProvider = (typeof gifProviders)[number]

/**
 * Platforms whose client renders a linked GIF as an animation: Bluesky builds a link card from
 * the URL in the post text, Discord unfurls it. Every other platform shows a static preview, so
 * the GIF needs a file of its own there.
 */
export const gifLinkProviderIds: readonly string[] = ['bluesky', 'discord']

export function gifLinkRenders(providerId: string): boolean {
    return gifLinkProviderIds.includes(providerId)
}

/** One picked GIF, as the provider described it. */
export const gifReferenceSchema = Type.Object(
    {
        provider: Type.Union(gifProviders.map(provider => Type.Literal(provider))),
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
