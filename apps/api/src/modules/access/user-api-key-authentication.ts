import { postdotUserApiKeyConfigId, type PostdotAuth } from '@postdot/auth'
import { apiKeyClientName, readUserApiKeyMetadata } from '@postdot/core'
import type { ApiKeyUsageStore } from '@postdot/db'

/** Keys issued before the Postdot rename keep their original prefix; new keys use the first one. */
export const userApiKeyPrefixes = ['postdot_pat_', 'postbot_pat_'] as const

export interface AuthenticatedUserApiKey {
    readonly keyId?: string
    /** The name the key was created with, when the issuer stored one. */
    readonly name: string | null
    /** null means all projects currently available to the key owner. */
    readonly projectIds: readonly string[] | null
    readonly ownerUserId: string
    readonly displayName: string
    /** Whether an agent or a plain key acts for the owner, for the history. */
    readonly actsAs: 'agent' | 'api_token'
    readonly permissions: Awaited<
        Awaited<ReturnType<PostdotAuth['api']['verifyApiKey']>>
    >['key'] extends infer Key
        ? Key extends { permissions: infer Permissions }
            ? Permissions
            : never
        : never
}

export interface ApiKeyFirstUse {
    readonly keyId: string
    readonly ownerUserId: string
    readonly clientName: string
    readonly firstUsedAt: number
    readonly lastUsedAt: number
}

export interface UserApiKeyAuthenticatorOptions {
    /** Records use per key. Recording never changes the authentication outcome. */
    readonly usage?: ApiKeyUsageStore
    readonly now?: () => number
    /** Runs once per key, at its first authenticated call, so Studio can confirm a connection live. */
    readonly onFirstUse?: (use: ApiKeyFirstUse) => void
}

/** Verifies a bearer token as a user-owned Postdot API key; any failure is indistinguishable. */
export function createUserApiKeyAuthenticator(
    auth: PostdotAuth,
    options: UserApiKeyAuthenticatorOptions = {}
) {
    const now = options.now ?? Date.now
    return async (
        token: string,
        context: {
            readonly userAgent?: string | null
            /** Set false when a wrapping transport authenticates again (MCP dispatch). */
            readonly recordUsage?: boolean
        } = {}
    ): Promise<AuthenticatedUserApiKey | null> => {
        if (!userApiKeyPrefixes.some(prefix => token.startsWith(prefix))) return null

        try {
            const verified = await auth.api.verifyApiKey({
                body: { configId: postdotUserApiKeyConfigId, key: token },
            })
            if (!verified.valid || verified.key === null) return null
            const metadata = readUserApiKeyMetadata(verified.key.metadata)
            if (metadata === null) return null

            if (options.usage !== undefined && context.recordUsage !== false) {
                try {
                    const clientName = apiKeyClientName(context.userAgent)
                    const at = now()
                    const recorded = await options.usage.recordUse(verified.key.id, clientName, at)
                    if (recorded.firstUse && recorded.usage !== null) {
                        // An unused quick-start key carries only a short expiry. Its
                        // first real call earns the normal 180-day lifetime.
                        if (metadata.postdotKeyOrigin === 'quick-start') {
                            const createdAt = verified.key.createdAt.getTime()
                            const normalExpiry = createdAt + 180 * 24 * 60 * 60 * 1000
                            const currentExpiry = verified.key.expiresAt?.getTime() ?? null
                            if (currentExpiry !== null && currentExpiry < normalExpiry) {
                                await auth.api.updateApiKey({
                                    body: {
                                        configId: postdotUserApiKeyConfigId,
                                        keyId: verified.key.id,
                                        userId: verified.key.referenceId,
                                        expiresIn: Math.max(
                                            0,
                                            Math.floor((normalExpiry - at) / 1000)
                                        ),
                                    },
                                })
                            }
                        }
                        options.onFirstUse?.({
                            keyId: verified.key.id,
                            ownerUserId: verified.key.referenceId,
                            clientName: recorded.usage.firstClient,
                            firstUsedAt: recorded.usage.firstUsedAt,
                            lastUsedAt: recorded.usage.lastUsedAt,
                        })
                    }
                } catch (error) {
                    console.error('[postdot-api-keys] failed to record key use', error)
                }
            }

            return {
                keyId: verified.key.id,
                name: verified.key.name ?? null,
                projectIds:
                    metadata.postdotProjectAccess === 'all'
                        ? null
                        : (metadata.postdotProjectIds ?? []),
                ownerUserId: verified.key.referenceId,
                displayName: `API key: ${verified.key.name ?? verified.key.id}`,
                actsAs: metadata.postdotAgent === undefined ? 'api_token' : 'agent',
                permissions: verified.key.permissions,
            }
        } catch {
            return null
        }
    }
}
