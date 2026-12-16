import { describe, expect, it } from 'bun:test'
import { createRequire } from 'node:module'

const requireCjs = createRequire(import.meta.url)
const withPostdotPush = requireCjs('../../plugins/withPostdotPush.js') as (
    config: Record<string, unknown>,
    props?: Record<string, unknown>
) => Record<string, unknown>

interface ModConfig {
    modResults: Record<string, unknown>
    modRequest: Record<string, unknown>
}

function entitlementsMod(config: Record<string, unknown>): (value: ModConfig) => ModConfig {
    const mods = config.mods as Record<string, Record<string, unknown>>
    return mods.ios.entitlements as (value: ModConfig) => ModConfig
}

function androidManifestMod(config: Record<string, unknown>): (value: ModConfig) => ModConfig {
    const mods = config.mods as Record<string, Record<string, unknown>>
    return mods.android.manifest as (value: ModConfig) => ModConfig
}

describe('withPostdotPush config plugin', () => {
    it('adds the shared keychain access group and APS environment', async () => {
        const config = withPostdotPush({ name: 'Postdot', slug: 'postdot' }, {})
        const result = (await entitlementsMod(config)({
            modResults: {},
            modRequest: {},
        })) as ModConfig
        // Plural entitlement key with the AppIdentifierPrefix placeholder.
        expect(result.modResults['keychain-access-groups']).toEqual([
            '$(AppIdentifierPrefix)app.postdot.mobile.shared',
        ])
        // No build profile in this environment: development by default.
        expect(result.modResults['aps-environment']).toBe(
            process.env.EAS_BUILD_PROFILE === 'production' ? 'production' : 'development'
        )
    })

    it('declares the FCM service and disables Auto Backup on Android', async () => {
        const config = withPostdotPush({ name: 'Postdot', slug: 'postdot' }, {})
        const manifest = {
            manifest: {
                application: [
                    {
                        $: {},
                        service: [] as Record<string, unknown>[],
                    },
                ],
            },
        }
        const result = (await androidManifestMod(config)({
            modResults: manifest,
            modRequest: {},
        })) as ModConfig
        const application = (
            result.modResults.manifest as {
                application: { $: Record<string, string>; service: Record<string, unknown>[] }[]
            }
        ).application[0]!
        expect(application.$['android:allowBackup']).toBe('false')
        expect(application.service).toHaveLength(1)
        const service = application.service[0] as {
            $: Record<string, string>
            'intent-filter': { action: { $: Record<string, string> }[] }[]
        }
        expect(service.$['android:name']).toBe(
            'app.postdot.mobile.push.PostdotFirebaseMessagingService'
        )
        expect(service['intent-filter'][0]!.action[0]!.$['android:name']).toBe(
            'com.google.firebase.MESSAGING_EVENT'
        )
    })

    it('follows the build type for aps-environment', async () => {
        const previous = process.env.EAS_BUILD_PROFILE
        try {
            delete process.env.EAS_BUILD_PROFILE
            const devConfig = withPostdotPush({ name: 'Postdot', slug: 'postdot' }, {})
            const dev = (await entitlementsMod(devConfig)({
                modResults: {},
                modRequest: {},
            })) as ModConfig
            expect(dev.modResults['aps-environment']).toBe('development')

            process.env.EAS_BUILD_PROFILE = 'production'
            const prodConfig = withPostdotPush({ name: 'Postdot', slug: 'postdot' }, {})
            const prod = (await entitlementsMod(prodConfig)({
                modResults: {},
                modRequest: {},
            })) as ModConfig
            expect(prod.modResults['aps-environment']).toBe('production')

            // An explicit prop still wins over the profile.
            const explicit = withPostdotPush(
                { name: 'Postdot', slug: 'postdot' },
                { apsEnvironment: 'development' }
            )
            const overridden = (await entitlementsMod(explicit)({
                modResults: {},
                modRequest: {},
            })) as ModConfig
            expect(overridden.modResults['aps-environment']).toBe('development')
        } finally {
            if (previous === undefined) delete process.env.EAS_BUILD_PROFILE
            else process.env.EAS_BUILD_PROFILE = previous
        }
    })

    it('registers all three mods without duplicating the service', async () => {
        const config = withPostdotPush({ name: 'Postdot', slug: 'postdot' }, {})
        const mods = config.mods as Record<string, Record<string, unknown>>
        expect(Object.keys(mods.ios)).toContain('xcodeproj')
        const manifest = {
            manifest: {
                application: [
                    {
                        $: {},
                        service: [
                            {
                                $: {
                                    'android:name':
                                        'app.postdot.mobile.push.PostdotFirebaseMessagingService',
                                },
                            },
                        ],
                    },
                ],
            },
        }
        const result = (await androidManifestMod(config)({
            modResults: manifest,
            modRequest: {},
        })) as ModConfig
        const application = (
            result.modResults.manifest as { application: { service: unknown[] }[] }
        ).application[0]!
        expect(application.service).toHaveLength(1)
    })
})
