import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const lemmyConnectionBody = Type.Object({
    instanceUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    communityName: Type.String({ minLength: 1, maxLength: 255 }),
})

export const lemmyConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
