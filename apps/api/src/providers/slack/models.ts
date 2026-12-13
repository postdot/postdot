import { Type } from 'typebox'

import { publisherConnectionSchema } from '../../modules/projects/models'
export const slackConnectionBody = Type.Object({
    botToken: Type.String({ minLength: 1, maxLength: 4_096, writeOnly: true }),
    channelId: Type.String({ minLength: 1, maxLength: 64 }),
})

export const slackConnectionResponse = Type.Object({
    connection: publisherConnectionSchema,
})
