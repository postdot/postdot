import {
    createPostdotAuthServerActions,
    postdotUserApiKeyConfigId,
    type PostdotAuth,
} from '@postdot/auth'
import type { AssistantPeopleStore } from '@postdot/db'

import { metadataForProjectAccess } from '../access/api-key-routes'
import {
    permissionsForCapabilities,
    type PostdotApiKeyCapability,
} from '../projects/api-key-permissions'

/** The name people see in their API key list. */
export const assistantApiKeyName = 'Studio assistant'

/**
 * Each person's assistant acts through their own API key, named "Studio assistant": the same
 * authentication and project checks as MCP, visible and revocable in the person's key list,
 * and still usable when an answer resumes after a restart. The token is stored encrypted and
 * bound to the person. A revoked key is replaced on the person's next message, never by a
 * background run.
 */
export function createAssistantCredentials(options: {
    readonly auth: PostdotAuth
    readonly people: AssistantPeopleStore
    /** The capabilities the assistant's tools need; the key allows nothing else. */
    readonly capabilities: () => Promise<readonly PostdotApiKeyCapability[]>
    readonly now?: () => number
}) {
    const now = options.now ?? Date.now
    const serverActions = createPostdotAuthServerActions(options.auth)
    const isValid = async (token: string): Promise<boolean> => {
        try {
            const verified = await options.auth.api.verifyApiKey({
                body: { configId: postdotUserApiKeyConfigId, key: token },
            })
            return verified.valid && verified.key !== null
        } catch {
            return false
        }
    }

    return {
        /** The person's token, creating their key when they have none. Call from their request. */
        async ensure(userId: string): Promise<string> {
            const existing = await options.people.read(userId)
            if (existing !== null) {
                if (await isValid(existing.token)) {
                    await options.people.touch(userId, now())
                    return existing.token
                }
                // The person revoked or deleted the key: their message asks for a new one.
                await options.people.delete(userId)
            }
            const capabilities = await options.capabilities()
            const created = await options.auth.api.createApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    name: assistantApiKeyName,
                    userId,
                    metadata: metadataForProjectAccess(null),
                    permissions: permissionsForCapabilities(capabilities),
                },
            })
            await options.people.write(userId, created.id, created.key, now())
            return created.key
        },

        /** The stored token, for a run that resumes without a request from the person. */
        async stored(userId: string): Promise<string | null> {
            return (await options.people.read(userId))?.token ?? null
        },

        /** Forgets a key the API refused, so the person's next message creates a new one. */
        async invalidate(userId: string): Promise<void> {
            await options.people.delete(userId)
        },

        /** Deletes the person's key and record, when their conversation is deleted. */
        async remove(userId: string): Promise<void> {
            const existing = await options.people.read(userId)
            if (existing === null) return
            try {
                await serverActions.deleteUserApiKey({
                    userId,
                    keyId: existing.apiKeyId,
                    configId: postdotUserApiKeyConfigId,
                })
            } catch {
                // Already deleted by the person.
            }
            await options.people.delete(userId)
        },

        /** People whose conversations passed the retention. */
        async inactiveSince(cutoff: number): Promise<readonly string[]> {
            return options.people.inactiveSince(cutoff)
        },
    }
}
export type AssistantCredentials = ReturnType<typeof createAssistantCredentials>
