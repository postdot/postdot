import { mastodonEngagement, normalizeMastodonInstanceOrigin } from '@postdot/mastodon'

import { invalidPinTarget, reconnectToPin, type ProviderPin } from '../pin-contract'
import { prepareMastodonReplyAccount } from './reply'

export function mastodonPlatformEngagement(action: 'like' | 'repost'): ProviderPin {
    return {
        id: 'mastodon',
        supportsRemotePin: true,
        hasScope: scopes =>
            scopes.includes('write') ||
            scopes.includes(action === 'like' ? 'write:favourites' : 'write:statuses'),
        async open(target, context) {
            if (!target.endpointUrl || !/^\d+$/.test(target.externalId)) return invalidPinTarget()
            const origin = normalizeMastodonInstanceOrigin(new URL(target.endpointUrl).origin)
            const prepared = await prepareMastodonReplyAccount({
                work: {
                    projectId: target.projectId,
                    credentialId: target.credentialId,
                    instanceOrigin: origin,
                },
                publisher: context.publisher,
                signal: context.signal,
                now: context.now,
            })
            if (prepared.kind !== 'ready') return reconnectToPin()
            return {
                ...mastodonEngagement(
                    prepared.origin,
                    target.externalId,
                    prepared.accessToken,
                    action
                ),
                fetcher: prepared.fetcher,
            }
        },
    }
}
