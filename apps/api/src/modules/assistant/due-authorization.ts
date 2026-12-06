import {
    createPostdotAuthServerActions,
    postdotUserApiKeyConfigId,
    type PostdotAuth,
} from '@postdot/auth'
import {
    createManualStore,
    type AccessStore,
    type DatabaseHandle,
    type ManualStoreOptions,
} from '@postdot/db'

import { readUserApiKeyMetadata } from '../access/api-key-routes'
import { apiKeyHasCapability, type PostdotApiKeyPermissions } from '../projects/api-key-permissions'
import { createChannelAccessPolicy } from '../projects/channel-access-policy'

export interface AssistantDueAuthorizationInput {
    readonly projectId: string
    readonly channelId: string
    readonly userId: string
    readonly createdByApiKeyId: string | null
}

/**
 * Re-checks channel management permissions and, for instructions created with an API key,
 * verifies at run time that the originating key is still active, unexpired, and authorized
 * for the project and `publication:dispatch`.
 */
export function createAssistantDueAuthorization(options: {
    readonly auth: PostdotAuth
    readonly database: DatabaseHandle
    readonly access: AccessStore
    readonly manualStore?: ManualStoreOptions
}) {
    const serverActions = createPostdotAuthServerActions(options.auth)
    const manualStore = createManualStore(options.database, options.manualStore)
    const now = options.manualStore?.now ?? Date.now

    return async function canPublishDue(grant: AssistantDueAuthorizationInput): Promise<boolean> {
        let authMethod: 'session' | 'user_api_key' = 'session'
        let apiKeyPermissions: PostdotApiKeyPermissions | undefined
        let apiKeyProjectIds: readonly string[] | null | undefined

        if (grant.createdByApiKeyId !== null) {
            const keys = await serverActions.listUserApiKeys({
                userId: grant.userId,
                configId: postdotUserApiKeyConfigId,
            })
            const key = keys.find(candidate => candidate.id === grant.createdByApiKeyId)
            if (!key || !key.enabled) return false
            if (key.expiresAt !== null && key.expiresAt.getTime() <= now()) return false
            const metadata = readUserApiKeyMetadata(key.metadata)
            if (metadata === null) return false
            const projectIds =
                metadata.postdotProjectAccess === 'all' ? null : (metadata.postdotProjectIds ?? [])
            if (!apiKeyHasCapability(key.permissions, 'publication:dispatch')) return false
            if (projectIds !== null && !projectIds.includes(grant.projectId)) return false
            authMethod = 'user_api_key'
            apiKeyPermissions = key.permissions
            apiKeyProjectIds = projectIds
        }

        const ctx = await manualStore.sharedChannels.contextFor({
            subjectId: grant.userId,
            contextProjectId: grant.projectId,
            authorization: createChannelAccessPolicy({
                access: options.access,
                userId: grant.userId,
                authMethod,
                apiKeyProjectIds,
                apiKeyPermissions,
            }),
        })
        if (!ctx) return false
        const channels = await manualStore.sharedChannels.listProject(ctx, grant.projectId, false)
        return (
            channels?.some(
                channel =>
                    channel.id === grant.channelId &&
                    channel.canManage &&
                    channel.executionMode === 'manual' &&
                    channel.management.kind === 'project' &&
                    channel.management.project?.id === grant.projectId
            ) ?? false
        )
    }
}
