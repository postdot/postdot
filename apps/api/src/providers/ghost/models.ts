import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const ghostConnectionBody = Type.Object({
    siteUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    adminApiKey: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const ghostConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
