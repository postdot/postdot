import { createXPublisher, isXPostTextValid } from '@postdot/x'

import { permanentFailure } from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import type { EngagementContext, ProviderEngagement } from '../engagement-contract'
import { prepareXAccessToken } from './removal'

const isPostId = (id: string) => /^\d{1,19}$/.test(id)

async function send(
    work: { projectId: string; credentialId: string; text: string },
    parentId: string,
    context: EngagementContext
) {
    if (!isPostId(parentId) || !isXPostTextValid(work.text)) {
        return permanentFailure('The X reply text or parent is invalid')
    }
    const prepared = await prepareXAccessToken({
        ...context,
        projectId: work.projectId,
        credentialId: work.credentialId,
        forceRefresh: false,
    })
    if (prepared.kind === 'failed')
        return permanentFailure('Reconnect the X channel to send this reply')
    if (context.signal.aborted || !(await context.stillEligible())) {
        return permanentFailure('The reply is no longer eligible for dispatch')
    }
    const publisher = createXPublisher({ fetcher: effectFetcher(context.signal) })
    context.onDispatch()
    return publisher.publishTweet({
        accessToken: prepared.accessToken,
        replyToId: parentId,
        text: work.text,
    })
}

export const xReplies = {
    id: 'x',
    textValid: isXPostTextValid,
    resolveReply: externalId =>
        isPostId(externalId) ? { rootUri: externalId, accountId: null, origin: null } : null,
    parentAllowed: isPostId,
    recordKey: requestId => requestId,
    firstComment: (work, context) => send(work, work.rootUri, context),
    reply: (work, context) => send(work, work.parentUri, context),
} satisfies ProviderEngagement
