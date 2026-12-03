import { Type } from 'typebox'

import { providerAnalyticsObservationSchema } from '../../modules/projects/provider-analytics-models'
import type { FacebookAnalyticsCollectionResponse } from './analytics'

export const facebookAnalyticsCollectionBody = Type.Object({
    channelId: Type.String({ minLength: 1 }),
    publicationId: Type.Optional(Type.String({ minLength: 1 })),
})

export const facebookAnalyticsCollectionResponseSchema =
    Type.Unsafe<FacebookAnalyticsCollectionResponse>(
        Type.Object({
            contractVersion: Type.Integer({ minimum: 1 }),
            projectId: Type.String({ minLength: 1 }),
            provider: Type.Literal('facebook'),
            fetchedAt: Type.Integer({ minimum: 0 }),
            inserted: Type.Integer({ minimum: 0 }),
            duplicates: Type.Integer({ minimum: 0 }),
            observations: Type.Array(providerAnalyticsObservationSchema),
        })
    )
