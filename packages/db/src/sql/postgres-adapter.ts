import { AsyncLocalStorage } from 'node:async_hooks'

import type { SQL, TransactionSQL } from 'bun'

import { normalizeStatementSql } from './dialect'
import { exclusiveLockKey, exclusiveLockNamespace, KeyedQueue } from './exclusive'
import type {
    SqlCommitScope,
    SqlDatabase,
    SqlParams,
    SqlRunResult,
    SqlStatement,
    SqlTransactionMode,
} from './port'

/**
 * PostgreSQL profile of the persistence port (ADR-097), on Bun's built-in
 * `Bun.SQL` client.
 *
 * Every transaction runs at SERIALIZABLE isolation. SQLite serializes all
 * writers, and Postdot's stores were written against that guarantee
 * (read-then-write checks, claims, revision fences). Serializable isolation
 * keeps the same outcome on PostgreSQL; a transaction that loses a
 * serialization race is rolled back and replayed. Replaying is safe because
 * transactions perform no external I/O (port contract).
 *
 * Result rows are normalized to the SQLite profile's shape:
 * - `bigint` (int8) values become JavaScript numbers (integer milliseconds,
 *   sequences); a value beyond 2^53 is rejected rather than rounded;
 * - booleans from expressions (`exists`, comparisons) become 1/0;
 * - unquoted `as camelCase` aliases, folded to lowercase by PostgreSQL, are
 *   restored from the statement text.
 */

type Executor = Pick<SQL, 'unsafe'>

interface TransactionRoot {
    readonly owner: PostgresSqlDatabase
    closed: boolean
    readonly afterCommit: { readonly callback: () => void; readonly durable: boolean }[]
}

interface TransactionFrame {
    readonly root: TransactionRoot
    readonly parent: TransactionFrame | undefined
    readonly executor: TransactionSQL
    closed: boolean
    childActive: boolean
}

const transactionContext = new AsyncLocalStorage<TransactionFrame>()

const CLOSED_TRANSACTION_MESSAGE = 'Cannot run a database operation after its transaction has ended'

function isFrameClosed(frame: TransactionFrame): boolean {
    if (frame.root.closed) return true
    for (
        let cursor: TransactionFrame | undefined = frame;
        cursor !== undefined;
        cursor = cursor.parent
    ) {
        if (cursor.closed) return true
    }
    return false
}

function closedTransactionError(): Error {
    return new Error(CLOSED_TRANSACTION_MESSAGE)
}

const serializationFailures = new Set(['40001', '40P01'])

export interface PostgresSqlDatabaseOptions {
    /** Attempts for a transaction that loses a serialization race (default 8). */
    readonly maxTransactionAttempts?: number
    /** Computes the retry backoff in milliseconds for a 1-based failed attempt. */
    readonly retryDelayMs?: (attempt: number) => number
}

/**
 * Equal-jitter exponential backoff starting at 2.5-5 ms and capped at 80-160 ms.
 * Full jitter starting from 0 ms replays immediately into the same in-flight
 * conflicting transaction and wastes early attempts.
 */
export function postgresTransactionRetryDelayMs(attempt: number, random = Math.random): number {
    const ceiling = Math.min(160, 5 * 2 ** (attempt - 1))
    return ceiling * (0.5 + 0.5 * random())
}

/**
 * Coordinates top-level transactions within one process. Early attempts run
 * concurrently (shared); a transaction that has already lost two serialization
 * races takes an exclusive turn so shorter in-process siblings cannot starve it
 * until its retry budget runs out.
 */
class TransactionGate {
    #activeShared = 0
    #activeExclusive = false
    readonly #exclusiveWaiters: (() => void)[] = []
    readonly #sharedWaiters: (() => void)[] = []

    acquireShared(): Promise<void> {
        if (!this.#activeExclusive && this.#exclusiveWaiters.length === 0) {
            this.#activeShared++
            return Promise.resolve()
        }
        return new Promise<void>(resolve => {
            this.#sharedWaiters.push(resolve)
        })
    }

    releaseShared(): void {
        this.#activeShared--
        this.#dispatch()
    }

    acquireExclusive(): Promise<void> {
        if (!this.#activeExclusive && this.#activeShared === 0) {
            this.#activeExclusive = true
            return Promise.resolve()
        }
        return new Promise<void>(resolve => {
            this.#exclusiveWaiters.push(resolve)
        })
    }

    releaseExclusive(): void {
        this.#activeExclusive = false
        this.#dispatch()
    }

    #dispatch(): void {
        if (this.#activeExclusive || this.#activeShared > 0) return
        const nextExclusive = this.#exclusiveWaiters.shift()
        if (nextExclusive !== undefined) {
            this.#activeExclusive = true
            nextExclusive()
            return
        }
        while (this.#sharedWaiters.length > 0) {
            this.#activeShared++
            this.#sharedWaiters.shift()!()
        }
    }
}

export class PostgresSqlDatabase implements SqlDatabase {
    readonly dialect = 'postgres' as const
    readonly #client: SQL
    readonly #maxAttempts: number
    readonly #retryDelayMs: (attempt: number) => number
    readonly #exclusive = new KeyedQueue()
    readonly #gate = new TransactionGate()
    #savepointSequence = 0

    constructor(client: SQL, options: PostgresSqlDatabaseOptions = {}) {
        this.#client = client
        this.#maxAttempts = options.maxTransactionAttempts ?? 8
        this.#retryDelayMs = options.retryDelayMs ?? postgresTransactionRetryDelayMs
    }

    statement<Row = unknown, Params extends SqlParams = SqlParams>(
        text: string
    ): SqlStatement<Row, Params> {
        const normalized = normalizeStatementSql(text, 'postgres')
        const aliases = camelCaseAliases(normalized)
        const query = (params: Params) =>
            this.#executor().unsafe(normalized, params as unknown as unknown[])
        const rows = async (params: Params): Promise<Row[]> => {
            const result = (await query(params)) as Record<string, unknown>[]
            return result.map(row => normalizeRow(row, aliases) as Row)
        }

        return {
            get: async (...params) => (await rows(params))[0] ?? null,
            all: (...params) => rows(params),
            run: async (...params): Promise<SqlRunResult> => {
                const result = (await query(params)) as unknown as { count?: number | null }
                return { changes: result.count ?? 0 }
            },
            values: async (...params) => {
                const result = (await query(params).values()) as unknown[][]
                return result.map(row => row.map(normalizeValue))
            },
            // Bun.SQL exposes no cursor yet: the result is materialized before
            // being yielded. Consumers keep the streaming contract unchanged.
            iterate: (...params) => yieldRows(rows(params)),
        }
    }

    async exec(text: string): Promise<void> {
        await this.#executor().unsafe(text)
    }

    inTransaction(): boolean {
        return this.#currentFrame() !== undefined
    }

    transactionScope(): object | undefined {
        return this.#currentFrame()?.root
    }

    /**
     * Local callers queue first, so one connection per key waits on the
     * server; the advisory lock then excludes every other Postdot process.
     * It is session-level on a reserved connection, so it never spans a
     * transaction and disappears if the connection is lost.
     */
    exclusive<T>(key: string, operation: () => Promise<T>): Promise<T> {
        if (this.#activeFrame() !== undefined)
            throw new Error('An exclusive section cannot run inside a transaction')
        return this.#exclusive.run(key, async () => {
            const connection = await this.#client.reserve()
            const lock = [exclusiveLockNamespace, exclusiveLockKey(key)]
            try {
                await connection.unsafe('select pg_advisory_lock($1, $2)', lock)
                try {
                    return await operation()
                } finally {
                    await connection.unsafe('select pg_advisory_unlock($1, $2)', lock)
                }
            } finally {
                await connection.release()
            }
        })
    }

    /** Concurrent index builds wait for old snapshots. A blocking SELECT
     * pg_advisory_lock would itself hold one while waiting for the builder. */
    async withMaintenanceSession<T>(
        operation: (session: Pick<SqlDatabase, 'exec' | 'statement'>) => Promise<T>
    ): Promise<T> {
        const connection = await this.#client.reserve()
        const lock = [exclusiveLockNamespace, exclusiveLockKey('migration-maintenance')]
        try {
            const deadline = performance.now() + 30_000
            for (;;) {
                const [row] = await connection.unsafe(
                    'select pg_try_advisory_lock($1, $2) as acquired',
                    lock
                )
                if (row.acquired) break
                if (performance.now() >= deadline)
                    throw new Error('Timed out waiting for PostgreSQL migration maintenance')
                await Bun.sleep(100)
            }
            try {
                return await operation(new PostgresSqlDatabase(connection))
            } finally {
                await connection.unsafe('select pg_advisory_unlock($1, $2)', lock)
            }
        } finally {
            await connection.release()
        }
    }

    afterCommit(callback: () => void, scope: SqlCommitScope = 'savepoint'): void {
        const frame = this.#activeFrame()
        if (frame === undefined) callback()
        else frame.root.afterCommit.push({ callback, durable: scope === 'transaction' })
    }

    async transaction<T>(
        operation: () => Promise<T>,
        // Modes express SQLite lock acquisition; serializable isolation
        // already gives every mode the same outcome here.
        _mode: SqlTransactionMode = 'deferred'
    ): Promise<T> {
        const frame = this.#activeFrame()
        if (frame !== undefined) return this.#savepoint(frame, operation)

        for (let attempt = 1; ; attempt++) {
            const exclusive = attempt >= 3
            const root: TransactionRoot = { owner: this, closed: false, afterCommit: [] }
            try {
                if (exclusive) await this.#gate.acquireExclusive()
                else await this.#gate.acquireShared()
                let result: T
                try {
                    result = (await this.#client.begin('isolation level serializable', async tx => {
                        const outerFrame: TransactionFrame = {
                            root,
                            parent: undefined,
                            executor: tx,
                            closed: false,
                            childActive: false,
                        }
                        try {
                            return await transactionContext.run(outerFrame, operation)
                        } finally {
                            outerFrame.closed = true
                            root.closed = true
                        }
                    })) as T
                } finally {
                    root.closed = true
                    if (exclusive) this.#gate.releaseExclusive()
                    else this.#gate.releaseShared()
                }
                for (const { callback } of root.afterCommit) callback()
                return result
            } catch (error) {
                root.closed = true
                if (attempt >= this.#maxAttempts || !isPostgresTransactionConflict(error))
                    throw error
                // Jittered exponential backoff before replaying the whole transaction.
                const delay = this.#retryDelayMs(attempt)
                if (delay > 0) await Bun.sleep(delay)
            }
        }
    }

    async close(): Promise<void> {
        await this.#client.close()
    }

    #executor(): Executor {
        return this.#activeFrame()?.executor ?? this.#client
    }

    #currentFrame(): TransactionFrame | undefined {
        const frame = transactionContext.getStore()
        return frame !== undefined && frame.root.owner === this && !isFrameClosed(frame)
            ? frame
            : undefined
    }

    #activeFrame(): TransactionFrame | undefined {
        const frame = transactionContext.getStore()
        if (frame === undefined || frame.root.owner !== this) return undefined
        if (isFrameClosed(frame)) throw closedTransactionError()
        return frame
    }

    async #savepoint<T>(frame: TransactionFrame, operation: () => Promise<T>): Promise<T> {
        if (frame.childActive) {
            // Sibling nested transactions running concurrently would interleave
            // their savepoints on the transaction's single connection.
            throw new Error('Concurrent nested transactions are not supported')
        }
        const { root, executor } = frame
        const name = `postdot_sp_${++this.#savepointSequence}`
        const callbacks = root.afterCommit.length
        frame.childActive = true
        const childFrame: TransactionFrame = {
            root,
            parent: frame,
            executor,
            closed: false,
            childActive: false,
        }
        try {
            await executor.unsafe(`savepoint ${name}`)
            if (isFrameClosed(frame)) throw closedTransactionError()
            try {
                const result = await transactionContext.run(childFrame, operation)
                childFrame.closed = true
                if (isFrameClosed(frame)) throw closedTransactionError()
                await executor.unsafe(`release savepoint ${name}`)
                return result
            } catch (error) {
                childFrame.closed = true
                if (isFrameClosed(frame)) throw error
                try {
                    await executor.unsafe(`rollback to savepoint ${name}`)
                    if (isFrameClosed(frame)) throw error
                    await executor.unsafe(`release savepoint ${name}`)
                } catch (cleanupError) {
                    if (cleanupError === error) throw error
                    if (!isFrameClosed(frame) && !isPostgresTransactionConflict(error))
                        throw cleanupError
                }
                const kept = root.afterCommit.slice(callbacks).filter(entry => entry.durable)
                root.afterCommit.length = callbacks
                root.afterCommit.push(...kept)
                throw error
            }
        } finally {
            childFrame.closed = true
            frame.childActive = false
        }
    }
}

export function isPostgresTransactionConflict(error: unknown): boolean {
    if (error === null || typeof error !== 'object') return false
    const record = error as { readonly errno?: unknown; readonly code?: unknown }
    if (typeof record.errno === 'string' && serializationFailures.has(record.errno)) return true
    return typeof record.code === 'string' && serializationFailures.has(record.code)
}

async function* yieldRows<Row>(rows: Promise<Row[]>): AsyncGenerator<Row> {
    yield* await rows
}

function normalizeValue(value: unknown): unknown {
    // Postdot stores flags as integers; booleans only come from expressions
    // (exists, comparisons), which SQLite returns as 1/0.
    if (typeof value === 'boolean') return value ? 1 : 0
    if (typeof value !== 'bigint') return value
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
        throw new RangeError(`Integer ${value} exceeds the safe JavaScript range`)
    }
    return Number(value)
}

function normalizeRow(
    row: Record<string, unknown>,
    aliases: ReadonlyMap<string, string>
): Record<string, unknown> {
    const normalized: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
        normalized[aliases.get(key) ?? key] = normalizeValue(value)
    }
    return normalized
}

/**
 * Maps lowercase result keys to the camelCase aliases written in the
 * statement (`as projectId` -> `projectid` -> `projectId`). Quoted aliases
 * keep their case in PostgreSQL and need no mapping.
 */
export function camelCaseAliases(text: string): ReadonlyMap<string, string> {
    const aliases = new Map<string, string>()
    const unquoted = text.replace(/'(?:[^']|'')*'|"(?:[^"]|"")*"/g, ' ')
    for (const match of unquoted.matchAll(/\bas\s+([A-Za-z_][A-Za-z0-9_]*)/gi)) {
        const alias = match[1]!
        if (alias !== alias.toLowerCase()) {
            const existing = aliases.get(alias.toLowerCase())
            if (existing !== undefined && existing !== alias) {
                throw new Error(`Ambiguous result aliases "${existing}" and "${alias}"`)
            }
            aliases.set(alias.toLowerCase(), alias)
        }
    }
    return aliases
}
