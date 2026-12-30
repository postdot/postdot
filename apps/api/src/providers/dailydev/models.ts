import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'

export const dailydevConnectionBody = Type.Object({
    apiKey: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    squadId: Type.Optional(Type.String({ minLength: 1, maxLength: 128 })),
})

export const dailydevConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})

export const dailydevSquadListBody = Type.Object({
    apiKey: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 512 })),
})

export const dailydevSquadSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    handle: Type.Union([Type.String(), Type.Null()]),
    role: Type.Union([Type.String(), Type.Null()]),
    apiPosting: Type.Union([Type.Boolean(), Type.Null()]),
})

export const dailydevSquadListResponse = Type.Object({
    squads: Type.Array(dailydevSquadSchema),
    hasNextPage: Type.Boolean(),
    cursor: Type.Union([Type.String(), Type.Null()]),
})
