import { Type } from 'typebox'

import type { PublisherRuntime } from '../modules/publishers/runtime'

// The settings API retains its public callback field names.
export const applicationCallbackFields = {
    xCallbackUri: Type.String({ minLength: 1 }),
    facebookCallbackUri: Type.String({ minLength: 1 }),
    instagramCallbackUri: Type.String({ minLength: 1 }),
    youtubeCallbackUri: Type.String({ minLength: 1 }),
}

export function presentApplicationCallbacks(publisher: PublisherRuntime) {
    return {
        xCallbackUri: publisher.xCallbackUri,
        facebookCallbackUri: publisher.facebookCallbackUri,
        instagramCallbackUri: publisher.instagramCallbackUri,
        youtubeCallbackUri: publisher.youtubeCallbackUri,
    }
}

const readinessSchema = Type.Union([
    Type.Literal('ready'),
    Type.Literal('not_configured'),
    Type.Literal('unavailable'),
])

export const oauthReadinessSchema = Type.Object({
    instagram: readinessSchema,
    facebook: readinessSchema,
    linkedin: readinessSchema,
    bluesky: readinessSchema,
    x: readinessSchema,
})

export async function readOAuthReadiness(publisher: PublisherRuntime) {
    const readiness = async (resolve: () => Promise<unknown>) => {
        try {
            return (await resolve()) === undefined
                ? ('not_configured' as const)
                : ('ready' as const)
        } catch {
            return 'unavailable' as const
        }
    }
    const [linkedin, bluesky, x, facebook, instagram] = await Promise.all([
        readiness(() => publisher.resolveLinkedInApplication()),
        readiness(() => publisher.resolveBlueskyApplication()),
        readiness(() => publisher.resolveXApplication()),
        readiness(() => publisher.resolveFacebookApplication()),
        readiness(() => publisher.resolveInstagramApplication()),
    ])
    return { linkedin, bluesky, x, facebook, instagram }
}
