import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const hashnodeConnectionBody = Type.Object({
    publicationHost: Type.String({ minLength: 1, maxLength: 253 }),
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const hashnodeConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
