import { describe, expect, test } from 'bun:test'

import { createInstallationUsageTelemetryStore } from './installation-usage-telemetry-store'
import { runMigrations } from './migrations'
import { testEngines } from './sql/test-engines'

describe('installation usage telemetry store', () => {
    for (const engine of testEngines) {
        test(`is on by default, saves the switch, and dismisses the notice once on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                let tick = 1_700_000_000_000
                const store = createInstallationUsageTelemetryStore(opened.database, {
                    now: () => ++tick,
                })

                expect(await store.read()).toEqual({
                    enabled: true,
                    noticeDismissedAt: null,
                    lastSentAt: null,
                    updatedAt: null,
                })

                const off = await store.write({ enabled: false })
                expect(off.enabled).toBe(false)
                expect(await store.read()).toMatchObject({ enabled: false })

                // A saved choice wins over the initial value on a later store.
                const reopened = createInstallationUsageTelemetryStore(opened.database, {
                    initialEnabled: true,
                })
                expect((await reopened.read()).enabled).toBe(false)

                expect(await store.dismissNotice()).toBe(true)
                expect(await store.dismissNotice()).toBe(false)
                expect((await store.read()).noticeDismissedAt).not.toBeNull()

                await store.recordSent(1_700_000_100_000)
                expect(await store.read()).toMatchObject({
                    enabled: false,
                    lastSentAt: 1_700_000_100_000,
                })
            } finally {
                await opened.close()
            }
        })

        test(`seeds off when POSTDOT_TELEMETRY=false, until an administrator saves on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                const seeded = createInstallationUsageTelemetryStore(opened.database, {
                    initialEnabled: false,
                })
                expect((await seeded.read()).enabled).toBe(false)
                await seeded.write({ enabled: true })
                const reopened = createInstallationUsageTelemetryStore(opened.database, {
                    initialEnabled: false,
                })
                expect((await reopened.read()).enabled).toBe(true)
            } finally {
                await opened.close()
            }
        })
    }
})
