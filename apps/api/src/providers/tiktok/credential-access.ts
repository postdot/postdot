import {
    parseTikTokClientCredentials,
    readTikTokProfile,
    refreshTikTokToken,
    tiktokPublishingScopes,
    type TikTokFetcher,
} from '@postdot/tiktok'

import type { PublisherRuntime } from '../../modules/publishers/runtime'

type CredentialRefreshFn = Pick<
    PublisherRuntime['credentialStore'],
    'withPublisherCredentialRefresh'
>['withPublisherCredentialRefresh']

export type TikTokAccessResult =
    | { readonly kind: 'ready'; readonly accessToken: string }
    | { readonly kind: 'reconnect' }
    | { readonly kind: 'retry' }

export async function resolveTikTokAccessToken(input: {
    readonly projectId: string
    readonly credentialId: string
    readonly expectedOpenId: string
    readonly fetcher: TikTokFetcher
    readonly withPublisherCredentialRefresh: CredentialRefreshFn
    readonly signal?: AbortSignal
}): Promise<TikTokAccessResult> {
    return input.withPublisherCredentialRefresh(
        input.projectId,
        input.credentialId,
        async current => {
            if (
                !current ||
                current.credential.state !== 'active' ||
                current.credential.externalAccountId !== input.expectedOpenId ||
                !tiktokPublishingScopes.every(scope => current.credential.scopes.includes(scope))
            ) {
                return { kind: 'reconnect' } as const
            }
            const now = current.now()
            if (
                current.credential.expiresAt !== null &&
                current.credential.expiresAt > now + 120_000
            ) {
                return { kind: 'ready', accessToken: current.secrets.accessToken } as const
            }
            const clientCredentials = parseTikTokClientCredentials(current.secrets.providerSession)
            const refreshToken = current.secrets.refreshToken
            if (!refreshToken || !clientCredentials) {
                // A directly connected token without a stored expiry stays usable
                // until TikTok rejects it; the worker then asks for a reconnect.
                return current.credential.expiresAt === null
                    ? ({ kind: 'ready', accessToken: current.secrets.accessToken } as const)
                    : ({ kind: 'reconnect' } as const)
            }
            const refreshed = await refreshTikTokToken({
                ...clientCredentials,
                refreshToken,
                fetcher: input.fetcher,
                ...(input.signal ? { signal: input.signal } : {}),
            })
            if (!refreshed.ok) {
                if (
                    refreshed.outcome.code === 'unauthorized' ||
                    refreshed.outcome.code === 'forbidden'
                ) {
                    await current.markReconnectRequired()
                    return { kind: 'reconnect' } as const
                }
                return { kind: 'retry' } as const
            }
            const profile = await readTikTokProfile({
                accessToken: refreshed.value.accessToken,
                fetcher: input.fetcher,
                ...(input.signal ? { signal: input.signal } : {}),
            })
            if (!profile.ok) {
                return profile.outcome.code === 'unauthorized' ||
                    profile.outcome.code === 'forbidden'
                    ? ({ kind: 'reconnect' } as const)
                    : ({ kind: 'retry' } as const)
            }
            if (profile.value.openId !== input.expectedOpenId) {
                await current.markReconnectRequired()
                return { kind: 'reconnect' } as const
            }
            const expiresAt =
                refreshed.value.expiresInSeconds === null
                    ? null
                    : now + refreshed.value.expiresInSeconds * 1000
            if (expiresAt !== null && !Number.isSafeInteger(expiresAt))
                return { kind: 'retry' } as const
            const saved = await current.replaceTokens({
                accessToken: refreshed.value.accessToken,
                refreshToken: refreshed.value.refreshToken ?? refreshToken,
                expiresAt,
            })
            return saved.kind === 'updated'
                ? ({ kind: 'ready', accessToken: refreshed.value.accessToken } as const)
                : ({ kind: 'retry' } as const)
        },
        input.signal
    )
}
