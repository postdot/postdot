import { pinFailure } from '@postdot/core'
import { linkedinReaction, linkedinReactionScope } from '@postdot/linkedin'

import { invalidPinTarget, reconnectToPin, type ProviderPostEngagement } from '../pin-contract'
import { linkedInCommunityManagementEnabled } from './community-management'
import { prepareLinkedInAccessToken } from './credentials'

export const linkedinPlatformReaction: ProviderPostEngagement = {
    id: 'linkedin',
    supportsRemoteEngagement: true,
    missingScopeReason: 'community_management_required',
    hasScope: scopes =>
        scopes.includes(linkedinReactionScope('member')) ||
        scopes.includes(linkedinReactionScope('organization')),
    async open(target, context) {
        const type = target.destinationType
        if (
            (type !== 'member' && type !== 'organization') ||
            !/^urn:li:(ugcPost|share):\d+$/.test(target.externalId)
        )
            return invalidPinTarget()
        if (
            !(await linkedInCommunityManagementEnabled(
                context.publisher,
                target.projectId,
                target.credentialId
            ))
        )
            return pinFailure(
                'community_management_required',
                'Enable the approved Community Management application to use reactions.'
            )
        if (!target.scopes.includes(linkedinReactionScope(type)))
            return pinFailure(
                'community_management_required',
                'Reconnect the LinkedIn channel with permission to manage reactions.'
            )
        const id = type === 'organization' ? target.destinationId : target.externalAccountId
        if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) return invalidPinTarget()
        const actor = `urn:li:${type === 'member' ? 'person' : type}:${id}`
        const prepared = await prepareLinkedInAccessToken(
            {
                credentials: context.publisher.credentialStore,
                signal: context.signal,
                assertActive: async () => context.signal.throwIfAborted(),
            },
            target,
            {
                oauth: context.publisher.linkedin,
                resolveOAuth: context.publisher.resolveLinkedInOAuth,
            }
        )
        return prepared.kind === 'ready'
            ? linkedinReaction(
                  actor,
                  target.externalId,
                  prepared.accessToken,
                  target.scopes.includes(`r_${type}_social_feed`)
              )
            : reconnectToPin()
    },
}
