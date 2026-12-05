import type { OAuthFetcher } from '@postdot/oauth'
import {
    readYouTubeChannel,
    refreshYouTubeAuthorization,
    youtubePublishingScopes,
} from '@postdot/youtube'

import type { PublisherRuntime } from '../../modules/publishers/runtime'

type ResolvedYouTubeApplication = NonNullable<
    Awaited<ReturnType<PublisherRuntime['resolveYouTubeApplication']>>
>

type CredentialRefreshFn = Pick<
    PublisherRuntime['credentialStore'],
    'withPublisherCredentialRefresh'
>['withPublisherCredentialRefresh']

export type YouTubeAccessResult =
    | { readonly kind: 'ready'; readonly accessToken: string }
    | { readonly kind: 'reconnect' }
    | { readonly kind: 'retry' }

export async function resolveYouTubeAccessToken(input: {
    readonly projectId: string
    readonly credentialId: string
    readonly expectedChannelId: string
    readonly application: ResolvedYouTubeApplication
    readonly fetcher: OAuthFetcher
    readonly withPublisherCredentialRefresh: CredentialRefreshFn
    readonly signal?: AbortSignal
}): Promise<YouTubeAccessResult> {
    return input.withPublisherCredentialRefresh(
        input.projectId,
        input.credentialId,
        async current => {
            if (
                !current ||
                current.credential.state !== 'active' ||
                current.credential.externalAccountId !== input.expectedChannelId ||
                current.credential.providerApplicationId !== input.application.applicationId ||
                !youtubePublishingScopes.every(scope => current.credential.scopes.includes(scope))
            ) {
                return { kind: 'reconnect' } as const
            }
            if (
                current.credential.expiresAt !== null &&
                current.credential.expiresAt > current.now() + 120_000
            ) {
                return { kind: 'ready', accessToken: current.secrets.accessToken } as const
            }
            if (!current.secrets.refreshToken) return { kind: 'reconnect' } as const
            const refreshed = await refreshYouTubeAuthorization({
                ...input.application,
                refreshToken: current.secrets.refreshToken,
                fetcher: input.fetcher,
                signal: input.signal,
            })
            if (refreshed.kind === 'reconnect-required') {
                await current.markReconnectRequired()
                return { kind: 'reconnect' } as const
            }
            if (refreshed.kind !== 'refreshed') return { kind: 'retry' } as const
            const refreshedChannel = await readYouTubeChannel({
                accessToken: refreshed.tokens.accessToken,
                fetcher: input.fetcher,
                signal: input.signal,
            })
            if (refreshedChannel.kind === 'unconfirmed' || refreshedChannel.kind === 'throttled') {
                return { kind: 'retry' } as const
            }
            if (
                refreshedChannel.kind !== 'found' ||
                refreshedChannel.channel.id !== input.expectedChannelId
            ) {
                await current.markReconnectRequired()
                return { kind: 'reconnect' } as const
            }
            const expiresAt = current.now() + (refreshed.tokens.expiresInSeconds ?? 0) * 1000
            if (!Number.isSafeInteger(expiresAt)) return { kind: 'retry' } as const
            const saved = await current.replaceTokens({
                accessToken: refreshed.tokens.accessToken,
                refreshToken: refreshed.tokens.refreshToken,
                expiresAt,
            })
            return saved.kind === 'updated'
                ? ({ kind: 'ready', accessToken: refreshed.tokens.accessToken } as const)
                : ({ kind: 'retry' } as const)
        },
        input.signal
    )
}
