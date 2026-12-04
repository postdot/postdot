import {
    isLinkedInCommentUrn,
    isLinkedInPostUrn,
    linkedInCommentTextValid,
    linkedinReactionScope,
    sendLinkedInReply,
} from '@postdot/linkedin'

import { permanentFailure } from '../../modules/workflow/outcomes'
import type { ProviderEngagement } from '../engagement-contract'
import { linkedInCommunityManagementEnabled } from './community-management'
import { prepareLinkedInAccessToken } from './credentials'

export const linkedInReplies = {
    id: 'linkedin',
    allowsDelegatedDestination: true,
    async canReply(publisher, connection) {
        const type = connection.destination?.type ?? 'member'
        return (
            (type === 'member' || type === 'organization') &&
            connection.scopes.includes(linkedinReactionScope(type)) &&
            (await linkedInCommunityManagementEnabled(
                publisher,
                connection.projectId,
                connection.credentialId
            ))
        )
    },
    textValid: linkedInCommentTextValid,
    resolveReply: externalId =>
        isLinkedInPostUrn(externalId)
            ? { rootUri: externalId, accountId: null, origin: null }
            : null,
    parentAllowed: isLinkedInCommentUrn,
    recordKey: requestId => requestId,
    async reply(work, context) {
        const { publisher, connection, signal } = context
        const type = connection?.destination?.type ?? 'member'
        const id = connection?.destination?.id ?? work.accountId
        if (
            !connection ||
            (type !== 'member' && type !== 'organization') ||
            !/^[a-zA-Z0-9_-]+$/.test(id) ||
            !isLinkedInPostUrn(work.rootUri) ||
            !isLinkedInCommentUrn(work.parentUri) ||
            !linkedInCommentTextValid(work.text)
        )
            return permanentFailure('The LinkedIn comment or destination is invalid')
        if (
            !(await linkedInCommunityManagementEnabled(
                publisher,
                work.projectId,
                work.credentialId
            ))
        )
            return permanentFailure(
                'Enable the approved Community Management application to reply on LinkedIn.'
            )
        if (!connection.scopes.includes(linkedinReactionScope(type)))
            return permanentFailure('Reconnect the LinkedIn channel with permission to reply.')
        const token = await prepareLinkedInAccessToken(
            {
                credentials: publisher.credentialStore,
                signal,
                assertActive: async () => signal.throwIfAborted(),
            },
            work,
            { oauth: publisher.linkedin, resolveOAuth: publisher.resolveLinkedInOAuth }
        )
        if (token.kind === 'failed') return token.outcome
        if (signal.aborted || !(await context.stillEligible()))
            return permanentFailure('The reply is no longer eligible for dispatch')
        context.onDispatch()
        return sendLinkedInReply({
            actor: `urn:li:${type === 'member' ? 'person' : type}:${id}`,
            root: work.rootUri,
            parent: work.parentUri,
            text: work.text,
            token: token.accessToken,
            signal,
        })
    },
} satisfies ProviderEngagement
