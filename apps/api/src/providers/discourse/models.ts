import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const discourseConnectionBody = Type.Object({
    siteUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    apiUsername: Type.String({ minLength: 1, maxLength: 255 }),
    apiKey: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    categoryId: Type.Optional(Type.Integer({ minimum: 1 })),
})

export const discourseConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
