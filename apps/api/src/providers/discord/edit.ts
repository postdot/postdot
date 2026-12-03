import {
    DISCORD_MAX_CONTENT_LENGTH,
    discordEditRequest,
    isDiscordChannelId,
} from '@postdot/discord'

import { describeText, editFailure, type ProviderEdit } from '../edit-contract'

export const discordEdit: ProviderEdit = {
    id: 'discord',
    supportsRemoteEdit: true,
    describe: source => describeText(source, DISCORD_MAX_CONTENT_LENGTH),
    prepareRequest(target, token, content) {
        if (
            target.destinationType !== 'channel' ||
            !target.destinationId ||
            !isDiscordChannelId(target.destinationId) ||
            !isDiscordChannelId(target.externalId)
        ) {
            return editFailure(
                'invalid_request',
                'The recorded Discord message or channel is invalid'
            )
        }
        return discordEditRequest(target.destinationId, target.externalId, token, content.text!)
    },
}
