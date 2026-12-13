import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const matrixConnectionBody = Type.Object({
    homeserverUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    roomId: Type.String({ minLength: 1, maxLength: 255 }),
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const matrixConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
