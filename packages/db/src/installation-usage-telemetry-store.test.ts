import { describe, expect, test } from 'bun:test'

import { createInstallationUsageTelemetryStore } from './installation-usage-telemetry-store'
import { runMigrations } from './migrations'
import { testEngines } from './sql/test-engines'

describe('installation usage telemetry store', () => {
    for (const engine of testEngines) {
        test(`is on by default and saves the switch on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                let tick = 1_700_000_000_000
                const store = createInstallationUsageTelemetryStore(opened.database, {
                    now: () => ++tick,
                })

                expect(await store.read()).toEqual({
                    enabled: true,
                    lastSentAt: null,
                    pendingNonce: null,
                    pendingWeek: null,
                    failureCount: 0,
                    nextAttemptAt: null,
                    lastAttemptAt: null,
                    lastAttemptStatus: null,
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

        test(`tracks pending pulses and failures on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                let tick = 1_700_000_000_000
                const store = createInstallationUsageTelemetryStore(opened.database, {
                    now: () => ++tick,
                })

                await store.recordPending('nonce-1', '2026-W50')
                expect(await store.read()).toMatchObject({
                    pendingNonce: 'nonce-1',
                    pendingWeek: '2026-W50',
                })

                await store.recordFailure(1_700_000_100_000, 'failed', 1_700_000_200_000)
                expect(await store.read()).toMatchObject({
                    failureCount: 1,
                    nextAttemptAt: 1_700_000_200_000,
                    lastAttemptAt: 1_700_000_100_000,
                    lastAttemptStatus: 'failed',
                    pendingNonce: 'nonce-1',
                })

                await store.recordFailure(1_700_000_300_000, 'invalid_pulse', 1_700_000_400_000)
                expect((await store.read()).failureCount).toBe(2)

                await store.recordSent(1_700_000_500_000)
                expect(await store.read()).toMatchObject({
                    lastSentAt: 1_700_000_500_000,
                    pendingNonce: null,
                    pendingWeek: null,
                    failureCount: 0,
                    nextAttemptAt: null,
                    lastAttemptStatus: 'sent',
                })
            } finally {
                await opened.close()
            }
        })

        test(`concurrent writers never revert each other's columns on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                const first = createInstallationUsageTelemetryStore(opened.database)
                const second = createInstallationUsageTelemetryStore(opened.database)

                // An opt-out racing a recorded send keeps both facts.
                await first.write({ enabled: false })
                await second.recordSent(1_700_000_100_000)
                expect(await first.read()).toMatchObject({
                    enabled: false,
                    lastSentAt: 1_700_000_100_000,
                })

                // Interleaved pending and failure writes all land.
                await Promise.all([
                    first.recordPending('nonce-9', '2026-W50'),
                    second.recordFailure(1_700_000_200_000, 'failed', 1_700_000_300_000),
                    first.write({ enabled: false }),
                ])
                expect(await second.read()).toMatchObject({
                    enabled: false,
                    pendingNonce: 'nonce-9',
                    pendingWeek: '2026-W50',
                    failureCount: 1,
                    nextAttemptAt: 1_700_000_300_000,
                    lastAttemptStatus: 'failed',
                })
            } finally {
                await opened.close()
            }
        })
    }
})
