import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const misskeyConnectionBody = Type.Object({
    siteUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const misskeyConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
