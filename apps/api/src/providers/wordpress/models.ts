import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const wordpressConnectionBody = Type.Object({
    siteUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    username: Type.String({ minLength: 1, maxLength: 255 }),
    applicationPassword: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const wordpressConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
