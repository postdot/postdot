import type { TSchema } from 'typebox'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import { connectionLinkFields, connectsThroughLink } from './connection-links'
import { dailydevConnectionBody } from './dailydev/models'
import { devtoConnectionBody } from './devto/models'
import { discordConnectionBody } from './discord/models'
import { discourseConnectionBody } from './discourse/models'
import { ghostConnectionBody } from './ghost/models'
import { hashnodeConnectionBody } from './hashnode/models'
import { lemmyConnectionBody } from './lemmy/models'
import { matrixConnectionBody } from './matrix/models'
import { mediumConnectionBody } from './medium/models'
import { micropubConnectionBody } from './micropub/models'
import { misskeyConnectionBody } from './misskey/models'
import { nostrConnectionBody } from './nostr/models'
import { pinterestConnectionBody } from './pinterest/models'
import { pixelfedConnectionBody } from './pixelfed/models'
import { redditConnectionBody } from './reddit/models'
import { slackConnectionBody } from './slack/models'
import { telegramConnectionBody } from './telegram/models'
import { threadsConnectionBody } from './threads/models'
import { tiktokConnectionBody } from './tiktok/models'
import { wordpressConnectionBody } from './wordpress/models'

/** The body each token connection route takes, by the provider in its address. */
const tokenBodies = {
    dailydev: dailydevConnectionBody,
    devto: devtoConnectionBody,
    discord: discordConnectionBody,
    discourse: discourseConnectionBody,
    ghost: ghostConnectionBody,
    hashnode: hashnodeConnectionBody,
    lemmy: lemmyConnectionBody,
    matrix: matrixConnectionBody,
    medium: mediumConnectionBody,
    micropub: micropubConnectionBody,
    misskey: misskeyConnectionBody,
    nostr: nostrConnectionBody,
    pinterest: pinterestConnectionBody,
    pixelfed: pixelfedConnectionBody,
    reddit: redditConnectionBody,
    slack: slackConnectionBody,
    telegram: telegramConnectionBody,
    threads: threadsConnectionBody,
    tiktok: tiktokConnectionBody,
    wordpress: wordpressConnectionBody,
} as const

function fieldsOf(schema: {
    readonly properties: Readonly<Record<string, TSchema>>
    readonly required?: readonly string[]
}) {
    return Object.entries(schema.properties).map(([name, value]) => {
        const field = value as { readonly type?: string; readonly writeOnly?: boolean }
        return {
            name,
            required: schema.required?.includes(name) ?? false,
            secret: field.writeOnly === true,
            kind:
                field.type === 'array'
                    ? ('list' as const)
                    : field.type === 'integer' || field.type === 'number'
                      ? ('number' as const)
                      : ('text' as const),
        }
    })
}

/** What a client needs to know to connect any channel, without knowing any network. */
export async function readConnectionForm(providerId: string, publisher: PublisherRuntime) {
    if (Object.hasOwn(tokenBodies, providerId))
        return {
            method: 'token' as const,
            ready: true,
            fields: fieldsOf(tokenBodies[providerId as keyof typeof tokenBodies]),
        }
    if (!connectsThroughLink(providerId)) return undefined
    const applications: Partial<Record<string, () => Promise<unknown>>> = {
        bluesky: () => publisher.resolveBlueskyApplication(),
        facebook: () => publisher.resolveFacebookApplication(),
        instagram: () => publisher.resolveInstagramApplication(),
        linkedin: () => publisher.resolveLinkedInApplication(),
        x: () => publisher.resolveXApplication(),
        youtube: () => publisher.resolveYouTubeApplication(),
    }
    const application = applications[providerId]
    const ready =
        application === undefined ||
        (await application().then(
            found => found !== undefined,
            () => false
        ))
    return { method: 'link' as const, ready, fields: fieldsOf(connectionLinkFields(providerId)) }
}
