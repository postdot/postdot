import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'

export const tiktokConnectionBody = Type.Object({
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    refreshToken: Type.Optional(Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true })),
    clientKey: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
    clientSecret: Type.Optional(Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true })),
    expiresInSeconds: Type.Optional(Type.Integer({ minimum: 1, maximum: 31_536_000 })),
})

export const tiktokConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
