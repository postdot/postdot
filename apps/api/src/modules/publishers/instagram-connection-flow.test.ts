import { expect, test } from 'bun:test'

import {
    createManualStore,
    createAuthorizationAttemptStore,
    createProviderApplicationStore,
    createPublisherCredentialCipher,
    createPublisherCredentialStore,
    createPublisherStore,
    createSecretCipher,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'
import {
    INSTAGRAM_PUBLISH_PERMISSIONS,
    instagramChannelProfile,
    type createInstagramOAuth,
} from '@postdot/instagram'

import { createInstagramConnectionFlow } from '../../providers/instagram/connection-flow'
import { instagramPublisherConnectionPolicy } from '../../providers/instagram/connection-policy'
import { providerApplicationPolicies } from '../../providers/registry'

const callbackUri = 'https://postdot.example/api/oauth/instagram/callback'
const professionalAccountId = '987654321'
const appScopedAccountId = '111222333'
const accessToken = 'synthetic-instagram-token'
const issuedAt = 1_800_000_000_000

async function fixture(
    options: {
        readonly expiresInSeconds?: number | null
        readonly nonExpiring?: boolean
        readonly scopes?: readonly string[]
    } = {}
) {
    const database = (await openTestDatabase()).database
    let timestamp = issuedAt
    let editor = true
    let manager = true
    let exchanges = 0
    let duringExchange: (() => void | Promise<void>) | null = null
    let duringApplicationCheck: (() => void) | undefined
    const now = () => timestamp
    await database.sql
        .statement(
            'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)'
        )
        .run('owner', 'Owner', 'owner@example.test', timestamp)
    const key = new Uint8Array(32).fill(5)
    const applications = createProviderApplicationStore(database, {
        policies: providerApplicationPolicies,
        cipher: createSecretCipher({
            domain: 'postdot.provider-application',
            keyId: 'test',
            key,
        }),
        now,
    })
    const channels = createManualStore(database, { now })
    const project = await channels.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Test',
        subjectId: 'owner',
        displayName: 'Owner',
    })
    const channel = (await channels.createChannel({
        projectId: project.project.id,
        subjectId: 'owner',
        name: 'Instagram',
        profile: instagramChannelProfile,
    }))!
    const cipher = createPublisherCredentialCipher({ keyId: 'test', key })
    const attempts = createAuthorizationAttemptStore(database, {
        cipher,
        now,
        ttlMs: 60_000,
        validateReturnPath: path => {
            if (!path.startsWith('/dashboard/')) throw new Error('Invalid return path')
            return path
        },
    })
    const credentials = createPublisherCredentialStore(database, { cipher, now })
    const publishers = createPublisherStore(database, {
        credentialRevoker: credentials,
        now,
        connectionPolicies: { instagram: instagramPublisherConnectionPolicy },
    })
    const application = await (async () => {
        const saved = await applications.createProviderApplication({
            providerId: 'instagram',
            name: 'Instagram',
            clientId: '123456789',
            clientSecret: 'synthetic-instagram-secret',
            createdByUserId: 'owner',
        })
        if (saved.kind !== 'created') throw new Error('application was not created')
        return saved.configuration
    })()
    // The provider protocol is owned by the Instagram package. The connection
    // flow is exercised against a prepared provider result.
    const oauth = {
        clientId: '123456789',
        callbackUri,
        async createAuthorizationRequest() {
            const state = crypto.randomUUID() + crypto.randomUUID()
            return {
                url: new URL(
                    `https://www.instagram.com/oauth/authorize?client_id=123456789&state=${state}`
                ),
                state,
                codeVerifier: null,
                callbackUri,
                scopes: INSTAGRAM_PUBLISH_PERMISSIONS,
            }
        },
        async complete() {
            exchanges++
            if (duringExchange) await duringExchange()
            return {
                ...(options.nonExpiring
                    ? { graphOrigin: 'https://graph.facebook.com', tokenLifetime: 'non_expiring' }
                    : {}),
                tokens: {
                    accessToken,
                    refreshToken: null,
                    expiresInSeconds:
                        options.expiresInSeconds === undefined ? 3600 : options.expiresInSeconds,
                    scopes: options.scopes ?? INSTAGRAM_PUBLISH_PERMISSIONS,
                    tokenType: 'bearer',
                },
                account: {
                    id: professionalAccountId,
                    appScopedId: appScopedAccountId,
                    username: 'postdot.studio',
                    accountType: 'BUSINESS',
                },
            }
        },
    } as unknown as ReturnType<typeof createInstagramOAuth>
    const flowFor = (issuingApplicationId: string) =>
        createInstagramConnectionFlow({
            attempts,
            credentials,
            publishers,
            channels,
            access: { canAccessProject: async () => editor },
            canManageChannel: async () => manager,
            oauth,
            applicationId: issuingApplicationId,
            applicationAvailable: async () => {
                const available = await applications.resolveProviderApplication(
                    'instagram',
                    issuingApplicationId
                )
                duringApplicationCheck?.()
                return available !== null
            },
            now,
        })
    const binding = {
        projectId: project.project.id,
        channelId: channel.id,
        subjectId: 'owner',
        authMethod: 'session' as const,
    }
    const callback = (url: string) => {
        const parameters = new URL(callbackUri)
        parameters.searchParams.set('state', new URL(url).searchParams.get('state')!)
        parameters.searchParams.set('code', 'synthetic-code')
        return parameters
    }
    return {
        database,
        channels,
        credentials,
        publishers,
        applications,
        application,
        flow: flowFor(application.id),
        flowFor,
        binding,
        callback,
        get exchanges() {
            return exchanges
        },
        connection() {
            return publishers.getPublisherConnection(
                binding.projectId,
                binding.channelId,
                binding.subjectId
            )
        },
        storedCredentials() {
            return credentials.listPublisherCredentials(binding.projectId)
        },
        advance(milliseconds = 60_001) {
            timestamp += milliseconds
        },
        duringApplicationCheck(callback: () => void) {
            duringApplicationCheck = callback
        },
        loseManagement() {
            manager = false
        },
        setViewer() {
            editor = false
        },
        duringExchange(action: () => void | Promise<void>) {
            duringExchange = action
        },
    }
}

/** Connects another account to the same channel while a provider exchange runs. */
async function connectAnotherAccount(
    f: Awaited<ReturnType<typeof fixture>>,
    input: { readonly accountId: string; readonly reconnectable?: boolean }
) {
    const actorId = await f.publishers.getProjectActorId(f.binding.projectId, f.binding.subjectId)
    if (!actorId) throw new Error('no actor')
    const saved = await f.credentials.createPublisherCredential({
        projectId: f.binding.projectId,
        connectedByActorId: actorId,
        providerId: 'instagram',
        providerApplicationId: f.application.id,
        externalAccountId: input.accountId,
        externalAccountName: 'other.account',
        scopes: INSTAGRAM_PUBLISH_PERMISSIONS,
        accessToken: 'other-token',
        refreshToken: null,
        expiresAt: null,
    })
    if (saved.kind !== 'created') throw new Error('credential was not created')
    const connected = await f.publishers.createPublisherConnection({
        projectId: f.binding.projectId,
        channelId: f.binding.channelId,
        subjectId: f.binding.subjectId,
        kind: 'instagram',
        credentialId: saved.credential.id,
        destination: { type: 'account', id: input.accountId, name: 'other.account' },
    })
    if (connected.kind !== 'created') throw new Error('connection was not created')
    if (input.reconnectable === true) {
        await f.credentials.markPublisherCredentialReconnectRequired(
            f.binding.projectId,
            saved.credential.id
        )
    }
}

test('the callback connects the professional account under its issuing application', async () => {
    const f = await fixture()
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        const result = await f.flow.complete(f.binding, f.callback(url))
        expect(result.returnPath).toBe('/dashboard/channels')
        expect(result.connection.destination).toEqual({
            type: 'account',
            id: professionalAccountId,
            name: 'postdot.studio',
        })
        expect(result.connection.externalAccountId).toBe(professionalAccountId)
        expect(JSON.stringify(result)).not.toContain(accessToken)
        const stored = await f.storedCredentials()
        expect(stored).toHaveLength(1)
        expect(stored[0]!.externalAccountId).toBe(professionalAccountId)
        expect(stored[0]!.providerApplicationId).toBe(f.application.id)
        expect(stored[0]!.scopes).toEqual([...INSTAGRAM_PUBLISH_PERMISSIONS].sort())
        expect(stored[0]!.expiresAt).toBe(issuedAt + 3600 * 1000)
        const secrets = await f.credentials.resolvePublisherCredentialSecrets(
            f.binding.projectId,
            stored[0]!.id
        )
        expect(secrets!.accessToken).toBe(accessToken)
        expect(secrets!.refreshToken).toBeNull()
        expect(JSON.parse(secrets!.providerSession!)).toEqual({
            version: 1,
            issuedAt,
            appScopedId: appScopedAccountId,
            accountType: 'BUSINESS',
        })
        const sealed = await f.database.sql
            .statement<{ ciphertext: Uint8Array | null }, []>(
                'select provider_session_ciphertext as ciphertext from publisher_credentials'
            )
            .all()
        expect(sealed).toHaveLength(1)
        expect(new TextDecoder().decode(sealed[0]!.ciphertext!)).not.toContain(appScopedAccountId)
        expect(
            JSON.stringify(
                await f.database.sql.statement('select * from publisher_credentials').all()
            )
        ).not.toContain(accessToken)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a replayed callback state is refused before the provider code is exchanged again', async () => {
    const f = await fixture()
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        const parameters = f.callback(url)
        await f.flow.complete(f.binding, parameters)
        const before = f.exchanges
        await expect(f.flow.complete(f.binding, parameters)).rejects.toMatchObject({
            code: 'invalid_attempt',
        })
        expect(f.exchanges).toBe(before)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('an expired attempt is refused before the provider code is exchanged', async () => {
    const f = await fixture()
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        f.advance()
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'invalid_attempt',
        })
        expect(f.exchanges).toBe(0)
        expect(await f.storedCredentials()).toHaveLength(0)
        expect(await f.connection()).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a callback bound to another channel, project, actor or application is refused', async () => {
    const f = await fixture()
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        const parameters = f.callback(url)
        const other = (await f.channels.createChannel({
            projectId: f.binding.projectId,
            subjectId: 'owner',
            name: 'Other',
            profile: instagramChannelProfile,
        }))!
        await expect(
            f.flow.complete({ ...f.binding, channelId: other.id }, parameters)
        ).rejects.toMatchObject({ code: 'invalid_attempt' })
        const project = await f.channels.createProject({
            workspaceId: await seedTestWorkspace(f.database),
            name: 'Other project',
            subjectId: 'owner',
            displayName: 'Owner',
        })
        const channel = (await f.channels.createChannel({
            projectId: project.project.id,
            subjectId: 'owner',
            name: 'Instagram',
            profile: instagramChannelProfile,
        }))!
        await expect(
            f.flow.complete(
                { ...f.binding, projectId: project.project.id, channelId: channel.id },
                parameters
            )
        ).rejects.toMatchObject({ code: 'invalid_attempt' })
        await expect(
            f.flow.complete({ ...f.binding, subjectId: 'stranger' }, parameters)
        ).rejects.toMatchObject({ code: 'not_found' })
        const otherApplication = await f.applications.createProviderApplication({
            providerId: 'instagram',
            name: 'Other Instagram',
            clientId: '987654321',
            clientSecret: 'other-instagram-secret',
            createdByUserId: 'owner',
        })
        if (otherApplication.kind !== 'created') throw new Error('application was not created')
        await expect(
            f.flowFor(otherApplication.configuration.id).complete(f.binding, parameters)
        ).rejects.toMatchObject({ code: 'invalid_attempt' })
        expect(f.exchanges).toBe(0)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('losing editor access while the provider exchange runs stores no connection', async () => {
    const f = await fixture()
    try {
        f.duringExchange(() => f.setViewer())
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'forbidden',
        })
        expect(await f.storedCredentials()).toHaveLength(0)
        expect(await f.connection()).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a disabled issuing application stops the connection after the provider exchange', async () => {
    const f = await fixture()
    try {
        f.duringExchange(async () => {
            const disabled = await f.applications.updateProviderApplication({
                id: f.application.id,
                state: 'disabled',
            })
            expect(disabled.kind).toBe('updated')
        })
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'provider_unavailable',
        })
        expect(await f.storedCredentials()).toHaveLength(0)
        expect(await f.connection()).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a connection made while the provider exchange runs is not overwritten', async () => {
    const f = await fixture()
    try {
        f.duringExchange(() => connectAnotherAccount(f, { accountId: '555000111' }))
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'conflict',
        })
        expect((await f.connection())?.destination?.id).toBe('555000111')
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a connection made after the authorization started is reported instead of replaced', async () => {
    const f = await fixture()
    try {
        f.duringExchange(() =>
            connectAnotherAccount(f, { accountId: '555000111', reconnectable: true })
        )
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'conflict',
        })
        expect((await f.connection())?.destination?.id).toBe('555000111')
        const stored = await f.storedCredentials()
        expect(stored).toHaveLength(2)
        expect(
            stored.find(credential => credential.externalAccountId === professionalAccountId)!.state
        ).toBe('revoked')
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a reconnectable connection is replaced by the identity pinned at the start', async () => {
    const f = await fixture()
    try {
        const first = await f.flow.start(f.binding, '/dashboard/channels')
        await f.flow.complete(f.binding, f.callback(first.url))
        const credential = (await f.storedCredentials())[0]!
        await f.credentials.markPublisherCredentialReconnectRequired(
            f.binding.projectId,
            credential.id
        )
        expect((await f.connection())?.state).toBe('reconnect_required')
        const second = await f.flow.start(f.binding, '/dashboard/channels')
        const result = await f.flow.complete(f.binding, f.callback(second.url))
        expect(result.connection.state).toBe('active')
        expect(await f.storedCredentials()).toHaveLength(1)
        expect((await f.storedCredentials())[0]!.state).toBe('active')
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('two concurrent authorizations keep a single connection', async () => {
    const f = await fixture()
    try {
        const first = await f.flow.start(f.binding, '/dashboard/channels')
        const second = await f.flow.start(f.binding, '/dashboard/channels')
        const results = await Promise.allSettled([
            f.flow.complete(f.binding, f.callback(first.url)),
            f.flow.complete(f.binding, f.callback(second.url)),
        ])
        expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1)
        expect(results.filter(result => result.status === 'rejected')).toHaveLength(1)
        expect(
            await f.database.sql.statement('select * from publisher_connections').all()
        ).toHaveLength(1)
        expect(await f.storedCredentials()).toHaveLength(1)
    } finally {
        await closeTestDatabase(f.database)
    }
})

// One test per value: each opens its own database, which is slow on PostgreSQL, so a single
// loop over all of them outgrew the per-test budget on a busy runner.
test.each([null, 0, -1, 1.5, Number.POSITIVE_INFINITY])(
    'an unknown provider lifetime (%p) is refused instead of being replaced by a default',
    async expiresInSeconds => {
        const f = await fixture({ expiresInSeconds })
        try {
            const { url } = await f.flow.start(f.binding, '/dashboard/channels')
            await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
                code: 'provider_unavailable',
            })
            expect(await f.storedCredentials()).toHaveLength(0)
            expect(await f.connection()).toBeNull()
        } finally {
            await closeTestDatabase(f.database)
        }
    }
)

test('a missing publishing scope is refused', async () => {
    const f = await fixture({ scopes: [INSTAGRAM_PUBLISH_PERMISSIONS[0]] })
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'provider_unavailable',
        })
        expect(await f.storedCredentials()).toHaveLength(0)
        expect(await f.connection()).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('a manual channel cannot be connected through the Instagram flow', async () => {
    const f = await fixture()
    try {
        const manual = (await f.channels.createChannel({
            projectId: f.binding.projectId,
            subjectId: 'owner',
            name: 'Manual',
        }))!
        await expect(
            f.flow.start({ ...f.binding, channelId: manual.id }, '/dashboard/channels')
        ).rejects.toMatchObject({ code: 'conflict' })
        expect(f.exchanges).toBe(0)
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('editor access is rechecked after the asynchronous application lookup before saving a credential', async () => {
    const f = await fixture()
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        f.duringApplicationCheck(() => f.setViewer())
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'forbidden',
        })
        expect(await f.storedCredentials()).toHaveLength(0)
        expect(await f.connection()).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('losing channel management during application lookup blocks credential persistence while editor access remains', async () => {
    const f = await fixture()
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        f.duringApplicationCheck(() => f.loseManagement())
        await expect(f.flow.complete(f.binding, f.callback(url))).rejects.toMatchObject({
            code: 'forbidden',
        })
        expect(await f.storedCredentials()).toHaveLength(0)
        expect(await f.connection()).toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})

test('stores a verified non-expiring Unified credential without inventing a deadline', async () => {
    const f = await fixture({ expiresInSeconds: null, nonExpiring: true })
    try {
        const { url } = await f.flow.start(f.binding, '/dashboard/channels')
        await f.flow.complete(f.binding, f.callback(url))
        expect((await f.storedCredentials())[0]!.expiresAt).toBeNull()
        expect(await f.connection()).not.toBeNull()
    } finally {
        await closeTestDatabase(f.database)
    }
})
