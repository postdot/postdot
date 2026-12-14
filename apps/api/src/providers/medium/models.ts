import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const mediumConnectionBody = Type.Object({
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    publicationId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
})

export const mediumConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
