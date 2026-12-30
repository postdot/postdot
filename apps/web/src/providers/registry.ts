import type { ChannelListItem } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import { blueskyProvider } from './bluesky/definition'
import type { ProviderDefinition } from './contract'
import { dailydevProvider } from './dailydev/definition'
import { devtoProvider } from './devto/definition'
import { discordProvider } from './discord/definition'
import { discourseProvider } from './discourse/definition'
import { facebookProvider } from './facebook/definition'
import { ghostProvider } from './ghost/definition'
import { hashnodeProvider } from './hashnode/definition'
import { instagramProvider } from './instagram/definition'
import { lemmyProvider } from './lemmy/definition'
import { linkedinProvider } from './linkedin/definition'
import { mastodonProvider } from './mastodon/definition'
import { matrixProvider } from './matrix/definition'
import { mediumProvider } from './medium/definition'
import { micropubProvider } from './micropub/definition'
import { misskeyProvider } from './misskey/definition'
import { mobilePersonalChannel } from './mobile/personal-channel'
import { nostrProvider } from './nostr/definition'
import { ntfyPersonalChannel, type PersonalChannelDescriptor } from './ntfy/personal-channel'
import { pinterestProvider } from './pinterest/definition'
import { pixelfedProvider } from './pixelfed/definition'
import { redditProvider } from './reddit/definition'
import { slackProvider } from './slack/definition'
import { telegramProvider } from './telegram/definition'
import { telegramPersonalChannel } from './telegram/personal-channel'
import { threadsProvider } from './threads/definition'
import { tiktokProvider } from './tiktok/definition'
import { wordpressProvider } from './wordpress/definition'
import { xProvider } from './x/definition'
import { youtubeProvider } from './youtube/definition'

export type BuiltInProviderId =
    | typeof linkedinProvider.id
    | typeof blueskyProvider.id
    | typeof mastodonProvider.id
    | typeof misskeyProvider.id
    | typeof pixelfedProvider.id
    | typeof redditProvider.id
    | typeof mediumProvider.id
    | typeof slackProvider.id
    | typeof matrixProvider.id
    | typeof discourseProvider.id
    | typeof pinterestProvider.id
    | typeof micropubProvider.id
    | typeof xProvider.id
    | typeof discordProvider.id
    | typeof telegramProvider.id
    | typeof facebookProvider.id
    | typeof instagramProvider.id
    | typeof dailydevProvider.id
    | typeof devtoProvider.id
    | typeof ghostProvider.id
    | typeof hashnodeProvider.id
    | typeof wordpressProvider.id
    | typeof threadsProvider.id
    | typeof youtubeProvider.id
    | typeof tiktokProvider.id
    | typeof lemmyProvider.id
    | typeof nostrProvider.id

export const installedProviders: readonly (ProviderDefinition & {
    readonly id: BuiltInProviderId
})[] = [
    linkedinProvider,
    blueskyProvider,
    mastodonProvider,
    misskeyProvider,
    pixelfedProvider,
    redditProvider,
    mediumProvider,
    slackProvider,
    matrixProvider,
    discourseProvider,
    pinterestProvider,
    micropubProvider,
    xProvider,
    discordProvider,
    telegramProvider,
    facebookProvider,
    instagramProvider,
    dailydevProvider,
    devtoProvider,
    ghostProvider,
    hashnodeProvider,
    wordpressProvider,
    threadsProvider,
    youtubeProvider,
    tiktokProvider,
    lemmyProvider,
    nostrProvider,
]

export function createProviderRegistry(definitions: readonly ProviderDefinition[]) {
    const byId = new Map<string, ProviderDefinition>()
    for (const definition of definitions) {
        if (!definition.id.trim() || byId.has(definition.id))
            throw new Error('Provider identities must be nonblank and unique')
        byId.set(definition.id, definition)
    }
    return {
        get: (id: string | undefined) => (id === undefined ? undefined : byId.get(id)),
        forExecution: (execution: ChannelListItem['execution'] | undefined) =>
            execution?.kind === 'built_in' ? byId.get(execution.contractId) : undefined,
    }
}
export const providerRegistry = createProviderRegistry(installedProviders)

export function providerForProfile(profile: unknown) {
    if (typeof profile !== 'object' || profile === null || !('execution' in profile))
        return undefined
    const execution = profile.execution
    return typeof execution === 'object' &&
        execution !== null &&
        'kind' in execution &&
        execution.kind === 'built_in' &&
        'contractId' in execution &&
        typeof execution.contractId === 'string'
        ? providerRegistry.get(execution.contractId)
        : undefined
}
export function providerField(kind: string) {
    return installedProviders
        .flatMap(provider => providerRegistry.get(provider.id)?.fields ?? [])
        .find(field => field.kind === kind)
}

export function providerTextRule(algorithm: string | null | undefined) {
    return installedProviders
        .map(provider => providerRegistry.get(provider.id)?.text)
        .find(text => text?.algorithm === algorithm)
}

export const defaultFirstCommentProvider = blueskyProvider.id

export type { PersonalChannelDescriptor } from './ntfy/personal-channel'

const emailPersonalChannel: PersonalChannelDescriptor = {
    id: 'email',
    kind: 'account',
    label: m.personal_notifications_channel_email,
    fields: [],
    summary: () => '',
}

export const personalChannelDescriptors: ReadonlyMap<string, PersonalChannelDescriptor> = new Map([
    [emailPersonalChannel.id, emailPersonalChannel],
    [ntfyPersonalChannel.id, ntfyPersonalChannel],
    [telegramPersonalChannel.id, telegramPersonalChannel],
    [mobilePersonalChannel.id, mobilePersonalChannel],
])
