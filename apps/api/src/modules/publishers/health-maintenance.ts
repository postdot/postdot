import type {
    ConnectionHealthStore,
    EventJournalStore,
    PublisherCredentialRefreshContext,
} from '@postdot/db'
import { isInvalidOAuthGrant, refreshAccessToken } from '@postdot/oauth'

import {
    markReconnectRequired,
    providerGrantReconnectDetail,
    providerGrantUnavailableDetail,
} from '../../providers/access-token-renewal'
import {
    renewProviderAccessTokenGrant,
    resolveProviderGrantRenewal,
} from '../../providers/registry'
import type { ProviderFetcher } from '../../providers/worker-context'
import type {
    ConnectionAttentionNotifier,
    ConnectionMaintainer,
    ConnectionMaintenanceOutcome,
} from './connection-health-runtime'
import type { PublisherRuntime } from './runtime'

/**
 * The two things the health runtime cannot do itself: renew a grant, and tell a person.
 *
 * Renewal follows the policy the provider declared. A `refresh_token` grant renews at the
 * standard OAuth token endpoint the registry resolves for that provider. An `access_token`
 * grant renews with the token itself through the renewal its provider module declares
 * (resolved by the registry; ADR-091): the same issuance-session guards and minimum token
 * age as the guarded renewal the publication worker performs. This module names no
 * provider. A provider this job cannot renew returns `unsupported`, which the runtime
 * counts without spending provider-call budget on it
 * and without ever calling it a rejected credential: its publish path still refreshes it when
 * a post is due.
 *
 * A renewal whose write loses the revision race (someone else refreshed, or a person
 * reconnected the account while the provider call was in flight) is `conflict`: benign. The
 * stored grant is newer than the one just presented, so the job records nothing against it.
 *
 * The notifier writes one journal event per project the channel serves, with the actor who
 * connected it. Everything after that is the existing notification pipeline: the projection
 * creates the in-app notice, the delivery projection applies each member's preference, and the
 * sender writes the line in the recipient's language.
 */

function failureOutcome(error: unknown): ConnectionMaintenanceOutcome {
    if (isInvalidOAuthGrant(error)) {
        return { outcome: 'reconnect_required', detail: providerGrantReconnectDetail }
    }
    return { outcome: 'failed', detail: providerGrantUnavailableDetail }
}

export interface ConnectionMaintainerOptions {
    /**
     * Transport override for a provider self-renewal that accepts one; the provider's own
     * controlled fetcher is the default.
     */
    readonly accessTokenRenewalFetcher?: ProviderFetcher
}

export function createConnectionMaintainer(
    publisher: PublisherRuntime,
    options: ConnectionMaintainerOptions = {}
): ConnectionMaintainer {
    return {
        async maintain({ record, maintenance, policy }): Promise<ConnectionMaintenanceOutcome> {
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
                    if (policy.refresh === 'access_token')
                        return renewAccessTokenGrant(publisher, options, record.providerId, context)
                    if (policy.refresh !== 'refresh_token') return { outcome: 'unsupported' }

                    const grant = await resolveProviderGrantRenewal(
                        publisher,
                        record.providerId,
                        context.credential.providerApplicationId ?? null
                    )
                    if (grant === null) return { outcome: 'unsupported' }
                    const refreshToken = context.secrets.refreshToken
                    if (refreshToken === null)
                        return {
                            outcome: 'reconnect_required',
                            detail: providerGrantReconnectDetail,
                        }
                    let refreshed
                    try {
                        refreshed = await refreshAccessToken({
                            authorizationServer: grant.authorizationServer,
                            clientId: grant.clientId,
                            clientAuthentication: grant.clientAuthentication,
                            refreshToken,
                        })
                    } catch (error) {
                        if (isInvalidOAuthGrant(error)) {
                            const credentialRevision = await markReconnectRequired(context)
                            return {
                                outcome: 'reconnect_required',
                                detail: providerGrantReconnectDetail,
                                credentialRevision,
                            }
                        }
                        return failureOutcome(error)
                    }
                    const expiresAt =
                        refreshed.expiresInSeconds === null
                            ? null
                            : context.now() + refreshed.expiresInSeconds * 1000
                    const replaced = await context.replaceTokens({
                        accessToken: refreshed.accessToken,
                        refreshToken: refreshed.refreshToken ?? undefined,
                        expiresAt,
                    })
                    if (replaced.kind !== 'updated') return { outcome: 'conflict' }
                    return {
                        outcome: 'refreshed',
                        accessTokenExpiresInSeconds: refreshed.expiresInSeconds,
                        refreshTokenRotated:
                            refreshed.refreshToken !== null &&
                            refreshed.refreshToken !== refreshToken,
                        credentialRevision: replaced.revision,
                    }
                }
            )
        },
    }
}

/**
 * Delegates to the self-renewal the provider module declares, resolved by the registry
 * (ADR-091). The issuance-session guards, the refresh call and the session a renewal
 * writes back stay with that provider; this job only consumes the outcome, and a
 * provider without a declared renewal is `unsupported`.
 */
async function renewAccessTokenGrant(
    publisher: PublisherRuntime,
    options: ConnectionMaintainerOptions,
    providerId: string,
    context: PublisherCredentialRefreshContext
): Promise<ConnectionMaintenanceOutcome> {
    return renewProviderAccessTokenGrant({
        providerId,
        publisher,
        context,
        fetcher: options.accessTokenRenewalFetcher,
    })
}

export function createConnectionAttentionNotifier(input: {
    readonly journal: Pick<EventJournalStore, 'append'>
    readonly store: Pick<ConnectionHealthStore, 'listChannelProjectsForCredential'>
    /** Postdot itself noticed: the history must not name whoever connected the account. */
    readonly systemActor: (projectId: string, at: number) => Promise<string | null>
}): ConnectionAttentionNotifier {
    return {
        async notify({ record, channels, health, at }) {
            const attention = health.state === 'failing' ? 'failing' : 'reconnect'
            // Every project is attempted: one failing append must not silence the rest. The
            // count returned tells the runtime what landed: a partial delivery still marks
            // the credential notified (a retry would duplicate the projects that received
            // the alert), while zero deliveries throws so the runtime leaves it unmarked
            // and a later tick retries the whole alert.
            let delivered = 0
            let failure: unknown
            for (const channel of channels) {
                try {
                    await input.journal.append({
                        projectId: channel.projectId,
                        actorId:
                            (await input.systemActor(channel.projectId, at)) ??
                            record.connectedByActorId,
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
                    delivered += 1
                } catch (error) {
                    failure ??= error
                }
            }
            if (delivered === 0 && failure !== undefined) throw failure
            return delivered
        },
    }
}
