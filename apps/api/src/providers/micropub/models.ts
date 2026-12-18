import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const micropubConnectionBody = Type.Object({
    endpointUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const micropubConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
