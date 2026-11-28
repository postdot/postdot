import { afterAll, beforeAll, describe, expect, it } from 'bun:test'

import { startFakeOidcProvider, type FakeOidcProvider } from '@postdot/auth/testing'
import { createInstallationOidcSettingsStore, createSecretCipher } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createOidcSettingsService, OidcSettingsError } from './oidc-settings'

let provider: FakeOidcProvider
beforeAll(async () => {
    provider = await startFakeOidcProvider()
})
afterAll(async () => {
    await provider.close()
})

async function withService<T>(
    run: (service: Awaited<ReturnType<typeof createOidcSettingsService>>) => Promise<T>,
    initial?: Parameters<typeof createOidcSettingsService>[0]['initial']
) {
    const database = (await openTestDatabase()).database
    try {
        const store = createInstallationOidcSettingsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-oidc',
                keyId: 'test',
                key: new Uint8Array(32).fill(7),
            })
        )
        const service = await createOidcSettingsService({
            store,
            authBaseURL: 'https://postdot.example.com',
            ...(initial === undefined ? {} : { initial }),
        })
        return await run(service)
    } finally {
        await closeTestDatabase(database)
    }
}

const valid = () => ({
    enabled: true,
    issuerUrl: provider.issuer,
    clientId: provider.clientId,
    buttonLabel: 'Authentik',
    allowAutoCreate: false,
    clientSecret: provider.clientSecret,
})

describe('single sign-on settings', () => {
    it('starts empty and gives the redirect address to register', async () => {
        await withService(async service => {
            expect(service.view()).toMatchObject({
                enabled: false,
                source: 'none',
                hasClientSecret: false,
                callbackUrl: 'https://postdot.example.com/api/auth/callback/postdot-oidc',
            })
            expect(service.current()).toBeUndefined()
        })
    })

    it('saves after checking the provider, never returns the secret and keeps it', async () => {
        await withService(async service => {
            const saved = await service.save(valid())
            expect(saved).toMatchObject({
                enabled: true,
                source: 'database',
                hasClientSecret: true,
            })
            expect(JSON.stringify(saved)).not.toContain(provider.clientSecret)
            const { clientSecret: _omitted, ...withoutSecret } = valid()
            await service.save({ ...withoutSecret, buttonLabel: 'Company login' })
            expect(service.current()).toMatchObject({
                clientSecret: provider.clientSecret,
                buttonLabel: 'Company login',
            })
            await service.save({ ...withoutSecret, clientSecret: null })
            expect(service.view().hasClientSecret).toBe(false)
        })
    })

    it('refuses an address that does not serve an OpenID configuration', async () => {
        await withService(async service => {
            const error = await service
                .save({ ...valid(), issuerUrl: `${provider.issuer}/nothing-here` })
                .catch((caught: unknown) => caught)
            expect(error).toBeInstanceOf(OidcSettingsError)
            expect((error as OidcSettingsError).reason).toBe('discovery_failed')
            expect(service.view().enabled).toBe(false)
        })
    })

    it('requires the fields when enabled, not when turned off', async () => {
        await withService(async service => {
            const error = await service
                .save({ ...valid(), clientId: ' ' })
                .catch((caught: unknown) => caught)
            expect((error as OidcSettingsError).reason).toBe('missing_fields')
            const off = await service.save({
                enabled: false,
                issuerUrl: '',
                clientId: '',
                buttonLabel: '',
                allowAutoCreate: false,
            })
            expect(off.enabled).toBe(false)
            expect(service.current()).toBeUndefined()
        })
    })

    it('uses deployment settings until Studio saves its own', async () => {
        await withService(
            async service => {
                expect(service.view()).toMatchObject({ source: 'deployment', enabled: true })
                expect(service.current()?.buttonLabel).toBe('From env')
                await service.save({ ...valid(), enabled: false })
                expect(service.view().source).toBe('database')
                expect(service.current()).toBeUndefined()
            },
            {
                issuerUrl: provider.issuer,
                clientId: provider.clientId,
                clientSecret: provider.clientSecret,
                buttonLabel: 'From env',
                allowAutoCreate: false,
            }
        )
    })
})
