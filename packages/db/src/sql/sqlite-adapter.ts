import type { Database, SQLQueryBindings, Statement } from 'bun:sqlite'
import { AsyncLocalStorage } from 'node:async_hooks'

import { normalizeStatementSql } from './dialect'
import { KeyedQueue } from './exclusive'
import type {
    SqlCommitScope,
    SqlDatabase,
    SqlParams,
    SqlRunResult,
    SqlStatement,
    SqlTransactionMode,
} from './port'

/**
 * SQLite profile of the persistence port (ADR-097).
 *
 * One `bun:sqlite` connection is shared by the process. Because a SQLite
 * connection has a single transaction, an async transaction that awaits
 * between statements must never be observed or joined by another async flow.
 * The writer gate admits one transaction or one autocommit statement at a
 * time; statements issued from inside the open transaction's async context
 * bypass the gate and run on that transaction.
 */

interface TransactionRoot {
    readonly owner: SqliteSqlDatabase
    closed: boolean
    readonly afterCommit: { readonly callback: () => void; readonly durable: boolean }[]
}

/** One frame per transaction or savepoint scope in the current async context. */
interface TransactionFrame {
    readonly root: TransactionRoot
    readonly parent: TransactionFrame | undefined
    closed: boolean
    /** Set while a nested savepoint opened from this frame is running. */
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

class WriterGate {
    #held = false
    readonly #waiters: (() => void)[] = []

    tryAcquire(): boolean {
        if (this.#held) return false
        this.#held = true
        return true
    }

    acquire(): Promise<void> {
        if (this.tryAcquire()) return Promise.resolve()
        return new Promise(resolve => {
            this.#waiters.push(resolve)
        })
    }

    release(): void {
        const next = this.#waiters.shift()
        // Ownership passes directly to the next waiter; the gate stays held.
        if (next !== undefined) next()
        else this.#held = false
    }
}

export class SqliteSqlDatabase implements SqlDatabase {
    readonly dialect = 'sqlite' as const
    readonly #client: Database
    readonly #gate = new WriterGate()
    readonly #exclusive = new KeyedQueue()
    #savepointSequence = 0

    constructor(client: Database) {
        this.#client = client
    }

    statement<Row = unknown, Params extends SqlParams = SqlParams>(
        text: string
    ): SqlStatement<Row, Params> {
        const normalizedText = normalizeStatementSql(text, 'sqlite')
        let prepared: Statement<Row, SQLQueryBindings[]> | undefined
        const resolve = () => {
            prepared ??= this.#client.query<Row, SQLQueryBindings[]>(normalizedText)
            return prepared
        }
        const bindings = (params: Params) => params as unknown as SQLQueryBindings[]

        return {
            get: (...params) => this.#execute(() => resolve().get(...bindings(params)) ?? null),
            all: (...params) => this.#execute(() => resolve().all(...bindings(params))),
            run: (...params) =>
                this.#execute<SqlRunResult>(() => {
                    const result = resolve().run(...bindings(params))
                    return { changes: result.changes }
                }),
            values: (...params) =>
                this.#execute(() => resolve().values(...bindings(params)) as unknown[][]),
            iterate: (...params) => this.#iterate(() => resolve().iterate(...bindings(params))),
        }
    }

    exec(text: string): Promise<void> {
        return this.#execute(() => {
            this.#client.run(text)
        })
    }

    inTransaction(): boolean {
        return this.#currentFrame() !== undefined
    }

    transactionScope(): object | undefined {
        return this.#currentFrame()?.root
    }

    /** One process owns a SQLite database (runtime lock), so exclusion is in-process. */
    exclusive<T>(key: string, operation: () => Promise<T>): Promise<T> {
        if (this.#activeFrame() !== undefined)
            throw new Error('An exclusive section cannot run inside a transaction')
        return this.#exclusive.run(key, operation)
    }

    afterCommit(callback: () => void, scope: SqlCommitScope = 'savepoint'): void {
        const frame = this.#activeFrame()
        if (frame === undefined) callback()
        else frame.root.afterCommit.push({ callback, durable: scope === 'transaction' })
    }

    async transaction<T>(
        operation: () => Promise<T>,
        mode: SqlTransactionMode = 'deferred'
    ): Promise<T> {
        const frame = this.#activeFrame()
        if (frame !== undefined) return this.#savepoint(frame, operation)

        await this.#gate.acquire()
        const owned: TransactionRoot = { owner: this, closed: false, afterCommit: [] }
        const ownedFrame: TransactionFrame = {
            root: owned,
            parent: undefined,
            closed: false,
            childActive: false,
        }
        let result: T
        try {
            // A backup writes its fence from a process of its own. A deferred transaction that has
            // read meanwhile could no longer write (SQLITE_BUSY_SNAPSHOT), whatever the timeout;
            // one that reserves the write first makes the other wait a moment.
            this.#client.run(mode === 'deferred' ? 'begin immediate' : `begin ${mode}`)
            try {
                result = await transactionContext.run(ownedFrame, operation)
                ownedFrame.closed = true
                owned.closed = true
                this.#client.run('commit')
            } catch (error) {
                ownedFrame.closed = true
                owned.closed = true
                if (this.#client.inTransaction) this.#client.run('rollback')
                throw error
            }
        } finally {
            ownedFrame.closed = true
            owned.closed = true
            this.#gate.release()
        }

        for (const { callback } of owned.afterCommit) callback()
        return result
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
            // their savepoints on the single connection.
            throw new Error('Concurrent nested transactions are not supported')
        }
        const name = `postdot_sp_${++this.#savepointSequence}`
        const { root } = frame
        const callbacks = root.afterCommit.length
        frame.childActive = true
        const childFrame: TransactionFrame = {
            root,
            parent: frame,
            closed: false,
            childActive: false,
        }
        try {
            this.#client.run(`savepoint ${name}`)
            try {
                const result = await transactionContext.run(childFrame, operation)
                childFrame.closed = true
                if (isFrameClosed(frame)) throw closedTransactionError()
                this.#client.run(`release ${name}`)
                return result
            } catch (error) {
                childFrame.closed = true
                if (isFrameClosed(frame)) throw error
                this.#client.run(`rollback to ${name}`)
                this.#client.run(`release ${name}`)
                // Callbacks registered by the rolled-back scope must not run,
                // unless they were bound to the whole transaction.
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

    async *#iterate<Row>(open: () => IterableIterator<Row>): AsyncGenerator<Row> {
        const frame = this.#activeFrame()
        if (frame !== undefined) {
            yield* this.#iterateRows(open(), frame)
            return
        }
        await this.#gate.acquire()
        try {
            yield* this.#iterateRows(open(), undefined)
        } finally {
            this.#gate.release()
        }
    }

    /**
     * Pulls rows one at a time, rechecking the transaction frame before each
     * pull. A consumer that keeps iterating after its transaction ended gets
     * the same closed-transaction error as every other statement path,
     * instead of reading rows on a connection another flow now owns.
     */
    async *#iterateRows<Row>(
        iterator: IterableIterator<Row>,
        frame: TransactionFrame | undefined
    ): AsyncGenerator<Row> {
        try {
            for (;;) {
                if (frame !== undefined && isFrameClosed(frame)) throw closedTransactionError()
                const next = iterator.next()
                if (next.done) return
                yield next.value
            }
        } finally {
            iterator.return?.()
        }
    }

    #execute<T>(operation: () => T): Promise<T> {
        let frame: TransactionFrame | undefined
        try {
            frame = this.#activeFrame()
        } catch (error) {
            return Promise.reject(error)
        }
        if (frame !== undefined) {
            try {
                return Promise.resolve(operation())
            } catch (error) {
                return Promise.reject(error)
            }
        }
        if (this.#gate.tryAcquire()) {
            try {
                return Promise.resolve(operation())
            } catch (error) {
                return Promise.reject(error)
            } finally {
                this.#gate.release()
            }
        }
        return this.#gate.acquire().then(() => {
            try {
                return operation()
            } finally {
                this.#gate.release()
            }
        })
    }
}
