import { deleteLinkedInPost } from '@postdot/linkedin'

import { createRecordedItemRemoval } from '../recorded-item-removal'
import { prepareLinkedInAccessToken } from './credentials'

export const linkedinRemoval = createRecordedItemRemoval({
    id: 'linkedin',
    checkEligibility: target => {
        const scope =
            target.destinationType === 'organization' ? 'w_organization_social' : 'w_member_social'
        return target.scopes.includes(scope)
            ? null
            : {
                  code: 'delete_permission_required',
                  errorMessage: 'Reconnect the LinkedIn channel with permission to manage posts',
              }
    },
    parseItem: (target, urn) =>
        (target.destinationType === 'member' || target.destinationType === 'organization') &&
        /^urn:li:(ugcPost|share):\d+$/.test(urn)
            ? urn
            : null,
    async prepareToken(target, context) {
        const prepared = await prepareLinkedInAccessToken(
            {
                credentials: context.publisher.credentialStore,
                signal: context.signal,
                assertActive: async () => {
                    if (!(await context.stillEligible()))
                        throw new Error('The removal claim is no longer active')
                },
            },
            target,
            {
                oauth: context.publisher.linkedin,
                resolveOAuth: context.publisher.resolveLinkedInOAuth,
            }
        )
        return prepared.kind === 'ready' ? prepared.accessToken : null
    },
    removeItem: (postUrn, input) => deleteLinkedInPost({ ...input, postUrn }),
})
