import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const threadsConnectionBody = Type.Object({
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const threadsConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
