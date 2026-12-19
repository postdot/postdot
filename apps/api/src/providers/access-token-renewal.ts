import type { PublisherCredentialRefreshContext } from '@postdot/db'

import type { ConnectionMaintenanceOutcome } from '../modules/publishers/connection-health-runtime'
import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { ProviderFetcher } from './worker-context'

/**
 * The contract for a provider whose `access_token` grant renews with the token itself.
 *
 * Each such provider module owns its renewal under `providers/<provider>/` (ADR-091): the
 * issuance-session guards, the provider's own refresh call and error codes, and the stored
 * session it writes back. The shared health job stays neutral — it resolves the renewal
 * through the registry (`renewProviderAccessTokenGrant`) and only consumes the outcome.
 *
 * A renewal writes through `context.replaceTokens`, the credential store's revision fence:
 * if that write reports anything but `updated`, the renewal returns `conflict` and the job
 * records nothing, because a newer grant is already stored. The outcome carries the committed revision for subsequent health writes.
 */

/**
 * Marks the presented grant reconnect-required and reports the revision that mark committed:
 * a number when this renewal changed the credential, null when a concurrent reconnect had
 * already replaced it (the rejection belongs to the superseded grant), and undefined when
 * the context could not say. The runtime records health against exactly that revision.
 */
export async function markReconnectRequired(
    context: PublisherCredentialRefreshContext
): Promise<number | null | undefined> {
    try {
        const committed = await context.markReconnectRequired()
        return typeof committed === 'number' || committed === null ? committed : undefined
    } catch {
        return undefined
    }
}

export const providerGrantReconnectDetail = 'The platform no longer accepts the connection'
export const providerGrantUnavailableDetail = 'The platform could not be reached'

export interface ProviderAccessTokenRenewalInput {
    readonly publisher: PublisherRuntime
    readonly context: PublisherCredentialRefreshContext
    /** Transport override for a renewal that accepts one; a provider defaults its own. */
    readonly fetcher?: ProviderFetcher
}

export interface ProviderAccessTokenRenewal {
    renewAccessTokenGrant(
        input: ProviderAccessTokenRenewalInput
    ): Promise<ConnectionMaintenanceOutcome>
}
