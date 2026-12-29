import {
    BLUESKY_EDIT_WINDOW_MS,
    BLUESKY_MAX_TEXT_LENGTH,
    BLUESKY_RECONNECT_FOR_EDIT_MESSAGE,
    blueskyEditRequest,
    hasBlueskyEditScope,
    readBlueskyEditablePost,
    type BlueskyEditablePost,
} from '@postdot/bluesky'

import { describeText, editFailure, type ProviderEdit } from '../edit-contract'
import { restoreCredentialBlueskySession } from './credential-session'

export const blueskyEdit: ProviderEdit = {
    id: 'bluesky',
    supportsRemoteEdit: true,
    once: {
        withinMs: BLUESKY_EDIT_WINDOW_MS,
        closed: 'Bluesky accepts one edit, within five minutes of publishing. This post can no longer be edited',
    },
    describe: source => describeText(source, BLUESKY_MAX_TEXT_LENGTH, 'one_edit'),
    async prepareToken(target, context) {
        // A connection made before editing existed: the refusal below asks to reconnect.
        if (!hasBlueskyEditScope(target.scopes)) return { accessToken: 'session' }
        const restored = await restoreCredentialBlueskySession({
            projectId: target.projectId,
            credentialId: target.credentialId,
            accountId: target.externalAccountId,
            credentials: context.publisher.credentialStore,
            resolveOAuth: context.publisher.resolveBlueskyOAuth,
            signal: context.signal,
        })
        if (restored.session.did !== target.externalAccountId) return null
        return {
            // The session signs each request itself; no token leaves it.
            accessToken: 'session',
            fetcher: (input, init) =>
                restored.session.fetchHandler(
                    typeof input === 'string'
                        ? input
                        : input instanceof URL
                          ? input.href
                          : input.url,
                    init
                ),
        }
    },
    async readCurrent(target, _token, fetcher, context) {
        if (!hasBlueskyEditScope(target.scopes))
            return editFailure('forbidden', BLUESKY_RECONNECT_FOR_EDIT_MESSAGE)
        return readBlueskyEditablePost({
            did: target.externalAccountId,
            uri: target.externalId,
            account: fetcher,
            network: context.network,
            now: context.now,
        })
    },
    prepareRequest: (_target, _token, content, current) =>
        blueskyEditRequest(current as BlueskyEditablePost, content.text!),
}
