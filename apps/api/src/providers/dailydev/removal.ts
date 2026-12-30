import { deleteDailydevPost, isDailydevId } from '@postdot/dailydev'

import { createRecordedItemRemoval } from '../recorded-item-removal'

export const dailydevRemoval = createRecordedItemRemoval({
    id: 'dailydev',
    parseItem: (target, postId) =>
        (target.destinationType === 'account' || target.destinationType === 'channel') &&
        isDailydevId(postId)
            ? postId
            : null,
    removeItem: (postId, input) => deleteDailydevPost({ ...input, postId }),
})
