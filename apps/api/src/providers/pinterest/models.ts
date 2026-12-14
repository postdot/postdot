import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const pinterestConnectionBody = Type.Object({
    accessToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    boardId: Type.String({ minLength: 1, maxLength: 64 }),
})

export const pinterestConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
