import { xRepost } from '@postdot/x'

import { invalidPinTarget, reconnectToPin, type ProviderPostEngagement } from '../pin-contract'
import { prepareXAccessToken } from './removal'

export const xPlatformRepost: ProviderPostEngagement = {
    id: 'x',
    supportsRemoteEngagement: true,
    metered: true,
    hasScope: scopes => scopes.includes('tweet.write'),
    async open(target, context) {
        if (!/^\d+$/.test(target.externalId) || !/^\d+$/.test(target.externalAccountId))
            return invalidPinTarget()
        const prepared = await prepareXAccessToken({
            ...context,
            ...target,
            forceRefresh: false,
        })
        return prepared.kind === 'ready'
            ? xRepost(target.externalAccountId, target.externalId, prepared.accessToken)
            : reconnectToPin()
    },
}
