import { facebookEditRequest, isFacebookPagePostId } from '@postdot/facebook'

import { describeText, editFailure, type ProviderEdit } from '../edit-contract'

export const facebookEdit: ProviderEdit = {
    id: 'facebook',
    supportsRemoteEdit: true,
    describe: source => describeText(source, 63_206),
    prepareRequest(target, token, content) {
        if (!target.scopes.includes('pages_manage_posts')) {
            return editFailure(
                'forbidden',
                'Reconnect the Facebook Page with permission to manage posts'
            )
        }
        if (
            target.destinationType !== 'channel' ||
            target.destinationId !== target.externalAccountId ||
            !isFacebookPagePostId(target.externalId, target.externalAccountId)
        ) {
            return editFailure('invalid_request', 'The recorded Facebook Page post is invalid')
        }
        return facebookEditRequest(target.externalId, token, content.text!)
    },
}
