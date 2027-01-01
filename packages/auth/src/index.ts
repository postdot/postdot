import { AsyncLocalStorage } from 'node:async_hooks'

import { createAccessStore, type AccessStore, type DatabaseHandle } from '@postdot/db'
import { APIError, betterAuth, type Auth, type BetterAuthOptions } from 'better-auth'
import { hashPassword } from 'better-auth/crypto'

import { protectOidcLogout, retainOidcLogoutHint } from './oidc-account-tokens'
import {
    createPostdotAuthPlugins,
    postdotOidcProviderId,
    type PostdotOidcProvider,
    type PostdotPasskeyOptions,
    type PostdotAuthInvitationOptions,
    type PostdotAuthPluginHooks,
    type PostdotAuthPlugins,
} from './plugins'
import { postdotSqlAdapter } from './sql-adapter'

export type { PostdotAuthInvitationOptions, PostdotOrganizationInvitationEmail } from './plugins'
export { postdotUserApiKeyConfigId } from '@postdot/core'
export { oidcDiscoveryUrl, postdotOidcProviderId, type PostdotOidcProvider } from './plugins'
export { createPostdotAuthServerActions, type PostdotAuthServerActions } from './server-actions'

const bootstrapAuthorizationContext = new AsyncLocalStorage<boolean>()
const memberProvisioningAuthorizationContext = new AsyncLocalStorage<boolean>()

/**
 * Allows the server's verified `/api/instance/bootstrap` handler to create the
 * first administrator through Better Auth even when open public signup is
 * closed (`POSTDOT_BOOTSTRAP_MODE=token_required`).
 */
export function runWithAuthorizedBootstrap<Result>(
    callback: () => Promise<Result>
): Promise<Result> {
    return bootstrapAuthorizationContext.run(true, callback)
}

/**
 * Allows an authorized administrator request (`POST /api/access/members`) to
 * create enabled instance members or service accounts directly without
 * opening public unauthenticated signups.
 */
export function runWithAuthorizedMemberProvisioning<Result>(
    callback: () => Promise<Result>
): Promise<Result> {
    return memberProvisioningAuthorizationContext.run(true, callback)
}

/** Written only by Postdot's socket/proxy boundary; never trust it from the wire. */
export const postdotClientIpHeader = 'x-postdot-client-ip'

export const postdotPasswordPolicy = {
    minimumLength: 8,
    maximumLength: 128,
} as const

/** Hashes an offline-recovered password with the same format used by Better Auth. */
export function hashPostdotPassword(password: string): Promise<string> {
    return hashPassword(password)
}

export interface PostdotAuthVerificationEmail {
    readonly user: {
        readonly email: string
        readonly name: string
    }
    readonly url: string
    readonly token: string
}

export interface PostdotAuthEmailOptions {
    /** Live transport availability for explicit email requests. */
    readonly emailDeliveryAvailable?: () => boolean
    /** Optional deployment-provided account verification mail delivery. */
    readonly sendEmailVerification?: (input: PostdotAuthVerificationEmail) => Promise<void> | void
    /** Optional deployment-provided password reset mail delivery. */
    readonly sendPasswordResetEmail?: (input: PostdotAuthVerificationEmail) => Promise<void> | void
    /** Send account verification mail after a successful email/password signup. */
    readonly sendEmailVerificationOnSignUp?: boolean
}

export interface PostdotAuthRuntimeOptions
    extends
        Pick<BetterAuthOptions, 'baseURL' | 'secret' | 'trustedOrigins' | 'logger'>,
        PostdotAuthInvitationOptions,
        PostdotAuthEmailOptions {
    /** Shared Postdot access state used by the Better Auth bootstrap hooks. */
    readonly access?: AccessStore
    /**
     * Governs whether unauthenticated `/api/auth/sign-up/email` can claim a
     * fresh instance. When `false`, first-run bootstrap requires an authorized
     * `/api/instance/bootstrap` request.
     */
    readonly isOpenSignupAllowed?: () => Promise<boolean> | boolean
    /**
     * Test-only escape hatch for parallel browser fixtures. Production callers
     * must leave this disabled so the first account remains the sole bootstrap
     * path and later users arrive through invitations.
     */
    /**
     * Test runtimes only. Each account owns the workspace, or with `members` is a plain member of
     * the first one's: what a person gets on a real installation when they are invited.
     */
    readonly allowAdditionalSignups?: boolean | 'members'
    /** Single sign-on provider, when the installation configured one. */
    readonly oidc?: PostdotOidcProvider
}

type PostdotAuthOptions = BetterAuthOptions & {
    database: NonNullable<BetterAuthOptions['database']>
    databaseHooks: NonNullable<BetterAuthOptions['databaseHooks']>
    emailAndPassword: { enabled: true } & NonNullable<BetterAuthOptions['emailAndPassword']>
    plugins: PostdotAuthPlugins
}

/**
 * These Better Auth mutations are deliberately server-only in Postdot. Their
 * native handlers do not know about Postdot's instance membership invariants or
 * the actor projection, so exposing them over the public auth mount would let
 * a caller bypass the guarded Postdot routes. The plugin remains the owner of
 * the underlying records and server-side `auth.api` calls continue to use it.
 */
const postdotManagedAuthMutationPaths = new Set([
    '/admin/create-user',
    '/admin/remove-user',
    '/admin/set-role',
    '/admin/ban-user',
    '/admin/unban-user',
    '/api-key/create',
    '/api-key/update',
    '/api-key/delete',
    '/organization/invite-member',
    '/organization/cancel-invitation',
    '/organization/remove-member',
    '/organization/update-member-role',
    '/organization/create-team',
    '/organization/update-team',
    '/organization/remove-team',
    '/organization/add-team-member',
    '/organization/remove-team-member',
    '/organization/delete',
    '/organization/update',
    '/organization/leave',
])

function isPostdotManagedAuthMutation(path: string): boolean {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`
    return [...postdotManagedAuthMutationPaths].some(
        candidate => normalizedPath === candidate || normalizedPath.endsWith(candidate)
    )
}

/**
 * The Better Auth router type cannot infer endpoints from a tuple assembled by
 * a factory. Keep the small server-only surface Postdot calls explicitly typed
 * instead of spreading an `any` cast into the API layer.
 */
export interface PostdotOrganizationAuthApi {
    createOrganization(input: {
        body: {
            name: string
            slug: string
            userId?: string
            logo?: string | null
            metadata?: Record<string, unknown>
        }
        headers?: Headers
    }): Promise<{ readonly id: string; readonly name: string; readonly slug: string }>
    deleteOrganization(input: {
        body: { organizationId: string }
        headers: Headers
    }): Promise<unknown>
    addMember(input: {
        body: {
            organizationId: string
            userId?: string
            email?: string
            role: string | string[]
        }
        headers?: Headers
    }): Promise<{
        readonly id: string
        readonly organizationId: string
        readonly userId: string
        readonly role: string
    }>
    updateMemberRole(input: {
        body: {
            memberId: string
            role: string | string[]
            organizationId: string
        }
        headers: Headers
    }): Promise<unknown>
    removeMember(input: {
        body: { memberIdOrEmail: string; organizationId: string }
        headers: Headers
    }): Promise<unknown>
    leaveOrganization(input: {
        body: { organizationId: string }
        headers: Headers
    }): Promise<unknown>
}

export interface PostdotOrganizationMember {
    readonly id: string
    readonly organizationId: string
    readonly role: string
    readonly createdAt: Date
    readonly userId: string
    readonly user: {
        readonly id: string
        readonly email: string
        readonly name: string
        readonly image?: string | null
    }
}

export interface PostdotApiKeyRecord {
    readonly id: string
    readonly configId: string
    readonly name: string | null
    readonly referenceId: string
    readonly key?: string
    readonly prefix: string | null
    readonly start: string | null
    readonly enabled: boolean
    readonly expiresAt: Date | null
    readonly createdAt: Date
    readonly updatedAt: Date
    readonly metadata: unknown
    readonly permissions: Record<string, readonly string[]> | null
}

export interface PostdotApiKeyAuthApi {
    /** Server-only: delete expired keys now (the plugin otherwise runs this as keys are used). */
    deleteAllExpiredApiKeys(): Promise<unknown>
    createApiKey(input: {
        body: {
            configId?: string
            name: string
            organizationId?: string
            userId?: string
            expiresIn?: number | null
            metadata?: unknown
            permissions?: Record<string, string[]>
        }
        headers?: Headers
    }): Promise<PostdotApiKeyRecord & { readonly key: string }>
    listApiKeys(input: {
        query: { configId?: string; organizationId?: string; limit?: number; offset?: number }
        headers: Headers
    }): Promise<{ readonly apiKeys: readonly PostdotApiKeyRecord[]; readonly total: number }>
    deleteApiKey(input: {
        body: { configId?: string; keyId: string }
        headers: Headers
    }): Promise<{ readonly success: boolean }>
    updateApiKey(input: {
        body: {
            configId?: string
            keyId: string
            userId?: string
            metadata?: unknown
            name?: string
            expiresIn?: number | null
            permissions?: Record<string, string[]> | null
        }
        headers?: Headers
    }): Promise<PostdotApiKeyRecord>
    verifyApiKey(input: {
        body: { configId?: string; key: string }
    }): Promise<
        | { readonly valid: true; readonly error: null; readonly key: PostdotApiKeyRecord }
        | { readonly valid: false; readonly error: unknown; readonly key: null }
    >
}

export interface PostdotOrganizationInvitation {
    readonly id: string
    readonly email: string
    readonly role: string
    readonly organizationId: string
    readonly projectId?: string | null
    readonly projectRole?: string | null
    readonly inviterId: string
    readonly status: string
    readonly expiresAt: Date
    readonly createdAt: Date
    readonly teamId?: string
}

export interface PostdotOrganizationInvitationDetails extends PostdotOrganizationInvitation {
    readonly organizationName: string
    readonly organizationSlug: string
    readonly inviterEmail: string
}

export interface PostdotOrganizationTeam {
    readonly id: string
    readonly name: string
    readonly organizationId: string
    readonly memberCount?: number
    readonly createdAt: Date
    readonly updatedAt?: Date
}

export interface PostdotOrganizationTeamMember {
    readonly id: string
    readonly teamId: string
    readonly userId: string
    readonly createdAt: Date
}

export interface PostdotOrganizationInvitationAuthApi {
    listMembers(input: {
        query: { organizationId: string; limit?: number; offset?: number }
        headers: Headers
    }): Promise<{
        readonly members: readonly PostdotOrganizationMember[]
        readonly total: number
    }>
    listInvitations(input: {
        query: { organizationId: string }
        headers: Headers
    }): Promise<readonly PostdotOrganizationInvitation[]>
    createInvitation(input: {
        body: {
            email: string
            role: string | string[]
            organizationId: string
            resend?: boolean
            teamId?: string | string[]
            projectId?: string
            projectRole?: string
        }
        headers: Headers
    }): Promise<PostdotOrganizationInvitation>
    getInvitation(input: {
        query: { id: string }
        headers: Headers
    }): Promise<PostdotOrganizationInvitationDetails>
    acceptInvitation(input: { body: { invitationId: string }; headers: Headers }): Promise<{
        readonly invitation: PostdotOrganizationInvitation
        readonly member: {
            readonly id: string
            readonly organizationId: string
            readonly userId: string
            readonly role: string
            readonly createdAt: Date
        }
    }>
    cancelInvitation(input: {
        body: { invitationId: string }
        headers: Headers
    }): Promise<PostdotOrganizationInvitation>
    listOrganizationTeams(input: {
        query: { organizationId: string }
        headers: Headers
    }): Promise<readonly PostdotOrganizationTeam[]>
    createTeam(input: {
        body: { name: string; organizationId: string }
        headers: Headers
    }): Promise<PostdotOrganizationTeam>
    updateTeam(input: {
        body: {
            teamId: string
            data: { name?: string; organizationId?: string }
        }
        headers: Headers
    }): Promise<PostdotOrganizationTeam>
    listTeamMembers(input: {
        query: { teamId: string }
        headers: Headers
    }): Promise<readonly PostdotOrganizationTeamMember[]>
    addTeamMember(input: {
        body: { teamId: string; userId: string; organizationId: string }
        headers: Headers
    }): Promise<PostdotOrganizationTeamMember>
    removeTeamMember(input: {
        body: { teamId: string; userId: string; organizationId: string }
        headers: Headers
    }): Promise<{ readonly message: string }>
}

export interface PostdotAdminAuthApi {
    createUser(input: {
        body: {
            email: string
            name: string
            password?: string
            role?: 'admin' | 'user' | ('admin' | 'user')[]
        }
    }): Promise<{
        readonly user: {
            readonly id: string
            readonly email: string
            readonly name: string
            readonly role?: string | null
        }
    }>
    setRole(input: {
        body: { userId: string; role: string | string[] }
        headers: Headers
    }): Promise<unknown>
    banUser(input: {
        body: { userId: string; banReason?: string; banExpiresIn?: number }
        headers: Headers
    }): Promise<unknown>
    unbanUser(input: { body: { userId: string }; headers: Headers }): Promise<unknown>
}

export interface PostdotTwoFactorAuthApi {
    enableTwoFactor(input: {
        body: { password: string; issuer?: string }
        headers: Headers
    }): Promise<{
        readonly method: 'totp'
        readonly totpURI: string
        readonly backupCodes: readonly string[]
    }>
    disableTwoFactor(input: {
        body: { password: string }
        headers: Headers
    }): Promise<{ readonly status: boolean }>
    verifyTOTP(input: {
        body: { code: string; trustDevice?: boolean }
        headers: Headers
    }): Promise<{ readonly token?: string; readonly user?: unknown }>
    verifyBackupCode(input: {
        body: { code: string; trustDevice?: boolean; disableSession?: boolean }
        headers: Headers
    }): Promise<{ readonly token?: string; readonly user?: unknown }>
    generateBackupCodes(input: {
        body: { password: string }
        headers: Headers
    }): Promise<{ readonly status: boolean; readonly backupCodes: readonly string[] }>
    getTOTPURI(input: {
        body: { password: string }
        headers: Headers
    }): Promise<{ readonly totpURI: string }>
}

export type PostdotAuth = Auth<PostdotAuthOptions> & {
    readonly api: Auth<PostdotAuthOptions>['api'] &
        PostdotOrganizationAuthApi &
        PostdotApiKeyAuthApi &
        PostdotOrganizationInvitationAuthApi &
        PostdotAdminAuthApi &
        PostdotTwoFactorAuthApi
}

export function createAuth(
    database: DatabaseHandle,
    runtimeOptions: PostdotAuthRuntimeOptions = {}
): PostdotAuth {
    const {
        access: accessOption,
        isOpenSignupAllowed = () => true,
        allowAdditionalSignups = false,
        organizationInvitationURL,
        requireEmailVerificationOnInvitation,
        sendOrganizationInvitationEmail,
        sendEmailVerification,
        sendEmailVerificationOnSignUp,
        sendPasswordResetEmail,
        emailDeliveryAvailable,
        oidc,
        ...betterAuthOptions
    } = runtimeOptions
    const access = accessOption ?? createAccessStore(database)
    const hasPendingBetterAuthInvitationForEmail = async (email: string): Promise<boolean> =>
        (await database.sql
            .statement<{ readonly id: string }, [email: string, now: number]>(`
                select id
                from invitation
                where lower(email) = lower(?1)
                  and status = 'pending'
                  and expires_at > ?2
                limit 1
            `)
            .get(email.trim(), Date.now())) !== null

    return betterAuth({
        ...betterAuthOptions,
        appName: 'Postdot',
        account: {
            storeAccountCookie: false,
            accountLinking: {
                enabled: true,
                // A sign-in from the identity provider joins the Postdot account with the
                // same address only when the provider verified it. The local address need
                // not be verified: accounts exist only through an invitation or an
                // administrator, so the installation chose that address, and many
                // installations run without e-mail delivery.
                requireLocalEmailVerified: false,
                allowDifferentEmails: false,
            },
        },
        advanced: {
            ipAddress: { ipAddressHeaders: [postdotClientIpHeader] },
            // Said out loud, or Better Auth turns the check off in tests, which then accept what
            // an installation refuses: a phone could not finish a two-step sign-in (0.12.91).
            disableOriginCheck: false,
        },
        // Reading one's own session guesses nothing, and every page of Studio starts with it: an
        // office behind one address reached the general limit and saw pages that could not load.
        rateLimit: { customRules: { '/get-session': false } },
        database: postdotSqlAdapter(database),
        hooks: {
            before: async context => {
                // Better Auth exposes `path` on the runtime middleware context,
                // but it is not part of the public hook type in 1.7 yet.
                const authContext = context as typeof context & {
                    readonly path?: string
                    readonly context: Parameters<typeof protectOidcLogout>[0]
                }

                if (authContext.path === '/sign-out') protectOidcLogout(authContext.context)

                if (emailDeliveryAvailable?.() === false) {
                    if (authContext.path === '/request-password-reset') {
                        throw new APIError('BAD_REQUEST', {
                            code: 'RESET_PASSWORD_DISABLED',
                            message:
                                'Password recovery is unavailable because email delivery is not configured',
                        })
                    }
                    if (authContext.path === '/send-verification-email') {
                        throw new APIError('BAD_REQUEST', {
                            code: 'VERIFICATION_EMAIL_NOT_ENABLED',
                            message: 'Verification email delivery is not configured',
                        })
                    }
                }

                if (authContext.path === '/update-user') {
                    const body = authContext.body as Record<string, unknown> | undefined
                    if (body && Object.hasOwn(body, 'image')) {
                        throw new APIError('BAD_REQUEST', {
                            message: 'Use the personal avatar route to update an image',
                        })
                    }
                    if (
                        !body ||
                        typeof body.name !== 'string' ||
                        body.name.trim().length === 0 ||
                        body.name.trim().length > 100
                    ) {
                        throw new APIError('BAD_REQUEST', {
                            message: 'Name must contain between 1 and 100 characters',
                        })
                    }
                    body.name = body.name.trim()
                }

                if (
                    authContext.request !== undefined &&
                    authContext.path !== undefined &&
                    isPostdotManagedAuthMutation(authContext.path)
                ) {
                    throw new APIError('FORBIDDEN', {
                        message: 'Use the corresponding Postdot access route for this operation',
                    })
                }
            },
        },
        emailAndPassword: {
            enabled: true,
            revokeSessionsOnPasswordReset: true,
            minPasswordLength: postdotPasswordPolicy.minimumLength,
            maxPasswordLength: postdotPasswordPolicy.maximumLength,
            ...(sendPasswordResetEmail === undefined
                ? {}
                : {
                      sendResetPassword: async (data: {
                          user: { email: string; name: string }
                          url: string
                          token: string
                      }) => {
                          await sendPasswordResetEmail(data)
                      },
                  }),
        },
        ...(sendEmailVerification === undefined && sendEmailVerificationOnSignUp === undefined
            ? {}
            : {
                  emailVerification: {
                      ...(sendEmailVerification === undefined
                          ? {}
                          : {
                                sendVerificationEmail: async (data: {
                                    user: { email: string; name: string }
                                    url: string
                                    token: string
                                }) => {
                                    await sendEmailVerification(data)
                                },
                            }),
                      ...(sendEmailVerificationOnSignUp === undefined
                          ? {}
                          : { sendOnSignUp: sendEmailVerificationOnSignUp }),
                  },
              }),
        plugins: createPostdotAuthPlugins(
            {
                afterOrganizationInvitationAccepted: async ({
                    organizationId,
                    userId,
                    displayName,
                    teamId,
                    projectId,
                    projectRole,
                }) => {
                    // Workspace invitations are the product-level membership
                    // flow. Keep the legacy instance projection in sync, but
                    // do not try to interpret workspace roles as project roles.
                    const workspace = await access.ensureInstanceMembershipForWorkspaceMember({
                        organizationId,
                        userId,
                    })
                    if (workspace !== null) {
                        if (
                            projectId !== undefined &&
                            (projectRole === 'editor' || projectRole === 'viewer')
                        ) {
                            await access.grantProjectUserAccess({
                                projectId,
                                userId,
                                role: projectRole,
                            })
                        }
                        if (teamId !== undefined) {
                            await access.syncTeamMemberToProjectGrants({
                                teamId,
                                userId,
                                displayName,
                            })
                        }
                        return
                    }

                    // A Better Auth organization that is not backed by a
                    // Postdot workspace is legacy data. It must not grant
                    // project access after the workspace/grant boundary is
                    // established.
                },
                afterOrganizationTeamMemberAdded: async ({
                    organizationId,
                    teamId,
                    userId,
                    displayName,
                }) => {
                    // Only workspace teams can grant Postdot project access.
                    // Legacy Better Auth organizations are not part of the
                    // product-level group model.
                    if ((await access.getWorkspaceByOrganizationId(organizationId)) === null) return
                    await access.syncTeamMemberToProjectGrants({ teamId, userId, displayName })
                },
            } satisfies PostdotAuthPluginHooks,
            {
                organizationInvitationURL,
                requireEmailVerificationOnInvitation,
                sendOrganizationInvitationEmail,
            },
            allowAdditionalSignups !== false,
            resolvePasskeyOptions(betterAuthOptions.baseURL, betterAuthOptions.trustedOrigins),
            oidc
        ),
        databaseHooks: {
            user: {
                create: {
                    before: async (data, context) => {
                        // The first account is claimed from account.create.before,
                        // after Better Auth has inserted the user in the same
                        // transaction. This early guard keeps public signup closed
                        // without creating an orphan user row.
                        const invited =
                            (await access.hasPendingInvitationForEmail(data.email)) ||
                            (await hasPendingBetterAuthInvitationForEmail(data.email))
                        const instanceSignupAllowed = await access.isSignupAllowed()
                        const authorizedBootstrap =
                            bootstrapAuthorizationContext.getStore() === true &&
                            instanceSignupAllowed
                        const authorizedMemberProvisioning =
                            memberProvisioningAuthorizationContext.getStore() === true
                        const openSignupAllowed =
                            authorizedBootstrap ||
                            authorizedMemberProvisioning ||
                            (instanceSignupAllowed && (await isOpenSignupAllowed()))
                        // A provider user without an account joins only by invitation,
                        // unless the administrator opted into automatic accounts.
                        const providerAutoCreate =
                            oidc?.allowAutoCreate === true && isOidcCallback(context)
                        if (
                            !allowAdditionalSignups &&
                            !openSignupAllowed &&
                            !invited &&
                            !providerAutoCreate
                        ) {
                            return false
                        }

                        // Better Auth Admin owns the durable instance-admin role.
                        // Postdot's instance membership remains the installation-level
                        // access boundary while preserving route and audit context.
                        return (await access.getInstanceState()).state === 'claimable'
                            ? { data: { ...data, role: 'admin' } }
                            : { data }
                    },
                    after: async (user, context) => {
                        // An automatic provider account joins the installation and its
                        // default workspace as a member, with no project access yet.
                        if (oidc?.allowAutoCreate !== true || !isOidcCallback(context)) return
                        if ((await access.getInstanceMembership(user.id)) !== null) return
                        if (
                            (await access.hasPendingInvitationForEmail(user.email)) ||
                            (await hasPendingBetterAuthInvitationForEmail(user.email))
                        ) {
                            return
                        }
                        await access.provisionDirectInstanceMembership({
                            userId: user.id,
                            role: 'member',
                            displayName: user.name,
                        })
                    },
                },
                update: {
                    after: async (user, context) => {
                        if (
                            context?.path === '/two-factor/disable' &&
                            (user as { readonly twoFactorEnabled?: boolean | null })
                                .twoFactorEnabled !== true
                        ) {
                            // Better Auth expires only the current browser's trust-device cookie.
                            // Remove every stored trusted device for this account so turning
                            // two-factor off clears all of them consistently.
                            await database.sql
                                .statement<void, [userId: string]>(
                                    "delete from verification where identifier like 'trust-device-%' and value = ?1"
                                )
                                .run(user.id)
                        }
                    },
                },
            },
            account: {
                create: {
                    before: async (account, context) => {
                        const allowed =
                            account.providerId === postdotOidcProviderId
                                ? {
                                      data: {
                                          ...account,
                                          ...(await retainOidcLogoutHint(account, context)),
                                      },
                                  }
                                : true
                        // A claimed instance must not reject later account links. The
                        // user hook above has already closed public user creation; this
                        // hook only performs the atomic first-account claim while the
                        // instance is still claimable. Returning false after bootstrap
                        // would also break OAuth/account-link flows for existing users.
                        if (allowAdditionalSignups) {
                            if ((await access.getInstanceState()).state === 'claimable') {
                                const result = await access.claimFirstAccountInCurrentTransaction({
                                    userId: account.userId,
                                })
                                return result.kind === 'claimed' ? allowed : false
                            }
                            await access.ensureTestAdminMembershipInCurrentTransaction({
                                userId: account.userId,
                                asMember: allowAdditionalSignups === 'members',
                            })
                            return allowed
                        }

                        if ((await access.getInstanceState()).state !== 'claimable') return allowed

                        const result = await access.claimFirstAccountInCurrentTransaction({
                            userId: account.userId,
                        })
                        return result.kind === 'claimed' ? allowed : false
                    },
                },
                update: {
                    before: async (account, context) => ({
                        data:
                            account.providerId === postdotOidcProviderId || isOidcCallback(context)
                                ? { ...account, ...(await retainOidcLogoutHint(account, context)) }
                                : account,
                    }),
                },
            },
        },
    }) as unknown as PostdotAuth
}

/**
 * Passkeys are bound to the host name people open Studio on (the relying party ID): the
 * first trusted origin (POSTDOT_WEB_ORIGIN), else BETTER_AUTH_URL. Changing the domain makes
 * existing passkeys unusable, which the sign-in guide states.
 *
 * Browsers refuse an IP address as relying party ID. A loopback address (a local machine,
 * the browser tests) therefore uses `localhost`, which reaches the same server.
 */
export function resolvePasskeyOptions(
    baseURL: unknown,
    trustedOrigins: unknown
): PostdotPasskeyOptions {
    const origins: URL[] = []
    const add = (value: unknown) => {
        if (typeof value !== 'string' || value.length === 0 || value.includes('*')) return
        try {
            origins.push(new URL(value))
        } catch {
            // Not an absolute origin; Better Auth handles its own patterns.
        }
    }
    if (Array.isArray(trustedOrigins)) trustedOrigins.forEach(add)
    add(baseURL)
    const primary = origins[0]
    const expected = new Set(origins.map(origin => origin.origin))
    for (const origin of origins) {
        const twin = loopbackTwin(origin)
        if (twin !== null) expected.add(twin)
    }
    const rpID =
        primary === undefined
            ? 'localhost'
            : isLoopbackAddress(primary.hostname)
              ? 'localhost'
              : primary.hostname
    return { rpID, origins: [...expected] }
}

/** True while Better Auth handles the return from the installation's identity provider. */
function isOidcCallback(context: { readonly path?: string; readonly params?: unknown } | null) {
    if (context === null || context.path === undefined) return false
    const params = context.params as { readonly id?: unknown; readonly providerId?: unknown }
    return (
        context.path.includes('/callback/') &&
        (params?.id === postdotOidcProviderId ||
            params?.providerId === postdotOidcProviderId ||
            context.path.endsWith(`/${postdotOidcProviderId}`))
    )
}

function isLoopbackAddress(hostname: string): boolean {
    return hostname === '127.0.0.1' || hostname === '[::1]'
}

/** `http://127.0.0.1:5173` and `http://localhost:5173` reach the same local server. */
export function loopbackTwin(origin: URL): string | null {
    if (!isLoopbackAddress(origin.hostname)) return null
    const twin = new URL(origin.href)
    twin.hostname = 'localhost'
    return twin.origin
}
