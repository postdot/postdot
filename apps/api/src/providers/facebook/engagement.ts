import type { ExternalEffectOutcome } from '@postdot/core'
import {
    createFacebookCommentWriter,
    FACEBOOK_COMMENT_WRITE_PERMISSION,
    facebookCommentTextValid,
    facebookPostPageId,
    isFacebookCommentId,
} from '@postdot/facebook'

import type {
    EngagementContext,
    PreparedFirstComment,
    ProviderEngagement,
} from '../engagement-contract'

function failed(errorMessage: string): ExternalEffectOutcome {
    return { type: 'permanent_failure', effectOccurred: false, errorMessage }
}

async function prepareFacebookCommentToken(input: {
    readonly projectId: string
    readonly credentialId: string
    readonly accountId: string
    readonly context: EngagementContext
}): Promise<
    | { readonly kind: 'ready'; readonly pageToken: string }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    return input.context.publisher.credentialStore.withPublisherCredentialRefresh(
        input.projectId,
        input.credentialId,
        async credentialContext => {
            if (!credentialContext || !credentialContext.secrets) {
                return {
                    kind: 'failed',
                    outcome: failed('Reconnect the original Facebook Page to post comments'),
                }
            }
            if (credentialContext.credential.externalAccountId !== input.accountId) {
                return {
                    kind: 'failed',
                    outcome: failed(
                        'The confirmed publication does not belong to the connected Facebook Page'
                    ),
                }
            }
            if (!credentialContext.credential.scopes.includes(FACEBOOK_COMMENT_WRITE_PERMISSION)) {
                return {
                    kind: 'failed',
                    outcome: failed(
                        'Reconnect the Facebook Page with permission to manage comments'
                    ),
                }
            }
            return { kind: 'ready', pageToken: credentialContext.secrets.accessToken }
        },
        input.context.signal
    )
}

async function dispatchFacebookComment(input: {
    readonly projectId: string
    readonly credentialId: string
    readonly accountId: string
    readonly parentId: string
    readonly text: string
    readonly context: EngagementContext
}): Promise<ExternalEffectOutcome> {
    const prepared = await prepareFacebookCommentToken(input)
    if (prepared.kind === 'failed') return prepared.outcome
    if (input.context.signal.aborted || !(await input.context.stillEligible())) {
        return failed('The comment is no longer eligible for dispatch')
    }
    input.context.onDispatch()
    const writer = createFacebookCommentWriter({
        fetcher: input.context.publisher.facebookFetcher,
    })
    return writer.publishComment({
        pageToken: prepared.pageToken,
        parentId: input.parentId,
        text: input.text,
        signal: input.context.signal,
    })
}

export const facebookEngagement = {
    id: 'facebook',
    textValid: facebookCommentTextValid,
    resolveReply: externalId => {
        const pageId = facebookPostPageId(externalId)
        return pageId ? { rootUri: externalId, accountId: pageId, origin: null } : null
    },
    parentAllowed: parentUri => isFacebookCommentId(parentUri),
    recordKey: requestId => requestId,
    firstComment: (work: PreparedFirstComment, context: EngagementContext) =>
        dispatchFacebookComment({
            projectId: work.projectId,
            credentialId: work.credentialId,
            accountId: work.accountId,
            parentId: work.rootUri,
            text: work.text,
            context,
        }),
    reply: (work, context) =>
        dispatchFacebookComment({
            projectId: work.projectId,
            credentialId: work.credentialId,
            accountId: work.accountId,
            parentId: work.parentUri,
            text: work.text,
            context,
        }),
} as const satisfies ProviderEngagement
