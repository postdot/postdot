import { blueskyPin, hasBlueskyPinScope } from '@postdot/bluesky'

import { invalidPinTarget, reconnectToPin, type ProviderPin } from '../pin-contract'
import { restoreCredentialBlueskySession } from './credential-session'

export const blueskyPlatformPin: ProviderPin = {
    id: 'bluesky',
    supportsRemotePin: true,
    replacesPrevious: true,
    hasScope: hasBlueskyPinScope,
    async open(target, context) {
        const protocol = blueskyPin(target.externalAccountId, target.externalId)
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
            !hasBlueskyPinScope(grant.scope.split(/\s+/))
        )
            return reconnectToPin()
        return {
            ...protocol,
            fetcher: (path, init) => restored.session.fetchHandler(path, init),
        }
    },
}
