import { describe, expect, test } from 'bun:test'

import type { LabsFeatureDefinition } from '@postdot/core'

import {
    createInstallationLabsSettingsStore,
    UnknownLabsFeatureError,
} from './installation-labs-settings-store'
import { runMigrations } from './migrations'
import { testEngines } from './sql/test-engines'

const fixtureFeatures: readonly LabsFeatureDefinition[] = [
    {
        id: 'assistant-web-search',
        name: 'Assistant web search',
        description: 'Let the Studio assistant search the public web for current facts.',
        status: 'experimental',
    },
    {
        id: 'composer-ai-outline',
        name: 'Composer outline',
        description: 'Draft a post outline before writing channel versions.',
        status: 'experimental',
    },
]

describe('installation labs settings store', () => {
    for (const engine of testEngines) {
        test(`ships disabled by default, persists runtime toggles, and rejects unknown features on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                let tick = 1_700_000_000_000
                const store = createInstallationLabsSettingsStore(opened.database, {
                    features: fixtureFeatures,
                    now: () => ++tick,
                })

                expect(await store.list()).toEqual([
                    {
                        ...fixtureFeatures[0]!,
                        enabled: false,
                        scope: 'installation',
                        updatedAt: null,
                    },
                    {
                        ...fixtureFeatures[1]!,
                        enabled: false,
                        scope: 'installation',
                        updatedAt: null,
                    },
                ])
                expect(await store.isEnabled('assistant-web-search')).toBe(false)
                expect(await store.isEnabled('unknown-feature')).toBe(false)
                expect(await store.enabledFeatureIds()).toEqual([])

                const enabled = await store.write([{ id: 'assistant-web-search', enabled: true }])
                expect(enabled[0]).toMatchObject({
                    id: 'assistant-web-search',
                    enabled: true,
                    scope: 'installation',
                    updatedAt: 1_700_000_000_001,
                })
                expect(enabled[1]).toMatchObject({
                    id: 'composer-ai-outline',
                    enabled: false,
                    updatedAt: null,
                })
                expect(await store.isEnabled('assistant-web-search', { projectId: 'proj-1' })).toBe(
                    true
                )
                expect(await store.enabledFeatureIds()).toEqual(['assistant-web-search'])

                const disabled = await store.write([{ id: 'assistant-web-search', enabled: false }])
                expect(disabled[0]).toMatchObject({
                    id: 'assistant-web-search',
                    enabled: false,
                    updatedAt: 1_700_000_000_002,
                })
                expect(await store.isEnabled('assistant-web-search')).toBe(false)
                expect(await store.enabledFeatureIds()).toEqual([])

                await expect(
                    store.write([{ id: 'not-a-registered-feature', enabled: true }])
                ).rejects.toBeInstanceOf(UnknownLabsFeatureError)
            } finally {
                await opened.close()
            }
        })

        test(`environment seeds initial values only until a runtime switch is saved on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                const seeded = createInstallationLabsSettingsStore(opened.database, {
                    features: fixtureFeatures,
                    initialEnabledFeatures: ['assistant-web-search', 'removed-feature'],
                    now: () => 1_700_000_000_500,
                })

                expect(await seeded.isEnabled('assistant-web-search')).toBe(true)
                expect(await seeded.isEnabled('composer-ai-outline')).toBe(false)
                expect(await seeded.enabledFeatureIds()).toEqual(['assistant-web-search'])
                expect((await seeded.list())[0]?.updatedAt).toBeNull()

                await seeded.write([{ id: 'assistant-web-search', enabled: false }])

                // Reopening with the same environment seed keeps the saved runtime value.
                const reopened = createInstallationLabsSettingsStore(opened.database, {
                    features: fixtureFeatures,
                    initialEnabledFeatures: ['assistant-web-search'],
                })
                expect(await reopened.isEnabled('assistant-web-search')).toBe(false)
                expect((await reopened.list())[0]?.updatedAt).toBe(1_700_000_000_500)
            } finally {
                await opened.close()
            }
        })
    }
})
