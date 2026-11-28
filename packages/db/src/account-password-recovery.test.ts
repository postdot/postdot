import { expect, it } from 'bun:test'

import { createEventJournalStore } from './event-journal-store'
import {
    recoverAccountPasswordInDatabase,
    resetAccountTwoFactorInDatabase,
} from './local-account-recovery'
import { closeTestDatabase, insertRow, openTestDatabase } from './testing'

const at = { createdAt: 1, updatedAt: 1 }

it('resets one credential, revokes its sessions and reset links in one transaction', async () => {
    const { database } = await openTestDatabase()
    try {
        await insertRow(database, 'user', [
            { id: 'owner', name: 'Owner', email: 'Owner@Example.test', ...at },
            { id: 'other', name: 'Other', email: 'other@example.test', ...at },
        ])
        await insertRow(database, 'account', [
            {
                id: 'owner-credential',
                accountId: 'owner',
                providerId: 'credential',
                userId: 'owner',
                password: 'old',
                ...at,
            },
            {
                id: 'other-credential',
                accountId: 'other',
                providerId: 'credential',
                userId: 'other',
                password: 'kept',
                ...at,
            },
        ])
        await insertRow(database, 'session', [
            { id: 's1', token: 't1', userId: 'owner', expiresAt: Date.now() + 60_000, ...at },
            { id: 's2', token: 't2', userId: 'other', expiresAt: Date.now() + 60_000, ...at },
        ])
        await insertRow(database, 'verification', [
            {
                id: 'v1',
                identifier: 'reset-password:abc',
                value: 'owner',
                expiresAt: Date.now() + 60_000,
                ...at,
            },
        ])

        const result = await recoverAccountPasswordInDatabase(database, {
            email: ' owner@example.test ',
            passwordHash: 'new-hash',
        })

        expect(result).toEqual({
            email: 'owner@example.test',
            revokedSessionCount: 1,
            invalidatedResetTokenCount: 1,
        })
        const passwords = await database.sql
            .statement<{ id: string; password: string }>(
                'select id, password from account order by id'
            )
            .all()
        expect(passwords).toEqual([
            { id: 'other-credential', password: 'kept' },
            { id: 'owner-credential', password: 'new-hash' },
        ])
        expect(await database.sql.statement('select id from session').all()).toEqual([{ id: 's2' }])
        await expect(
            recoverAccountPasswordInDatabase(database, {
                email: 'missing@example.test',
                passwordHash: 'x',
            })
        ).rejects.toThrow('No Postdot account')
    } finally {
        await closeTestDatabase(database)
    }
})

it('disables two-factor, clears secrets, backup codes and trusted devices, and writes an audit journal entry', async () => {
    const { database } = await openTestDatabase()
    try {
        await insertRow(database, 'user', [
            { id: 'owner', name: 'Owner', email: 'Owner@Example.test', ...at },
            { id: 'other', name: 'Other', email: 'other@example.test', ...at },
        ])
        await database.sql
            .statement('update "user" set two_factor_enabled = 1 where id in (?1, ?2)')
            .run('owner', 'other')
        await insertRow(database, 'organization', [
            { id: 'org-1', name: 'Org', slug: 'org', createdAt: 1 },
        ])
        await insertRow(database, 'workspaces', [
            { id: 'ws-1', organizationId: 'org-1', name: 'Workspace', slug: 'ws', ...at },
        ])
        await insertRow(database, 'member', [
            { id: 'm-1', organizationId: 'org-1', userId: 'owner', role: 'owner', createdAt: 1 },
        ])
        await database.sql
            .statement(
                'insert into two_factor (id, secret, backup_codes, user_id) values (?1, ?2, ?3, ?4)'
            )
            .run('tf-owner', 'enc-secret', 'enc-codes', 'owner')
        await database.sql
            .statement(
                'insert into two_factor (id, secret, backup_codes, user_id) values (?1, ?2, ?3, ?4)'
            )
            .run('tf-other', 'enc-other', 'enc-other-codes', 'other')
        await insertRow(database, 'verification', [
            {
                id: 'td-owner-1',
                identifier: 'trust-device-abc',
                value: 'owner',
                expiresAt: Date.now() + 60_000,
                ...at,
            },
            {
                id: 'c-owner-1',
                identifier: '2fa-xyz',
                value: 'owner',
                expiresAt: Date.now() + 60_000,
                ...at,
            },
            {
                id: 'td-other-1',
                identifier: 'trust-device-def',
                value: 'other',
                expiresAt: Date.now() + 60_000,
                ...at,
            },
        ])

        const result = await resetAccountTwoFactorInDatabase(database, {
            email: ' owner@example.test ',
            now: () => 1_800_000_000_000,
        })

        expect(result.email).toBe('owner@example.test')
        expect(result.clearedTwoFactorCount).toBe(1)
        expect(result.clearedTrustedDeviceCount).toBe(1)
        expect(result.clearedPendingChallengeCount).toBe(1)
        expect(result.auditEventId).toBeTruthy()

        const flags = await database.sql
            .statement<{ id: string; twoFactorEnabled: number }>(
                'select id, two_factor_enabled as twoFactorEnabled from "user" order by id'
            )
            .all()
        expect(flags).toEqual([
            { id: 'other', twoFactorEnabled: 1 },
            { id: 'owner', twoFactorEnabled: 0 },
        ])
        expect(await database.sql.statement('select id from two_factor').all()).toEqual([
            { id: 'tf-other' },
        ])
        expect(await database.sql.statement('select id from verification').all()).toEqual([
            { id: 'td-other-1' },
        ])

        const journal = createEventJournalStore(database)
        const events = await journal.readWorkspaceAfter({ workspaceId: 'ws-1' })
        expect(events).toHaveLength(1)
        expect(events[0]).toMatchObject({
            id: result.auditEventId,
            workspaceId: 'ws-1',
            name: 'account.two_factor_reset',
            subject: { type: 'user', id: 'owner' },
            payload: {
                email: 'owner@example.test',
                clearedTwoFactorCount: 1,
                clearedTrustedDeviceCount: 1,
                clearedPendingChallengeCount: 1,
                source: 'offline_cli',
            },
        })

        await expect(
            resetAccountTwoFactorInDatabase(database, { email: 'missing@example.test' })
        ).rejects.toThrow('No Postdot account')
    } finally {
        await closeTestDatabase(database)
    }
})
