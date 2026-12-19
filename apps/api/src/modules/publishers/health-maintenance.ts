import { createNetworkControlledFetcher } from '@postdot/custom-http'
import type {
    ConnectionHealthStore,
    EventJournalStore,
    PublisherCredentialRefreshContext,
} from '@postdot/db'
import { InstagramOAuthError } from '@postdot/instagram'
import { isInvalidOAuthGrant, refreshAccessToken } from '@postdot/oauth'
import {
    ThreadsOAuthError,
    normalizeThreadsAccessToken,
    refreshThreadsAccessToken,
    THREADS_MAX_RESPONSE_BYTES,
    type ThreadsFetcher,
} from '@postdot/threads'

import { parseInstagramProviderSession } from '../../providers/instagram/session'
import { resolveProviderGrantRenewal } from '../../providers/registry'
import { parseThreadsProviderSession } from '../../providers/threads/session'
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
 * grant (Instagram, Threads) renews with the token itself, reusing the exact guarded renewal
 * the publication worker performs: the same issuance session, the same minimum token age, the
 * same refusal to renew Unified or already-expired tokens. A provider this job cannot renew
 * returns `unsupported`, which the runtime counts without spending provider-call budget on it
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

const reconnectDetail = 'The platform no longer accepts the connection'

function failureOutcome(error: unknown): ConnectionMaintenanceOutcome {
    if (isInvalidOAuthGrant(error)) {
        return { outcome: 'reconnect_required', detail: reconnectDetail }
    }
    return { outcome: 'failed', detail: 'The platform could not be reached' }
}

/**
 * Marks the presented grant reconnect-required and reports the revision that mark committed:
 * a number when this renewal changed the credential, null when a concurrent reconnect had
 * already replaced it (the rejection belongs to the superseded grant), and undefined when
 * the context could not say. The runtime records health against exactly that revision.
 */
async function markReconnectRequired(
    context: PublisherCredentialRefreshContext
): Promise<number | null | undefined> {
    try {
        const committed = await context.markReconnectRequired()
        return typeof committed === 'number' || committed === null ? committed : undefined
    } catch {
        return undefined
    }
}

export interface ConnectionMaintainerOptions {
    /** Transport for the Threads self-renewal; defaults to the controlled fetcher. */
    readonly threadsFetcher?: ThreadsFetcher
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
                        return { outcome: 'reconnect_required', detail: reconnectDetail }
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
                                detail: reconnectDetail,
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
 * The Meta renewal: the long-lived token refreshes itself. The guards mirror the Instagram
 * publication worker exactly, because the job must never spend the one renewal a token gets
 * wider than the worker would: unknown issuance, Unified tokens and tokens under a day old
 * are left to publish (unsupported here), while a token with no known expiry or a past one
 * can only be reconnected.
 */
async function renewAccessTokenGrant(
    publisher: PublisherRuntime,
    options: ConnectionMaintainerOptions,
    providerId: string,
    context: PublisherCredentialRefreshContext
): Promise<ConnectionMaintenanceOutcome> {
    if (providerId === 'instagram') {
        const session = parseInstagramProviderSession(context.secrets.providerSession)
        if (session === null) return { outcome: 'unsupported' }
        const expiresAt = context.credential.expiresAt
        const now = context.now()
        if (expiresAt === null) {
            if (
                session.nonExpiring === true &&
                session.graphOrigin === 'https://graph.facebook.com' &&
                session.issuedAt <= now
            )
                return { outcome: 'unsupported' }
            return { outcome: 'reconnect_required', detail: reconnectDetail }
        }
        if (expiresAt <= now) return { outcome: 'reconnect_required', detail: reconnectDetail }
        // Unified tokens are not renewed by the direct Instagram refresh API.
        if (session.graphOrigin === 'https://graph.facebook.com') return { outcome: 'unsupported' }
        if (now - session.issuedAt < 24 * 60 * 60 * 1000) return { outcome: 'unsupported' }

        const resolved = await publisher
            .resolveInstagramApplication(context.credential.providerApplicationId ?? null)
            .catch(() => undefined)
        if (resolved === undefined) return { outcome: 'unsupported' }
        let refreshed
        try {
            refreshed = await resolved.oauth.refresh({
                accessToken: context.secrets.accessToken,
                issuedAt: session.issuedAt,
                expiresAt,
            })
        } catch (error) {
            const code = error instanceof InstagramOAuthError ? error.code : null
            if (code === 'token_invalid' || code === 'token_expired') {
                const credentialRevision = await markReconnectRequired(context)
                return {
                    outcome: 'reconnect_required',
                    detail: reconnectDetail,
                    credentialRevision,
                }
            }
            if (code === 'token_too_new') return { outcome: 'unsupported' }
            return { outcome: 'failed', detail: 'The platform could not be reached' }
        }
        const replaced = await context.replaceTokens({
            accessToken: refreshed.accessToken,
            // The provider grants no refresh token; none is invented.
            refreshToken: null,
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: refreshed.issuedAt,
                appScopedId: session.appScopedId,
                accountType: session.accountType,
            }),
            expiresAt: refreshed.expiresAt,
        })
        if (replaced.kind !== 'updated') return { outcome: 'conflict' }
        return {
            outcome: 'refreshed',
            accessTokenExpiresInSeconds: refreshed.expiresInSeconds,
            refreshTokenRotated: false,
            credentialRevision: replaced.revision,
        }
    }

    if (providerId === 'threads') {
        const expiresAt = context.credential.expiresAt
        if (expiresAt !== null && expiresAt <= context.now())
            return { outcome: 'reconnect_required', detail: reconnectDetail }
        const session = parseThreadsProviderSession(context.secrets.providerSession)
        if (session === null) return { outcome: 'unsupported' }
        if (context.now() - session.issuedAt < 24 * 60 * 60 * 1000)
            return { outcome: 'unsupported' }
        let accessToken: string
        try {
            accessToken = normalizeThreadsAccessToken(context.secrets.accessToken)
        } catch {
            return { outcome: 'reconnect_required', detail: reconnectDetail }
        }
        let refreshed
        try {
            refreshed = await refreshThreadsAccessToken(
                { accessToken },
                {
                    fetcher:
                        options.threadsFetcher ??
                        createNetworkControlledFetcher({
                            maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
                        }),
                    now: context.now,
                }
            )
        } catch (error) {
            const code = error instanceof ThreadsOAuthError ? error.code : null
            if (code === 'unauthorized' || code === 'token_invalid') {
                const credentialRevision = await markReconnectRequired(context)
                return {
                    outcome: 'reconnect_required',
                    detail: reconnectDetail,
                    credentialRevision,
                }
            }
            return { outcome: 'failed', detail: 'The platform could not be reached' }
        }
        const replaced = await context.replaceTokens({
            accessToken: refreshed.accessToken,
            refreshToken: null,
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: context.now(),
                userId: session.userId,
            }),
            expiresAt: refreshed.expiresAt,
        })
        if (replaced.kind !== 'updated') return { outcome: 'conflict' }
        return {
            outcome: 'refreshed',
            accessTokenExpiresInSeconds: refreshed.expiresInSeconds,
            refreshTokenRotated: false,
            credentialRevision: replaced.revision,
        }
    }

    return { outcome: 'unsupported' }
}

export function createConnectionAttentionNotifier(input: {
    readonly journal: Pick<EventJournalStore, 'append'>
    readonly store: Pick<ConnectionHealthStore, 'listChannelProjectsForCredential'>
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
