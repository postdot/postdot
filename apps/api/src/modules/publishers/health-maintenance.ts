import type { EventJournalStore } from '@postdot/db'
import type { ConnectionHealthStore } from '@postdot/db'
import { isInvalidOAuthGrant, refreshAccessToken } from '@postdot/oauth'

import { resolveProviderGrantRenewal } from '../../providers/registry'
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
 * its client authentication and what its refresh response can narrow. The registry names the
 * providers whose renewal is the standard OAuth token endpoint with the application Postdot
 * stored, which is the documented mechanism for them. A provider without a renewal keeps its health states,
 * its failure record and its warnings; the publish path still refreshes it when a post is due.
 *
 * The notifier writes one journal event per project the channel serves, with the actor who
 * connected it. Everything after that is the existing notification pipeline: the projection
 * creates the in-app notice, the delivery projection applies each member's preference, and the
 * sender writes the line in the recipient's language.
 */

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
                    const grant = await resolveProviderGrantRenewal(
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
