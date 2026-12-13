import type {
    AccessProjectRole,
    AccessStore,
    ChannelAccessPolicy,
    ChannelProjectAction,
} from '@postdot/db'

import type { PostdotAuthenticationMethod } from '../../plugins/auth'
import {
    apiKeyHasCapability,
    type PostdotApiKeyCapability,
    type PostdotApiKeyPermissions,
} from './api-key-permissions'

export interface ChannelAccessPolicyInput {
    readonly access: AccessStore
    readonly userId: string
    readonly authMethod: PostdotAuthenticationMethod
    /** `null` means every project the owner can reach; `undefined` for sessions. */
    readonly apiKeyProjectIds: readonly string[] | null | undefined
    readonly apiKeyPermissions: PostdotApiKeyPermissions | undefined
}

/**
 * One decision for sessions and user API keys. A key never exceeds its owner's live
 * role: it adds a capability and a project scope on top of the same role checks.
 * Workspace authority is not available to a key restricted to specific projects.
 */
export function createChannelAccessPolicy(input: ChannelAccessPolicyInput): ChannelAccessPolicy {
    const { access, userId } = input
    const isKey = input.authMethod === 'user_api_key'
    const scoped = isKey && input.apiKeyProjectIds != null
    const capable = (capability: PostdotApiKeyCapability) =>
        !isKey || apiKeyHasCapability(input.apiKeyPermissions ?? null, capability)
    const inScope = (projectId: string) =>
        !scoped || (input.apiKeyProjectIds?.includes(projectId) ?? false)
    // One rule table for both the single and the batched decision, so a list
    // can never answer a project differently from the row path.
    const requirement = (
        action: ChannelProjectAction
    ): { capability: PostdotApiKeyCapability; role: AccessProjectRole } => {
        switch (action) {
            case 'read_channels':
                return { capability: 'project:read', role: 'viewer' }
            case 'create_channels':
            case 'manage_channels':
                return { capability: 'channel:manage', role: 'editor' }
            case 'share_channels':
            case 'attach_channels':
            case 'accept_channel_management':
                return { capability: 'channel:share', role: 'editor' }
            case 'withdraw_channels':
                return { capability: 'channel:share', role: 'owner' }
        }
    }

    return {
        async authorizeProject(projectId, action) {
            if (!inScope(projectId)) return false
            const { capability, role } = requirement(action)
            return capable(capability) && (await access.canAccessProject(projectId, userId, role))
        },
        async authorizeProjects(projectIds, action) {
            const { capability, role } = requirement(action)
            const decisions = new Map<string, boolean>()
            if (!capable(capability)) {
                for (const projectId of projectIds) decisions.set(projectId, false)
                return decisions
            }
            const granted = await access.canAccessProjects(projectIds, userId, role)
            for (const projectId of projectIds)
                decisions.set(projectId, inScope(projectId) && granted.get(projectId) === true)
            return decisions
        },
        async authorizeWorkspace(workspaceId, intent) {
            if (scoped) return false
            return (
                capable(intent === 'share_channels' ? 'channel:share' : 'channel:manage') &&
                (await access.canManageWorkspace(workspaceId, userId))
            )
        },
        async authorizeSharing(projectIds) {
            return capable('channel:share') && projectIds.every(inScope)
        },
    }
}
