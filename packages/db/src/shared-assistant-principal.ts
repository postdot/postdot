import { postdotUserApiKeyConfigId, readUserApiKeyMetadata } from '@postdot/core'

import type { DatabaseHandle } from './client'
import type { SharedAssistantActor } from './shared-assistant-conversation-store'

/** Identity already authenticated at the transport boundary. A key ID is never a bearer token. */
export type SharedAssistantPrincipal = {
    readonly userId: string
    readonly credentialId?: string
}

export function createSharedAssistantPrincipalResolver({ sql }: DatabaseHandle) {
    const activeUser = sql.statement<{ name: string }, [string]>(
        `select u.name from "user" u join instance_memberships m on m.user_id = u.id
         where u.id = ? and m.state = 'enabled' and coalesce(u.banned, 0) = 0`
    )
    const liveKey = sql.statement<
        { metadata: string | null; permissions: string | null },
        [string, string, number, string]
    >(
        `select metadata, permissions from apikey
         where id = ?1 and reference_id = ?2 and config_id = ?4 and enabled = 1
           and (expires_at is null or expires_at > ?3)`
    )
    return async function resolvePrincipal(
        principal: SharedAssistantPrincipal,
        now: number
    ): Promise<(SharedAssistantActor & { name: string }) | null> {
        const user = await activeUser.get(principal.userId)
        if (!user) return null
        const identity = { userId: principal.userId, name: user.name }
        if (principal.credentialId === undefined) return identity
        const key = await liveKey.get(
            principal.credentialId,
            principal.userId,
            now,
            postdotUserApiKeyConfigId
        )
        if (!key?.metadata) return null
        try {
            const parsed: unknown = JSON.parse(key.metadata)
            // Older Better Auth records could serialize the metadata object twice.
            const metadata = readUserApiKeyMetadata(
                typeof parsed === 'string' ? JSON.parse(parsed) : parsed
            )
            if (!metadata) return null
            let actionAccess: 'all' | string[] = 'all'
            if (key.permissions !== null) {
                const permissions: unknown = JSON.parse(key.permissions)
                if (
                    typeof permissions !== 'object' ||
                    permissions === null ||
                    Array.isArray(permissions)
                ) {
                    return null
                }
                const actions = (permissions as Record<string, unknown>).conversation
                if (
                    actions !== undefined &&
                    (!Array.isArray(actions) || actions.some(action => typeof action !== 'string'))
                ) {
                    return null
                }
                actionAccess = Array.isArray(actions)
                    ? actions.map(action => `conversation:${action}`)
                    : []
            }
            return {
                ...identity,
                key: {
                    projectIds:
                        metadata.postdotProjectAccess === 'all'
                            ? null
                            : (metadata.postdotProjectIds ?? []),
                    actionAccess,
                },
            }
        } catch {
            return null
        }
    }
}
