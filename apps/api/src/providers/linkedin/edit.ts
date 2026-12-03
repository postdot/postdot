import { linkedinEditRequest } from '@postdot/linkedin'

import { describeText, editFailure, type ProviderEdit } from '../edit-contract'
import { prepareLinkedInAccessToken } from './credentials'

export const linkedinEdit: ProviderEdit = {
    id: 'linkedin',
    supportsRemoteEdit: true,
    // LinkedIn stores the post text as `commentary`.
    describe: source =>
        describeText({ ...source, content: { text: source.content.commentary } }, 3000),
    async prepareToken(target, context) {
        const prepared = await prepareLinkedInAccessToken(
            {
                credentials: context.publisher.credentialStore,
                signal: context.signal,
                assertActive: async () => {
                    if (!(await context.stillEligible()))
                        throw new Error('The edit is no longer active')
                },
            },
            target,
            {
                oauth: context.publisher.linkedin,
                resolveOAuth: context.publisher.resolveLinkedInOAuth,
            }
        )
        return prepared.kind === 'ready' ? { accessToken: prepared.accessToken } : null
    },
    prepareRequest(target, token, content) {
        const scope =
            target.destinationType === 'organization' ? 'w_organization_social' : 'w_member_social'
        if (!target.scopes.includes(scope)) {
            return editFailure(
                'forbidden',
                'Reconnect the LinkedIn channel with permission to manage posts'
            )
        }
        if (
            (target.destinationType !== 'organization' && target.destinationType !== 'member') ||
            !/^urn:li:(ugcPost|share):\d+$/.test(target.externalId)
        ) {
            return editFailure(
                'invalid_request',
                'The recorded LinkedIn post or account is invalid'
            )
        }
        if (!content.text?.trim())
            return editFailure('invalid_content', 'Enter the new text for this post')
        return linkedinEditRequest(target.externalId, token, content.text)
    },
}
