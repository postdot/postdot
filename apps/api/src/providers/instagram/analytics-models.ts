import { Type } from 'typebox'

import { providerAnalyticsObservationSchema } from '../../modules/projects/provider-analytics-models'
import type { InstagramAnalyticsCollectionResponse } from './analytics'

export const instagramAnalyticsCollectionBody = Type.Object({
    channelId: Type.String({ minLength: 1 }),
    publicationId: Type.Optional(Type.String({ minLength: 1 })),
})

export const instagramAnalyticsCollectionResponseSchema =
    Type.Unsafe<InstagramAnalyticsCollectionResponse>(
        Type.Object({
            contractVersion: Type.Integer({ minimum: 1 }),
            projectId: Type.String({ minLength: 1 }),
            provider: Type.Literal('instagram'),
            fetchedAt: Type.Integer({ minimum: 0 }),
            inserted: Type.Integer({ minimum: 0 }),
            duplicates: Type.Integer({ minimum: 0 }),
            observations: Type.Array(providerAnalyticsObservationSchema),
        })
    )
