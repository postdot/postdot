import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'

export const pixelfedConnectionBody = Type.Object({
    instanceUrl: Type.String({ minLength: 1, maxLength: 2_048 }),
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
})

export const pixelfedConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
