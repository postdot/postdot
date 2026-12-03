import { unpublishDevtoArticle } from '@postdot/devto'

import { createRecordedItemRemoval } from '../recorded-item-removal'

export const devtoRemoval = createRecordedItemRemoval({
    id: 'devto',
    parseItem: (target, articleId) =>
        target.destinationType === 'account' &&
        target.destinationId === target.externalAccountId &&
        /^[1-9]\d*$/.test(articleId)
            ? articleId
            : null,
    removeItem: (articleId, input) => unpublishDevtoArticle({ ...input, articleId }),
})
