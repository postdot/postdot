import { deleteFacebookPagePost, isFacebookPagePostId } from '@postdot/facebook'

import { createRecordedItemRemoval } from '../recorded-item-removal'

export const facebookRemoval = createRecordedItemRemoval({
    id: 'facebook',
    checkEligibility: target =>
        target.scopes.includes('pages_manage_posts')
            ? null
            : {
                  code: 'delete_permission_required',
                  errorMessage: 'Reconnect the Facebook Page with permission to manage posts',
              },
    parseItem: (target, postId) =>
        target.destinationType === 'channel' &&
        target.destinationId === target.externalAccountId &&
        isFacebookPagePostId(postId, target.externalAccountId)
            ? postId
            : null,
    removeItem: (postId, input) => deleteFacebookPagePost({ ...input, postId }),
})
