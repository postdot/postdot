import { mastodonEditRequest, normalizeMastodonInstanceOrigin } from '@postdot/mastodon'

import { describeText, editFailure, type ProviderEdit } from '../edit-contract'
import { prepareMastodonReplyAccount } from './reply'

function originOf(endpoint: string | null) {
    try {
        return endpoint ? normalizeMastodonInstanceOrigin(new URL(endpoint).origin) : null
    } catch {
        return null
    }
}

export const mastodonEdit: ProviderEdit = {
    id: 'mastodon',
    supportsRemoteEdit: true,
    describe: source =>
        describeText(source, undefined, source.content.poll != null ? 'poll_votes' : undefined),
    async prepareToken(target, context) {
        const prepared = await prepareMastodonReplyAccount({
            work: {
                projectId: target.projectId,
                credentialId: target.credentialId,
                instanceOrigin: originOf(target.endpointUrl),
            },
            publisher: context.publisher,
            signal: context.signal,
            now: context.now,
        })
        return prepared.kind === 'ready' ? prepared : null
    },
    prepareRequest(target, token, content) {
        if (!target.scopes.some(scope => ['write', 'write:statuses'].includes(scope))) {
            return editFailure('forbidden', 'Reconnect Mastodon with permission to manage posts')
        }
        const origin = originOf(target.endpointUrl)
        if (!origin || !/^\d+$/.test(target.externalId)) {
            return editFailure(
                'invalid_request',
                'The recorded Mastodon status or server address is invalid'
            )
        }
        return mastodonEditRequest(origin, target.externalId, token, content.text!)
    },
}
