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

/** The one provider that asks which Page to publish on once the account is approved. */
export const pageChoiceProviderId = 'facebook'
export const pageChoiceParameter = 'facebook_selection'
