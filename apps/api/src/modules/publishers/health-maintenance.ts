import type { EventJournalStore } from '@postdot/db'
import type { ConnectionHealthStore } from '@postdot/db'
import {
    isInvalidOAuthGrant,
    refreshAccessToken,
    type OAuthAuthorizationServer,
    type OAuthClientAuthentication,
} from '@postdot/oauth'

import type {
    ConnectionAttentionNotifier,
    ConnectionMaintainer,
    ConnectionMaintenanceOutcome,
} from './connection-health-runtime'
import type { PublisherRuntime } from './runtime'

/**
 * The two things the health runtime cannot do itself: renew a grant, and tell a person.
 *
 * Renewal is per provider because only the provider's own module knows its token endpoint,
 * its client authentication and what its refresh response can narrow. The providers wired here
 * refresh through the standard OAuth token endpoint with the application Postdot stored, which
 * is the documented mechanism for them. A provider without a renewal keeps its health states,
 * its failure record and its warnings; the publish path still refreshes it when a post is due.
 *
 * The notifier writes one journal event per project the channel serves, with the actor who
 * connected it. Everything after that is the existing notification pipeline: the projection
 * creates the in-app notice, the delivery projection applies each member's preference, and the
 * sender writes the line in the recipient's language.
 */

interface OAuthGrant {
    readonly authorizationServer: OAuthAuthorizationServer
    readonly clientId: string
    readonly clientAuthentication: OAuthClientAuthentication
}

/**
 * The application a credential was connected with, as the provider module resolves it. The
 * deployment environment is the fallback, exactly as it is for publishing.
 */
async function resolveGrant(
    publisher: PublisherRuntime,
    providerId: string,
    providerApplicationId: string | null
): Promise<OAuthGrant | null> {
    if (providerId === 'linkedin') {
        const resolved = await publisher.resolveLinkedInOAuth(providerApplicationId)
        return resolved === undefined
            ? null
            : {
                  authorizationServer: resolved.authorizationServer,
                  clientId: resolved.clientId,
                  clientAuthentication: resolved.clientAuthentication,
              }
    }
    if (providerId === 'x') {
        const resolved = await publisher.resolveXOAuth(providerApplicationId)
        return resolved === undefined
            ? null
            : {
                  authorizationServer: resolved.authorizationServer,
                  clientId: resolved.clientId,
                  clientAuthentication: resolved.clientAuthentication,
              }
    }
    // Anything else needs its provider module's own renewal, which runs inside the publish
    // execution today: Meta's self-refreshing long-lived token, TikTok and Pinterest rotations,
    // YouTube's authorization and the AT Protocol session.
    return null
}

function failureOutcome(error: unknown): ConnectionMaintenanceOutcome {
    if (isInvalidOAuthGrant(error)) {
        return {
            outcome: 'reconnect_required',
            detail: 'The platform no longer accepts the connection',
        }
    }
    return { outcome: 'failed', detail: 'The platform could not be reached' }
}

export function createConnectionMaintainer(publisher: PublisherRuntime): ConnectionMaintainer {
    return {
        async maintain({ record, maintenance }): Promise<ConnectionMaintenanceOutcome> {
            if (maintenance.kind === 'keep_alive') {
                // No supported provider documents a grant that a read keeps alive today; the
                // documented mechanism everywhere else is the refresh below.
                return { outcome: 'unsupported' }
            }
            if (record.projectId === null) return { outcome: 'unsupported' }
            return publisher.credentialStore.withPublisherCredentialRefresh(
                record.projectId,
                record.credentialId,
                async context => {
                    if (context === null) return { outcome: 'reconnect_required' }
                    const refreshToken = context.secrets.refreshToken
                    if (refreshToken === null) return { outcome: 'reconnect_required' }
                    const grant = await resolveGrant(
                        publisher,
                        record.providerId,
                        context.credential.providerApplicationId ?? null
                    )
                    if (grant === null) return { outcome: 'unsupported' }
                    try {
                        const refreshed = await refreshAccessToken({
                            authorizationServer: grant.authorizationServer,
                            clientId: grant.clientId,
                            clientAuthentication: grant.clientAuthentication,
                            refreshToken,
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
                                outcome: 'reconnect_required',
                                detail: 'The connection changed while it was being renewed',
                            }
                        }
                        return {
                            outcome: 'refreshed',
                            accessTokenExpiresInSeconds: refreshed.expiresInSeconds,
                            refreshTokenRotated:
                                refreshed.refreshToken !== null &&
                                refreshed.refreshToken !== refreshToken,
                        }
                    } catch (error) {
                        return failureOutcome(error)
                    }
                }
            )
        },
    }
}

export function createConnectionAttentionNotifier(input: {
    readonly journal: Pick<EventJournalStore, 'append'>
    readonly store: Pick<ConnectionHealthStore, 'listChannelProjectsForCredential'>
}): ConnectionAttentionNotifier {
    return {
        async notify({ record, channels, health, reason, at }) {
            const attention = reason === 'failing' ? 'failing' : 'reconnect'
            for (const channel of channels) {
                await input.journal.append({
                    projectId: channel.projectId,
                    actorId: record.connectedByActorId,
                    name: 'channel.connection.attention',
                    version: 1,
                    subject: { type: 'channel', id: channel.channelId },
                    payload: {
                        channelName: channel.channelName,
                        providerId: record.providerId,
                        attention,
                        reconnectAt: health.reconnectAt,
                    },
                    occurredAt: at,
                })
            }
        },
    }
}
