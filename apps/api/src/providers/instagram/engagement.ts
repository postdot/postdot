import type { ExternalEffectOutcome } from '@postdot/core'
import {
    createInstagramCommentWriter,
    hasInstagramCommentPermission,
    instagramCommentTextValid,
    isInstagramCommentId,
    isInstagramMediaId,
} from '@postdot/instagram'

import type {
    EngagementContext,
    PreparedFirstComment,
    ProviderEngagement,
} from '../engagement-contract'
import { resolveInstagramGraphOrigin } from './comments-reader'

function failed(errorMessage: string): ExternalEffectOutcome {
    return { type: 'permanent_failure', effectOccurred: false, errorMessage }
}

async function prepareInstagramCommentToken(input: {
    readonly projectId: string
    readonly credentialId: string
    readonly accountId: string
    readonly context: EngagementContext
}): Promise<
    | { readonly kind: 'ready'; readonly accessToken: string; readonly graphOrigin: string }
    | { readonly kind: 'failed'; readonly outcome: ExternalEffectOutcome }
> {
    return input.context.publisher.credentialStore.withPublisherCredentialRefresh(
        input.projectId,
        input.credentialId,
        async credentialContext => {
            if (!credentialContext || !credentialContext.secrets) {
                return {
                    kind: 'failed',
                    outcome: failed('Reconnect the original Instagram account to post comments'),
                }
            }
            if (credentialContext.credential.externalAccountId !== input.accountId) {
                return {
                    kind: 'failed',
                    outcome: failed(
                        'The confirmed publication does not belong to the connected Instagram account'
                    ),
                }
            }
            if (!hasInstagramCommentPermission(credentialContext.credential.scopes)) {
                return {
                    kind: 'failed',
                    outcome: failed(
                        'Reconnect the Instagram account with permission to manage comments'
                    ),
                }
            }
            return {
                kind: 'ready',
                accessToken: credentialContext.secrets.accessToken,
                graphOrigin: resolveInstagramGraphOrigin(credentialContext.secrets.providerSession),
            }
        },
        input.context.signal
    )
}

export const instagramEngagement = {
    id: 'instagram',
    textValid: instagramCommentTextValid,
    resolveReply: externalId =>
        isInstagramMediaId(externalId)
            ? { rootUri: externalId, accountId: null, origin: null }
            : null,
    parentAllowed: parentUri => isInstagramCommentId(parentUri),
    recordKey: requestId => requestId,
    async firstComment(work: PreparedFirstComment, context: EngagementContext) {
        const prepared = await prepareInstagramCommentToken({
            projectId: work.projectId,
            credentialId: work.credentialId,
            accountId: work.accountId,
            context,
        })
        if (prepared.kind === 'failed') return prepared.outcome
        if (context.signal.aborted || !(await context.stillEligible())) {
            return failed('The first comment is no longer eligible for dispatch')
        }
        context.onDispatch()
        const writer = createInstagramCommentWriter({
            fetcher: context.publisher.instagramFetcher,
        })
        return writer.publishFirstComment({
            accessToken: prepared.accessToken,
            mediaId: work.rootUri,
            text: work.text,
            graphOrigin: prepared.graphOrigin,
            signal: context.signal,
        })
    },
    async reply(work, context) {
        const prepared = await prepareInstagramCommentToken({
            projectId: work.projectId,
            credentialId: work.credentialId,
            accountId: work.accountId,
            context,
        })
        if (prepared.kind === 'failed') return prepared.outcome
        if (context.signal.aborted || !(await context.stillEligible())) {
            return failed('The reply is no longer eligible for dispatch')
        }
        context.onDispatch()
        const writer = createInstagramCommentWriter({
            fetcher: context.publisher.instagramFetcher,
        })
        return writer.publishReply({
            accessToken: prepared.accessToken,
            commentId: work.parentUri,
            text: work.text,
            graphOrigin: prepared.graphOrigin,
            signal: context.signal,
        })
    },
} as const satisfies ProviderEngagement
