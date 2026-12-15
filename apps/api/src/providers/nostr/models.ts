import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'

/**
 * The key is the identity and travels only into the encrypted credential: it
 * is `writeOnly`, so the generated OpenAPI document never echoes it back.
 */
export const nostrConnectionBody = Type.Object({
    privateKey: Type.String({ minLength: 1, maxLength: 128, writeOnly: true }),
    relays: Type.Array(Type.String({ minLength: 1, maxLength: 2_048 }), {
        minItems: 1,
        maxItems: 10,
    }),
})

export const nostrConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
