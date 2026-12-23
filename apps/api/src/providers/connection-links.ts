import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

import { blueskyConnectionBody } from './bluesky/models'
import { linkedInConnectionBody } from './linkedin/models'
import { mastodonConnectionBody } from './mastodon/models'
import { xConnectionBody } from './x/models'

const application = Type.Object({
    providerApplicationId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
})

/**
 * The providers whose accounts are approved on a page of theirs, with what their start route
 * takes. The others connect with a token and need no link.
 */
const starts = {
    bluesky: blueskyConnectionBody,
    facebook: application,
    instagram: application,
    linkedin: linkedInConnectionBody,
    mastodon: mastodonConnectionBody,
    x: xConnectionBody,
    youtube: application,
} as const

export const connectionLinkDescription =
    'For providers whose accounts are approved on their own page: Bluesky, Facebook, Instagram, LinkedIn, Mastodon, X and YouTube. The link lasts 15 minutes, connects one account to this channel and gives no other access. Bluesky needs handle and Mastodon needs instanceUrl. Read the link to know when the account is connected. The other providers connect with a token.'

export const connectionLinkGuidance =
    'Connects an account that is approved on the provider’s own page: Bluesky (needs handle), Facebook, Instagram, LinkedIn, Mastodon (needs instanceUrl), X or YouTube. Create the channel first, then give the returned url to the person who owns the account. They open it in any browser, without a Postdot account, within 15 minutes. Never open or approve it yourself. Then read getChannelConnectionLink until its state is connected.'

/** Every field a start route may take; the provider of the channel decides which ones it needs. */
export const connectionLinkInputSchema = Type.Object(
    {
        handle: Type.Optional(
            Type.String({
                minLength: 1,
                maxLength: 253,
                description: 'Bluesky: the handle of the account, such as name.bsky.social.',
            })
        ),
        instanceUrl: Type.Optional(
            Type.String({
                minLength: 1,
                maxLength: 2_048,
                description: 'Mastodon: the address of the server the account lives on.',
            })
        ),
        destination: Type.Optional(linkedInConnectionBody.properties.destination),
        providerApplicationId: Type.Optional(
            Type.String({
                minLength: 1,
                maxLength: 128,
                description: 'A saved application to use when the installation has several.',
            })
        ),
    },
    { additionalProperties: false }
)
export type ConnectionLinkInput = Static<typeof connectionLinkInputSchema>

export function connectsThroughLink(providerId: string): boolean {
    return Object.hasOwn(starts, providerId)
}

/** The body for the provider's start route, or the name of the field it is missing. */
export function connectionLinkStart(
    providerId: string,
    input: ConnectionLinkInput
): { readonly body: Record<string, unknown> } | { readonly missing: string } | null {
    if (!connectsThroughLink(providerId)) return null
    const schema = starts[providerId as keyof typeof starts]
    const accepted = new Set(Object.keys(schema.properties))
    const body = Object.fromEntries(Object.entries(input).filter(([key]) => accepted.has(key)))
    if (Value.Check(schema, body)) return { body }
    const required = (schema as { readonly required?: readonly string[] }).required ?? []
    return { missing: required.find(key => body[key] === undefined) ?? 'input' }
}

/** What somebody has to give before the provider's page can open, without the advanced choices. */
export function connectionLinkFields(providerId: string) {
    const schema = starts[providerId as keyof typeof starts]
    const advanced = new Set(['providerApplicationId', 'destination'])
    return {
        properties: Object.fromEntries(
            Object.entries(schema.properties).filter(([name]) => !advanced.has(name))
        ),
        required: (schema as { readonly required?: readonly string[] }).required ?? [],
    }
}

/** The one provider that asks which Page to publish on once the account is approved. */
export const pageChoiceProviderId = 'facebook'
export const pageChoiceParameter = 'facebook_selection'
