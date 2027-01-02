import { expect, test } from 'bun:test'

import { workflowRecoveryDelay } from './recovery'

test('transient database and storage errors receive capped scheduler recovery', () => {
    for (const errno of ['40001', '40P01', '08001', '08006', '57P01', '57P03']) {
        const error = Object.assign(new Error('transient pg'), { errno })
        expect(
            [1, 2, 3, 4, 5, 6, 100].map(n => workflowRecoveryDelay('postgres', error, n))
        ).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000])
    }
    for (const code of [
        'ECONNREFUSED',
        'ECONNRESET',
        'ETIMEDOUT',
        'ERR_POSTGRES_CONNECTION_CLOSED',
    ]) {
        const error = Object.assign(new Error('network'), { code })
        expect(workflowRecoveryDelay('postgres', error, 1)).toBe(1000)
    }
    for (const code of ['SQLITE_FULL', 'SQLITE_BUSY', 'SQLITE_LOCKED', 'SQLITE_IOERR', 'ENOSPC']) {
        const error = Object.assign(new Error('storage'), { code })
        expect(workflowRecoveryDelay('sqlite', error, 1)).toBe(1000)
    }
    // Non-transient errors (programming bugs, constraint violations) remain terminal.
    for (const error of [
        null,
        new Error('40001'),
        { errno: '23505' },
        { code: 'SQLITE_CONSTRAINT' },
    ]) {
        expect(workflowRecoveryDelay('postgres', error, 1)).toBeNull()
        expect(workflowRecoveryDelay('sqlite', error, 1)).toBeNull()
    }
    // PostgreSQL serialization codes do not apply to SQLite.
    expect(
        workflowRecoveryDelay('sqlite', Object.assign(new Error('conflict'), { errno: '40001' }), 1)
    ).toBeNull()
})
