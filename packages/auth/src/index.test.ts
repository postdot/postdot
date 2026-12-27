import { describe, expect, it } from 'bun:test'

import { createAccessStore, createManualStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { verifyPassword } from 'better-auth/crypto'

import {
    createAuth,
    hashPostdotPassword,
    postdotUserApiKeyConfigId,
    postdotPasswordPolicy,
    type PostdotAuthRuntimeOptions,
    type PostdotAuthVerificationEmail,
    type PostdotOrganizationInvitationEmail,
} from './index'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'

async function createFixture(
    options: Pick<
        PostdotAuthRuntimeOptions,
        | 'allowAdditionalSignups'
        | 'organizationInvitationURL'
        | 'requireEmailVerificationOnInvitation'
        | 'sendOrganizationInvitationEmail'
        | 'sendEmailVerification'
        | 'sendEmailVerificationOnSignUp'
        | 'sendPasswordResetEmail'
    > = {}
) {
    const { database } = await openTestDatabase()
    const access = createAccessStore(database)

    return {
        auth: createAuth(database, {
            baseURL,
            secret,
            // Studio, when it has an address of its own.
            trustedOrigins: ['https://app.example.test'],
            access,
            allowAdditionalSignups: options.allowAdditionalSignups,
            organizationInvitationURL: options.organizationInvitationURL,
            requireEmailVerificationOnInvitation: options.requireEmailVerificationOnInvitation,
            sendOrganizationInvitationEmail: options.sendOrganizationInvitationEmail,
            sendEmailVerification: options.sendEmailVerification,
            sendEmailVerificationOnSignUp: options.sendEmailVerificationOnSignUp,
            sendPasswordResetEmail: options.sendPasswordResetEmail,
        }),
        access,
        database,
        manualStore: createManualStore(database, { now: Date.now }),
    }
}

describe('Postdot authentication', () => {
    it('keeps answering who is signed in to an office behind one address', async () => {
        const { auth } = await createFixture({})
        // Better Auth limits requests in production only.
        ;(await auth.$context).rateLimit.enabled = true
        const statuses = new Set<number>()
        for (let index = 0; index < 120; index += 1)
            statuses.add(
                (await auth.handler(new Request(`${baseURL}/api/auth/get-session`))).status
            )
        expect([...statuses]).toEqual([200])
    })

    for (const fixtureMode of [false, true]) {
        it(`keeps the production member cap while allowing the shared fixture population (fixture mode ${fixtureMode})`, async () => {
            const { auth, access, database } = await createFixture({
                allowAdditionalSignups: fixtureMode,
            })
            const signup = (email: string) =>
                auth.handler(
                    new Request(`${baseURL}/api/auth/sign-up/email`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', origin: baseURL },
                        body: JSON.stringify({
                            email,
                            name: email,
                            password: 'membership-fixture-password',
                        }),
                    })
                )
            try {
                const owner = await signup('limit-owner@postdot.local')
                expect(owner.status).toBe(200)
                const workspace = (await access.getDefaultWorkspace())!
                await database.sql.transaction(async () => {
                    for (let index = 0; index < 100; index++) {
                        const id = `limit-member-${index}`
                        await database.sql
                            .statement(`insert into "user" (id, name, email, email_verified, created_at, updated_at)
                            values (?1, ?1, ?2, 0, 0, 0)`)
                            .run(id, `${id}@postdot.local`)
                        await database.sql
                            .statement(`insert into member (id, organization_id, user_id, role, created_at)
                            values (?1, ?2, ?1, 'member', 0)`)
                            .run(id, workspace.organizationId)
                    }
                })
                const invitation = await auth.api.createInvitation({
                    body: {
                        organizationId: workspace.organizationId,
                        email: 'limit-invitee@postdot.local',
                        role: 'member',
                    },
                    headers: new Headers({
                        cookie: owner.headers.get('set-cookie')!.split(';')[0]!,
                    }),
                })
                const invited = await signup('limit-invitee@postdot.local')
                expect(invited.status).toBe(200)
                const accepted = await auth.handler(
                    new Request(`${baseURL}/api/auth/organization/accept-invitation`, {
                        method: 'POST',
                        headers: {
                            'content-type': 'application/json',
                            origin: baseURL,
                            cookie: invited.headers.get('set-cookie')!.split(';')[0]!,
                        },
                        body: JSON.stringify({ invitationId: invitation.id }),
                    })
                )
                expect(accepted.status).toBe(fixtureMode ? 200 : 403)
                if (!fixtureMode)
                    expect(await accepted.json()).toMatchObject({
                        code: 'ORGANIZATION_MEMBERSHIP_LIMIT_REACHED',
                    })
            } finally {
                await closeTestDatabase(database)
            }
        })
    }

    it('keeps auth reads outside an uncommitted Postdot transaction', async () => {
        const { auth, database } = await createFixture()
        const entered = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        let transaction: Promise<unknown> | undefined
        let lookup: Promise<unknown> | undefined
        try {
            const { adapter } = await auth.$context
            transaction = database.sql
                .transaction(async () => {
                    await database.sql
                        .statement(`
                    insert into "user" (id, name, email, email_verified, created_at, updated_at)
                    values ('rolled-back', 'Uncommitted', 'uncommitted@example.com', 0, 0, 0)
                `)
                        .run()
                    entered.resolve()
                    await release.promise
                    throw new Error('rollback auth fixture')
                })
                .catch(error => error as unknown)
            await entered.promise
            let readFinished = false
            lookup = adapter
                .findOne({ model: 'user', where: [{ field: 'id', value: 'rolled-back' }] })
                .then(value => {
                    readFinished = true
                    return value
                })
            await new Promise<void>(resolve => setTimeout(resolve, 0))
            // SQLite serializes through the writer gate, so the read waits; PostgreSQL
            // reads a committed snapshot without waiting. Neither sees the row.
            if (database.sql.dialect === 'sqlite') expect(readFinished).toBe(false)
            release.resolve()
            expect(await transaction).toEqual(new Error('rollback auth fixture'))
            expect(await lookup).toBeNull()
        } finally {
            release.resolve()
            await Promise.allSettled([transaction, lookup])
            await closeTestDatabase(database)
        }
    })

    it('uses Better Auth password hashes for offline recovery', async () => {
        const password = 'recovered-password-123'
        const hash = await hashPostdotPassword(password)

        expect(hash).not.toBe(password)
        expect(await verifyPassword({ hash, password })).toBe(true)
        expect(await verifyPassword({ hash, password: 'different-password-123' })).toBe(false)
    })

    it('exposes Better Auth through its standard health endpoint', async () => {
        const { auth, database } = await createFixture()

        try {
            const response = await auth.handler(new Request(`${baseURL}/api/auth/ok`))

            expect(response.status).toBe(200)
            expect(await response.json()).toEqual({ ok: true })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('creates an email account and resolves its session through HTTP', async () => {
        const { auth, database } = await createFixture()

        try {
            const signUpResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                    },
                    body: JSON.stringify({
                        email: 'operator@postdot.local',
                        name: 'Postdot Operator',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )

            expect(signUpResponse.status).toBe(200)

            const signUpBody = (await signUpResponse.json()) as {
                user: { email: string; name: string }
            }
            expect(signUpBody.user).toMatchObject({
                email: 'operator@postdot.local',
                name: 'Postdot Operator',
            })

            const sessionCookie = signUpResponse.headers.get('set-cookie')?.split(';', 1)[0]
            expect(sessionCookie).toBeDefined()

            const sessionResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/get-session`, {
                    headers: {
                        cookie: sessionCookie ?? '',
                    },
                })
            )

            expect(sessionResponse.status).toBe(200)
            const sessionBody = (await sessionResponse.json()) as {
                user: { email: string }
            }
            expect(sessionBody.user.email).toBe('operator@postdot.local')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('gives the bootstrap account admin capabilities and supports user API keys', async () => {
        const { auth, database } = await createFixture()
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const signUpResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'owner@postdot.local',
                        name: 'Postdot Owner',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(signUpResponse.status).toBe(200)

            const signUpBody = (await signUpResponse.json()) as { user: { id: string } }
            expect(
                await database.sql
                    .statement<{ role: string | null }, [string]>(
                        'select role from "user" where id = ?1'
                    )
                    .get(signUpBody.user.id)
            ).toEqual({ role: 'admin' })

            const sessionCookie = signUpResponse.headers.get('set-cookie')?.split(';', 1)[0]
            expect(sessionCookie).toBeDefined()
            const adminResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/admin/list-users?limit=10`, {
                    headers: { cookie: sessionCookie ?? '' },
                })
            )
            expect(adminResponse.status).toBe(200)
            expect(await adminResponse.json()).toMatchObject({
                users: [expect.objectContaining({ id: signUpBody.user.id })],
            })

            const unguardedRoleMutation = await auth.handler(
                new Request(`${baseURL}/api/auth/admin/set-role`, {
                    method: 'POST',
                    headers: {
                        ...headers,
                        cookie: sessionCookie ?? '',
                    },
                    body: JSON.stringify({ userId: signUpBody.user.id, role: 'user' }),
                })
            )
            expect(unguardedRoleMutation.status).toBe(403)

            const unguardedApiKeyMutation = await auth.handler(
                new Request(`${baseURL}/api/auth/api-key/create`, {
                    method: 'POST',
                    headers: {
                        ...headers,
                        cookie: sessionCookie ?? '',
                    },
                    body: JSON.stringify({
                        name: 'Unbound key must be rejected',
                        organizationId: 'not-a-postdot-project',
                    }),
                })
            )
            expect(unguardedApiKeyMutation.status).toBe(403)

            const unguardedOrganizationMutation = await auth.handler(
                new Request(`${baseURL}/api/auth/organization/invite-member`, {
                    method: 'POST',
                    headers: {
                        ...headers,
                        cookie: sessionCookie ?? '',
                    },
                    body: JSON.stringify({
                        email: 'bypass@postdot.local',
                        role: 'viewer',
                        organizationId: 'not-a-postdot-project',
                    }),
                })
            )
            expect(unguardedOrganizationMutation.status).toBe(403)

            const createdKey = await auth.api.createApiKey({
                body: {
                    name: 'CI key',
                    configId: postdotUserApiKeyConfigId,
                    userId: signUpBody.user.id,
                    expiresIn: 24 * 60 * 60,
                    metadata: {
                        postdotApiKeyVersion: 2,
                        postdotProjectAccess: 'all',
                    },
                },
            })
            expect(createdKey.key).toMatch(/^postdot_pat_/)
            expect(createdKey.expiresAt).toBeInstanceOf(Date)

            const verified = await auth.api.verifyApiKey({ body: { key: createdKey.key } })
            expect(verified).toMatchObject({
                valid: true,
                key: { configId: postdotUserApiKeyConfigId, referenceId: signUpBody.user.id },
            })

            const listed = await auth.api.listApiKeys({
                query: { configId: postdotUserApiKeyConfigId },
                headers: new Headers({ cookie: sessionCookie ?? '' }),
            })
            expect(listed.total).toBe(1)
            expect(listed.apiKeys[0]).toMatchObject({
                id: createdKey.id,
                name: 'CI key',
                referenceId: signUpBody.user.id,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('uses organization invitations with Better Auth roles and expiry', async () => {
        const { auth, database } = await createFixture()
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const ownerSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'organization-owner@postdot.local',
                        name: 'Organization Owner',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(ownerSignup.status).toBe(200)
            const owner = (await ownerSignup.json()) as { user: { id: string } }
            const ownerCookie = ownerSignup.headers.get('set-cookie')?.split(';', 1)[0] ?? ''

            const organization = await auth.api.createOrganization({
                body: {
                    name: 'Invitation Project',
                    slug: 'invitation-project-test',
                    userId: owner.user.id,
                },
            })
            const invitation = await auth.api.createInvitation({
                body: {
                    email: 'organization-member@postdot.local',
                    role: 'editor',
                    organizationId: organization.id,
                },
                headers: new Headers({ cookie: ownerCookie }),
            })

            expect(invitation).toMatchObject({
                email: 'organization-member@postdot.local',
                organizationId: organization.id,
                role: 'editor',
                status: 'pending',
            })
            expect(invitation.expiresAt.getTime()).toBeGreaterThan(Date.now())

            const reissuedInvitation = await auth.api.createInvitation({
                body: {
                    email: 'organization-member@postdot.local',
                    role: 'editor',
                    organizationId: organization.id,
                },
                headers: new Headers({ cookie: ownerCookie }),
            })
            expect(reissuedInvitation.id).not.toBe(invitation.id)
            expect(reissuedInvitation.status).toBe('pending')
            expect(
                (
                    await auth.api.listInvitations({
                        query: { organizationId: organization.id },
                        headers: new Headers({ cookie: ownerCookie }),
                    })
                ).filter(
                    candidate =>
                        candidate.email === 'organization-member@postdot.local' &&
                        candidate.status === 'pending'
                )
            ).toEqual([expect.objectContaining({ id: reissuedInvitation.id })])

            const memberSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'organization-member@postdot.local',
                        name: 'Organization Member',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(memberSignup.status).toBe(200)
            const memberCookie = memberSignup.headers.get('set-cookie')?.split(';', 1)[0] ?? ''

            const accepted = await auth.api.acceptInvitation({
                body: { invitationId: reissuedInvitation.id },
                headers: new Headers({ cookie: memberCookie }),
            })
            expect(accepted).toMatchObject({
                invitation: { id: reissuedInvitation.id, status: 'accepted' },
                member: { organizationId: organization.id, role: 'editor' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('forwards optional organization invitation delivery through a deployment hook', async () => {
        const deliveries: PostdotOrganizationInvitationEmail[] = []
        const { auth, database } = await createFixture({
            organizationInvitationURL: ({ id, organizationId }) =>
                `https://app.example.test/invitations/${id}?organizationId=${organizationId}`,
            sendOrganizationInvitationEmail: delivery => {
                deliveries.push(delivery)
            },
        })
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const ownerSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'invitation-sender@postdot.local',
                        name: 'Invitation Sender',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(ownerSignup.status).toBe(200)
            const owner = (await ownerSignup.json()) as { user: { id: string } }
            const ownerCookie = ownerSignup.headers.get('set-cookie')?.split(';', 1)[0] ?? ''

            const organization = await auth.api.createOrganization({
                body: {
                    name: 'Delivery Hook Project',
                    slug: 'delivery-hook-project-test',
                    userId: owner.user.id,
                },
            })
            const invitation = await auth.api.createInvitation({
                body: {
                    email: 'invitation-recipient@postdot.local',
                    role: 'viewer',
                    organizationId: organization.id,
                },
                headers: new Headers({ cookie: ownerCookie }),
            })

            expect(invitation.status).toBe('pending')
            expect(deliveries).toHaveLength(1)
            expect(deliveries[0]).toMatchObject({
                id: invitation.id,
                email: 'invitation-recipient@postdot.local',
                organizationId: organization.id,
                organizationName: 'Delivery Hook Project',
                inviterId: owner.user.id,
                inviterEmail: 'invitation-sender@postdot.local',
                inviterName: 'Invitation Sender',
                invitationURL: `https://app.example.test/invitations/${invitation.id}?organizationId=${organization.id}`,
            })
            expect(deliveries[0]?.expiresAt).toEqual(invitation.expiresAt)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('forwards account verification and password reset delivery through deployment hooks', async () => {
        const verificationDeliveries: PostdotAuthVerificationEmail[] = []
        const resetDeliveries: PostdotAuthVerificationEmail[] = []
        const { auth, database } = await createFixture({
            sendEmailVerificationOnSignUp: true,
            sendEmailVerification: delivery => {
                verificationDeliveries.push(delivery)
            },
            sendPasswordResetEmail: delivery => {
                resetDeliveries.push(delivery)
            },
        })
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const signUpResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'verification-recipient@postdot.local',
                        name: 'Verification Recipient',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(signUpResponse.status).toBe(200)
            const signUp = (await signUpResponse.json()) as { user: { id: string } }
            expect(verificationDeliveries).toHaveLength(1)
            expect(verificationDeliveries[0]).toMatchObject({
                user: {
                    email: 'verification-recipient@postdot.local',
                    name: 'Verification Recipient',
                },
            })
            expect(verificationDeliveries[0]?.url).toContain('/api/auth/verify-email?')

            const resetResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/request-password-reset`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'verification-recipient@postdot.local',
                        redirectTo: 'https://app.example.test/reset-password',
                    }),
                })
            )
            expect(resetResponse.status).toBe(200)
            expect(resetDeliveries).toHaveLength(1)
            expect(resetDeliveries[0]).toMatchObject({
                user: { email: 'verification-recipient@postdot.local' },
            })
            expect(resetDeliveries[0]?.url).toContain('/api/auth/reset-password/')
            expect(signUp.user.id).toBeTruthy()
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('returns the same reset response for known and unknown email addresses', async () => {
        const deliveries: PostdotAuthVerificationEmail[] = []
        const { auth, database } = await createFixture({
            sendPasswordResetEmail: delivery => {
                deliveries.push(delivery)
            },
        })
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const signup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'reset-owner@postdot.local',
                        name: 'Reset Owner',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(signup.status).toBe(200)

            const requestReset = (email: string) =>
                auth.handler(
                    new Request(`${baseURL}/api/auth/request-password-reset`, {
                        method: 'POST',
                        headers,
                        body: JSON.stringify({
                            email,
                            redirectTo: `${baseURL}/reset-password`,
                        }),
                    })
                )
            const knownResponse = await requestReset('reset-owner@postdot.local')
            const unknownResponse = await requestReset('unknown-reset@postdot.local')

            expect(knownResponse.status).toBe(200)
            expect(unknownResponse.status).toBe(200)
            expect(await knownResponse.json()).toEqual(await unknownResponse.json())
            expect(deliveries).toHaveLength(1)
            expect(deliveries[0]?.user.email).toBe('reset-owner@postdot.local')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('keeps email reset unavailable when the instance has no mail transport', async () => {
        const { auth, database } = await createFixture()
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const signup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'offline-reset-owner@postdot.local',
                        name: 'Offline Reset Owner',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(signup.status).toBe(200)

            const response = await auth.handler(
                new Request(`${baseURL}/api/auth/request-password-reset`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'offline-reset-owner@postdot.local',
                        redirectTo: `${baseURL}/reset-password`,
                    }),
                })
            )

            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ code: 'RESET_PASSWORD_DISABLED' })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('turns a workspace project invitation into a Postdot project grant', async () => {
        const { access, auth, database, manualStore } = await createFixture({
            allowAdditionalSignups: true,
        })
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const ownerSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'workspace-invitation-owner@postdot.local',
                        name: 'Workspace Invitation Owner',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            const memberSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'workspace-invitation-member@postdot.local',
                        name: 'Workspace Invitation Member',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(ownerSignup.status).toBe(200)
            expect(memberSignup.status).toBe(200)

            const owner = (await ownerSignup.json()) as { user: { id: string } }
            const member = (await memberSignup.json()) as { user: { id: string } }
            const ownerCookie = ownerSignup.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
            const memberCookie = memberSignup.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
            const workspace = await access.getDefaultWorkspace()
            expect(workspace).not.toBeNull()
            if (workspace === null) throw new Error('The default workspace was not created')
            const project = await manualStore.createProject({
                name: 'Workspace invitation project',
                subjectId: owner.user.id,
                displayName: 'Workspace Invitation Owner',
                workspaceId: workspace.id,
            })
            expect(
                await access.ensureProjectOwnerMembership({
                    projectId: project.project.id,
                    userId: owner.user.id,
                })
            ).not.toBeNull()

            // The additional-signup fixture gives the second account a
            // default workspace membership. Remove it so this test exercises
            // the real invitation acceptance path.
            await database.sql
                .statement('delete from member where organization_id = ?1 and user_id = ?2')
                .run(workspace.organizationId, member.user.id)

            const invitation = await auth.api.createInvitation({
                body: {
                    email: 'workspace-invitation-member@postdot.local',
                    role: 'member',
                    organizationId: workspace.organizationId,
                    projectId: project.project.id,
                    projectRole: 'editor',
                },
                headers: new Headers({ cookie: ownerCookie }),
            })
            const accepted = await auth.api.acceptInvitation({
                body: { invitationId: invitation.id },
                headers: new Headers({ cookie: memberCookie }),
            })
            expect(accepted.member).toMatchObject({
                organizationId: workspace.organizationId,
                userId: member.user.id,
                role: 'member',
            })
            expect(
                await access.canAccessProject(project.project.id, member.user.id, 'editor')
            ).toBe(true)
            expect(await manualStore.listProjects(member.user.id)).toEqual([
                expect.objectContaining({ id: project.project.id }),
            ])

            await auth.api.leaveOrganization({
                body: { organizationId: workspace.organizationId },
                headers: new Headers({ cookie: memberCookie }),
            })
            // The Postdot grant remains stored, but project access is scoped to
            // current workspace membership and therefore becomes unavailable.
            expect(await access.canAccessProject(project.project.id, member.user.id)).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('closes public signup after bootstrap while keeping the first account usable', async () => {
        const { auth, database } = await createFixture()
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }
        const password = 'correct-horse-battery-staple'

        try {
            const firstSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'first@postdot.local',
                        name: 'First Postdot Operator',
                        password,
                    }),
                })
            )
            expect(firstSignup.status).toBe(200)

            const secondSignup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'second@postdot.local',
                        name: 'Second Postdot Operator',
                        password,
                    }),
                })
            )
            expect(secondSignup.status).toBe(400)
            expect(await secondSignup.json()).toMatchObject({
                code: 'FAILED_TO_CREATE_USER',
            })

            const signIn = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'first@postdot.local',
                        password,
                    }),
                })
            )
            expect(signIn.status).toBe(200)
            expect(await signIn.json()).toMatchObject({
                user: { email: 'first@postdot.local' },
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('exposes only the email and password strategy', async () => {
        const { database } = await createFixture()
        const configured = createAuth(database, { baseURL, secret })

        try {
            expect(configured.options.emailAndPassword?.enabled).toBe(true)
            expect(configured.options.emailAndPassword?.minPasswordLength).toBe(
                postdotPasswordPolicy.minimumLength
            )
            expect(configured.options.emailAndPassword?.maxPasswordLength).toBe(
                postdotPasswordPolicy.maximumLength
            )
            expect(Object.hasOwn(configured.options, 'socialProviders')).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('revokes existing sessions on password reset and rejects reused reset tokens', async () => {
        let capturedToken: string | null = null
        const opened = await openTestDatabase()
        const database = opened.database
        const access = createAccessStore(database)
        const auth = createAuth(database, {
            baseURL,
            secret,
            access,
            sendPasswordResetEmail: async ({ token }) => {
                capturedToken = token
            },
        })
        const headers = {
            'content-type': 'application/json',
            origin: baseURL,
        }

        try {
            const signUp = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'reset-victim@postdot.local',
                        name: 'Reset Victim',
                        password: 'correct-horse-battery-staple',
                    }),
                })
            )
            expect(signUp.status).toBe(200)
            const oldCookie = signUp.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
            expect(
                await auth.api.getSession({ headers: new Headers({ cookie: oldCookie }) })
            ).not.toBeNull()

            const requestReset = await auth.handler(
                new Request(`${baseURL}/api/auth/request-password-reset`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'reset-victim@postdot.local',
                        redirectTo: `${baseURL}/reset-password`,
                    }),
                })
            )
            expect(requestReset.status).toBe(200)
            expect(capturedToken).not.toBeNull()

            const reset = await auth.handler(
                new Request(`${baseURL}/api/auth/reset-password`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        token: capturedToken,
                        newPassword: 'brand-new-secure-passphrase',
                    }),
                })
            )
            expect(reset.status).toBe(200)

            // Existing session from before password reset must be revoked.
            const sessionAfterReset = await auth.api.getSession({
                headers: new Headers({ cookie: oldCookie }),
            })
            expect(sessionAfterReset).toBeNull()

            // Reusing the same reset token must fail.
            const replay = await auth.handler(
                new Request(`${baseURL}/api/auth/reset-password`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        token: capturedToken,
                        newPassword: 'another-new-secure-passphrase',
                    }),
                })
            )
            expect(replay.ok).toBe(false)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
