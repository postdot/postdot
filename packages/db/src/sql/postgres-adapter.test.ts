import { describe, expect, test } from 'bun:test'

import type { SQL, TransactionSQL } from 'bun'

import {
    isPostgresTransactionConflict,
    PostgresSqlDatabase,
    postgresTransactionRetryDelayMs,
} from './postgres-adapter'
import { postgresTestUrl } from './test-engines'

function makeConflictError(
    errno: '40001' | '40P01',
    extra: Readonly<Record<string, unknown>> = {}
) {
    return Object.assign(
        new Error('could not serialize access due to read/write dependencies among transactions'),
        {
            name: 'PostgresError',
            code: 'ERR_POSTGRES_SERVER_ERROR',
            errno,
            detail: 'Reason code: Canceled on identification as a pivot, during write.',
            routine: 'OnConflict_CheckForSerializationFailure',
            ...extra,
        }
    )
}

function makeFakeClient(options: {
    readonly onUnsafe: (sql: string, params: unknown[] | undefined, attempt: number) => unknown
    readonly onCommit?: (attempt: number) => void
}) {
    let attempts = 0
    const queries: string[] = []
    const client = {
        begin: async <T>(
            _options: string,
            callback: (tx: TransactionSQL) => Promise<T>
        ): Promise<T> => {
            const attempt = ++attempts
            const tx = {
                unsafe: async (sql: string, params?: unknown[]) => {
                    queries.push(sql)
                    return options.onUnsafe(sql, params, attempt)
                },
            } as unknown as TransactionSQL
            const result = await callback(tx)
            options.onCommit?.(attempt)
            return result
        },
        unsafe: async (sql: string, params?: unknown[]) => {
            queries.push(sql)
            return options.onUnsafe(sql, params, attempts)
        },
        close: async () => {},
    } as unknown as SQL
    return {
        client,
        attempts: () => attempts,
        queries,
    }
}

describe('PostgresSqlDatabase conflict retry', () => {
    test('classifies 40001 and 40P01 from errno or code only', () => {
        expect(isPostgresTransactionConflict(makeConflictError('40001'))).toBe(true)
        expect(isPostgresTransactionConflict(makeConflictError('40P01'))).toBe(true)
        expect(isPostgresTransactionConflict({ code: '40001' })).toBe(true)
        expect(isPostgresTransactionConflict({ code: '40P01' })).toBe(true)
        expect(isPostgresTransactionConflict({ errno: '23505' })).toBe(false)
        expect(isPostgresTransactionConflict({ errno: '08006' })).toBe(false)
        expect(isPostgresTransactionConflict(new Error('40001'))).toBe(false)
        expect(isPostgresTransactionConflict(null)).toBe(false)
        expect(isPostgresTransactionConflict(undefined)).toBe(false)
    })

    test('equal-jitter backoff keeps a non-zero floor and caps cleanly', () => {
        expect(postgresTransactionRetryDelayMs(1, () => 0)).toBe(2.5)
        expect(postgresTransactionRetryDelayMs(1, () => 1)).toBe(5)
        expect(postgresTransactionRetryDelayMs(2, () => 0)).toBe(5)
        expect(postgresTransactionRetryDelayMs(2, () => 1)).toBe(10)
        expect(postgresTransactionRetryDelayMs(4, () => 0)).toBe(20)
        expect(postgresTransactionRetryDelayMs(6, () => 0)).toBe(80)
        expect(postgresTransactionRetryDelayMs(6, () => 1)).toBe(160)
        expect(postgresTransactionRetryDelayMs(10, () => 1)).toBe(160)
    })

    test('retries 40001 from OnConflict_CheckForSerializationFailure until commit', async () => {
        const delays: number[] = []
        const fake = makeFakeClient({
            onUnsafe: (_sql, _params, attempt) => {
                if (attempt < 4) throw makeConflictError('40001')
                return [{ ok: 1 }]
            },
        })
        const db = new PostgresSqlDatabase(fake.client, {
            maxTransactionAttempts: 5,
            retryDelayMs: attempt => {
                delays.push(attempt)
                return 0
            },
        })

        const row = await db.transaction(() => db.statement<{ ok: number }>('select 1 as ok').get())
        expect(row).toEqual({ ok: 1 })
        expect(fake.attempts()).toBe(4)
        expect(delays).toEqual([1, 2, 3])
    })

    test('retries 40001 raised inside a nested savepoint even if savepoint cleanup fails', async () => {
        const fake = makeFakeClient({
            onUnsafe: (sql, _params, attempt) => {
                if (attempt === 1 && sql.startsWith('update')) {
                    throw makeConflictError('40001')
                }
                if (attempt === 1 && sql.startsWith('rollback to savepoint')) {
                    throw Object.assign(new Error('current transaction is aborted'), {
                        errno: '25P02',
                    })
                }
                return { count: 1 }
            },
        })
        const db = new PostgresSqlDatabase(fake.client, {
            maxTransactionAttempts: 3,
            retryDelayMs: () => 0,
        })

        const result = await db.transaction(async () => {
            return db.transaction(async () => {
                return db.statement('update channel_cadence set last_effect_at = ?1').run(1)
            })
        })

        expect(result).toEqual({ changes: 1 })
        expect(fake.attempts()).toBe(2)
    })

    test('retries 40001 raised at commit time after operation body completes', async () => {
        const fake = makeFakeClient({
            onUnsafe: () => ({ count: 1 }),
            onCommit: attempt => {
                if (attempt === 1) {
                    throw makeConflictError('40001', {
                        routine: 'PreCommit_CheckForSerializationFailure',
                        detail: 'Reason code: Canceled on identification as a pivot, during commit attempt.',
                    })
                }
            },
        })
        const db = new PostgresSqlDatabase(fake.client, {
            maxTransactionAttempts: 3,
            retryDelayMs: () => 0,
        })

        let bodyRuns = 0
        await db.transaction(async () => {
            bodyRuns++
            await db.statement('insert into t values (?1)').run(1)
        })

        expect(bodyRuns).toBe(2)
        expect(fake.attempts()).toBe(2)
    })

    test('exhausts cleanly after maxTransactionAttempts and does not retry non-conflicts', async () => {
        const conflict = makeConflictError('40001')
        const exhausted = makeFakeClient({
            onUnsafe: () => {
                throw conflict
            },
        })
        const db1 = new PostgresSqlDatabase(exhausted.client, {
            maxTransactionAttempts: 3,
            retryDelayMs: () => 0,
        })
        await expect(
            db1.transaction(() => db1.statement('update jobs set state = ?1').run('running'))
        ).rejects.toBe(conflict)
        expect(exhausted.attempts()).toBe(3)

        const unique = Object.assign(new Error('duplicate key'), { errno: '23505' })
        const nonConflict = makeFakeClient({
            onUnsafe: () => {
                throw unique
            },
        })
        const db2 = new PostgresSqlDatabase(nonConflict.client, {
            maxTransactionAttempts: 5,
            retryDelayMs: () => 0,
        })
        await expect(
            db2.transaction(() => db2.statement('insert into jobs values (?1)').run('a'))
        ).rejects.toBe(unique)
        expect(nonConflict.attempts()).toBe(1)
    })

    test('escalates to an exclusive in-process turn after two conflicts so shorter siblings cannot starve a longer transaction', async () => {
        let inFlight = 0
        let maxConcurrentDuringAttempt3 = 0
        let longAttempt = 0
        const client = {
            begin: async <T>(
                _options: string,
                callback: (tx: TransactionSQL) => Promise<T>
            ): Promise<T> => {
                inFlight++
                try {
                    const tx = {
                        unsafe: async (sql: string) => {
                            if (sql.includes('long_write')) {
                                longAttempt++
                                const attempt = longAttempt
                                if (attempt === 3) {
                                    maxConcurrentDuringAttempt3 = Math.max(
                                        maxConcurrentDuringAttempt3,
                                        inFlight
                                    )
                                }
                                await Bun.sleep(5)
                                if (attempt === 3) {
                                    maxConcurrentDuringAttempt3 = Math.max(
                                        maxConcurrentDuringAttempt3,
                                        inFlight
                                    )
                                }
                                if (attempt < 3) throw makeConflictError('40001')
                            } else {
                                await Bun.sleep(1)
                            }
                            return { count: 1 }
                        },
                    } as unknown as TransactionSQL
                    return await callback(tx)
                } finally {
                    inFlight--
                }
            },
            unsafe: async () => [],
            close: async () => {},
        } as unknown as SQL
        const db = new PostgresSqlDatabase(client, {
            maxTransactionAttempts: 5,
            retryDelayMs: () => 1,
        })

        let stopShort = false
        let shortCommits = 0
        const shortLoop = (async () => {
            while (!stopShort) {
                await db.transaction(() => db.statement('update short_write set v = 1').run())
                shortCommits++
            }
        })()

        try {
            await db.transaction(() => db.statement('update long_write set v = 1').run())
        } finally {
            stopShort = true
            await shortLoop
        }

        expect(longAttempt).toBe(3)
        expect(maxConcurrentDuringAttempt3).toBe(1)
        expect(shortCommits).toBeGreaterThan(0)
    })

    test('refuses to run a nested callback if its savepoint resolves after the outer transaction ended', async () => {
        const savepointReady = Promise.withResolvers<void>()
        const savepointStarted = Promise.withResolvers<void>()
        const clientQueries: string[] = []
        let nestedBodyRan = false
        const client = {
            begin: async <T>(
                _options: string,
                callback: (tx: TransactionSQL) => Promise<T>
            ): Promise<T> => {
                const tx = {
                    unsafe: async (sql: string) => {
                        if (sql.startsWith('savepoint ')) {
                            savepointStarted.resolve()
                            await savepointReady.promise
                        }
                        return []
                    },
                } as unknown as TransactionSQL
                return await callback(tx)
            },
            unsafe: async (sql: string) => {
                clientQueries.push(sql)
                return []
            },
            close: async () => {},
        } as unknown as SQL
        const db = new PostgresSqlDatabase(client, {
            maxTransactionAttempts: 1,
            retryDelayMs: () => 0,
        })

        let first!: Promise<unknown>
        await expect(
            db.transaction(async () => {
                first = db.transaction(async () => {
                    nestedBodyRan = true
                    await db.statement('insert into items (v) values (?1)').run('x')
                })
                await savepointStarted.promise
                await Promise.all([
                    first,
                    db.transaction(() =>
                        db.statement('insert into items (v) values (?1)').run('y')
                    ),
                ])
            })
        ).rejects.toThrow('Concurrent nested transactions are not supported')

        savepointReady.resolve()
        await expect(first).rejects.toThrow(
            'Cannot run a database operation after its transaction has ended'
        )
        expect(nestedBodyRan).toBe(false)
        expect(clientQueries).toEqual([])
    })
})

describe.skipIf(postgresTestUrl === undefined)('PostgreSQL live serialization retry', () => {
    test('retries real 40001 inside a nested savepoint against PostgreSQL', async () => {
        const { SQL } = await import('bun')
        const admin = new SQL(postgresTestUrl!, { max: 1 })
        const name = `postdot_retry_${crypto.randomUUID().replaceAll('-', '')}`
        await admin.unsafe(`create database ${name}`)
        const target = new URL(postgresTestUrl!)
        target.pathname = `/${name}`
        const c1 = new SQL(target.toString(), { max: 1 })
        const c2 = new SQL(target.toString(), { max: 1 })
        const db1 = new PostgresSqlDatabase(c1, { maxTransactionAttempts: 4 })
        const db2 = new PostgresSqlDatabase(c2, { maxTransactionAttempts: 4 })
        try {
            await db1.exec('create table ssi_savepoint (k int primary key, v int not null)')
            const readDone = Promise.withResolvers<void>()
            const peerCommitted = Promise.withResolvers<void>()
            let attempts = 0
            const first = db1.transaction(async () => {
                attempts++
                await db1.statement('select * from ssi_savepoint where k = 1').all()
                if (attempts === 1) {
                    readDone.resolve()
                    await peerCommitted.promise
                }
                await db1.transaction(async () => {
                    await db1
                        .statement(
                            'insert into ssi_savepoint values (2, 1) on conflict (k) do nothing'
                        )
                        .run()
                })
            })
            await readDone.promise
            await db2.transaction(async () => {
                await db2.statement('select * from ssi_savepoint where k = 2').all()
                await db2
                    .statement('insert into ssi_savepoint values (1, 1) on conflict (k) do nothing')
                    .run()
            })
            peerCommitted.resolve()
            await first
            expect(attempts).toBe(2)
            expect(
                await db1.statement<{ k: number }>('select k from ssi_savepoint order by k').all()
            ).toEqual([{ k: 1 }, { k: 2 }])
        } finally {
            await db1.close()
            await db2.close()
            await admin.unsafe(`drop database if exists ${name} with (force)`)
            await admin.close()
        }
    })
})
