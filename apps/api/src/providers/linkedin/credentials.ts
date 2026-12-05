import {
    refreshAccessToken,
    type OAuthAuthorizationServer,
    type OAuthClientAuthentication,
} from '@postdot/oauth'

import { permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type { BuiltInProviderExecutionInput } from '../../modules/workflow/providers/registry'

export interface LinkedInOAuthConfiguration {
    readonly authorizationServer: OAuthAuthorizationServer
    readonly clientId: string
    readonly clientAuthentication: OAuthClientAuthentication
}

export async function prepareLinkedInAccessToken(
    execution: Pick<BuiltInProviderExecutionInput, 'credentials' | 'signal' | 'assertActive'>,
    target: { readonly projectId: string; readonly credentialId: string },
    oauthConfiguration: {
        readonly oauth: LinkedInOAuthConfiguration | undefined
        readonly resolveOAuth?: (
            providerApplicationId: string | null
        ) => Promise<LinkedInOAuthConfiguration | undefined>
    }
) {
    return execution.credentials.withPublisherCredentialRefresh(
        target.projectId,
        target.credentialId,
        async context => {
            if (!context)
                return {
                    kind: 'failed',
                    outcome: permanentFailure('The publisher credential is unavailable'),
                } as const
            const secrets = context.secrets
            const oauth = oauthConfiguration.resolveOAuth
                ? await oauthConfiguration.resolveOAuth(
                      context.credential.providerApplicationId ?? null
                  )
                : oauthConfiguration.oauth

            let accessToken = secrets.accessToken
            const refreshToken = secrets.refreshToken
            try {
                if (
                    context.credential.expiresAt !== null &&
                    context.credential.expiresAt <= context.now()
                ) {
                    if (refreshToken === null || oauth === undefined) {
                        await context.markReconnectRequired()
                        return {
                            kind: 'failed',
                            outcome: permanentFailure(
                                'The publisher credential requires reconnection'
                            ),
                        } as const
                    }

                    const refreshed = await refreshAccessToken({
                        authorizationServer: oauth.authorizationServer,
                        clientId: oauth.clientId,
                        clientAuthentication: oauth.clientAuthentication,
                        refreshToken,
                        fetcher: effectFetcher(execution.signal, undefined, execution.assertActive),
                    })
                    const expiresAt =
                        refreshed.expiresInSeconds === null
                            ? null
                            : context.now() + refreshed.expiresInSeconds * 1000
                    const replaced = await context.replaceTokens({
                        accessToken: refreshed.accessToken,
                        refreshToken: refreshed.refreshToken ?? undefined,
                        expiresAt,
                    })
                    if (replaced.kind !== 'updated') {
                        return {
                            kind: 'failed',
                            outcome: permanentFailure(
                                'The publisher credential could not be refreshed'
                            ),
                        } as const
                    }
                    accessToken = refreshed.accessToken
                }
            } catch {
                if (!execution.signal?.aborted) await context.markReconnectRequired()
                return {
                    kind: 'failed',
                    outcome: permanentFailure('The publisher credential could not be refreshed'),
                } as const
            }

            return {
                kind: 'ready',
                accessToken,
                markReconnectRequired: context.markReconnectRequired,
            } as const
        },
        execution.signal
    )
}
