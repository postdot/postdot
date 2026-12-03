import { xEngagement } from '@postdot/x'

import { invalidPinTarget, reconnectToPin, type ProviderPin } from '../pin-contract'
import { prepareXAccessToken } from './removal'

export function xPlatformEngagement(action: 'like' | 'repost'): ProviderPin {
    return {
        id: 'x',
        supportsRemotePin: true,
        metered: true,
        hasScope: scopes => scopes.includes(action === 'like' ? 'like.write' : 'tweet.write'),
        async open(target, context) {
            if (!/^\d+$/.test(target.externalId) || !/^\d+$/.test(target.externalAccountId))
                return invalidPinTarget()
            const prepared = await prepareXAccessToken({
                ...context,
                ...target,
                forceRefresh: false,
            })
            return prepared.kind === 'ready'
                ? xEngagement(
                      target.externalAccountId,
                      target.externalId,
                      prepared.accessToken,
                      action
                  )
                : reconnectToPin()
        },
    }
}
