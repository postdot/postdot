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
                    noticeDismissedWithEndpoint: false,
                    noticeShownAt: null,
                    noticeShownWithEndpoint: false,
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

                expect(await store.dismissNotice(false)).toBe(true)
                expect(await store.dismissNotice(false)).toBe(false)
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

        test(`tracks the notice shown cycle, the endpoint era, pending and failures on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                await runMigrations(opened.database)
                let tick = 1_700_000_000_000
                const store = createInstallationUsageTelemetryStore(opened.database, {
                    now: () => ++tick,
                })

                expect(await store.recordNoticeShown(false)).toBe(true)
                expect(await store.recordNoticeShown(false)).toBe(false)
                expect(await store.dismissNotice(false)).toBe(true)
                expect(await store.dismissNotice(false)).toBe(false)

                // A release that configures an endpoint starts a new cycle.
                expect(await store.recordNoticeShown(true)).toBe(true)
                expect(await store.recordNoticeShown(true)).toBe(false)
                expect(await store.dismissNotice(true)).toBe(true)
                const shown = await store.read()
                expect(shown.noticeShownWithEndpoint).toBe(true)
                expect(shown.noticeDismissedWithEndpoint).toBe(true)
                expect(shown.noticeShownAt).not.toBeNull()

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

                // Interleaved dismiss, shown, pending and failure writes all land.
                await Promise.all([
                    first.dismissNotice(false),
                    second.recordNoticeShown(false),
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
                const settled = await second.read()
                expect(settled.noticeDismissedAt).not.toBeNull()
                expect(settled.noticeShownAt).not.toBeNull()
            } finally {
                await opened.close()
            }
        })
    }
})
