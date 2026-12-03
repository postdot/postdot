import {
    hasMastodonPinScope,
    mastodonPin,
    normalizeMastodonInstanceOrigin,
} from '@postdot/mastodon'

import { invalidPinTarget, reconnectToPin, type ProviderPin } from '../pin-contract'
import { prepareMastodonReplyAccount } from './reply'

export const mastodonPlatformPin: ProviderPin = {
    id: 'mastodon',
    supportsRemotePin: true,
    hasScope: hasMastodonPinScope,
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
            ...mastodonPin(prepared.origin, target.externalId, prepared.accessToken),
            fetcher: prepared.fetcher,
        }
    },
}
