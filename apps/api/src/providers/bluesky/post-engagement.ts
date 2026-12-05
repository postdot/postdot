import { blueskyEngagement, hasBlueskyEngagementScope } from '@postdot/bluesky'

import { invalidPinTarget, reconnectToPin, type ProviderPostEngagement } from '../pin-contract'
import { restoreCredentialBlueskySession } from './credential-session'

export function blueskyPlatformEngagement(action: 'like' | 'repost'): ProviderPostEngagement {
    const hasScope = (scopes: readonly string[]) => hasBlueskyEngagementScope(scopes, action)
    return {
        id: 'bluesky',
        supportsRemoteEngagement: true,
        hasScope,
        recheckBeforeUndo: true,
        async open(target, context) {
            const protocol = blueskyEngagement(
                target.externalAccountId,
                target.externalId,
                action,
                target.actionReference
            )
            if (!protocol) return invalidPinTarget()
            const restored = await restoreCredentialBlueskySession({
                projectId: target.projectId,
                credentialId: target.credentialId,
                accountId: target.externalAccountId,
                credentials: context.publisher.credentialStore,
                resolveOAuth: context.publisher.resolveBlueskyOAuth,
                signal: context.signal,
            })
            const grant = await restored.session.getTokenInfo()
            if (
                restored.session.did !== target.externalAccountId ||
                !hasScope(grant.scope.split(/\s+/))
            )
                return reconnectToPin()
            return {
                ...protocol,
                fetcher: (path, init) => restored.session.fetchHandler(path, init),
            }
        },
    }
}
