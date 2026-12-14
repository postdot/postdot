import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const redditConnectionBody = Type.Object({
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    subreddit: Type.String({ minLength: 1, maxLength: 64 }),
})

export const redditConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
