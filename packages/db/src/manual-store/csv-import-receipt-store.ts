import { DomainInvariantError, requireNonBlank, requireTimestamp } from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from '../client'

/** How long one attempt may hold a row before another request may take it over. */
export const csvImportReceiptLeaseMs = 10 * 60 * 1000
/** How long a finished or failed row stays replayable under its import id. */
export const csvImportReceiptRetentionMs = 30 * 24 * 60 * 60 * 1000

export type CsvImportReceiptClaim =
    | { readonly kind: 'claimed'; readonly ownershipToken: string }
    | { readonly kind: 'succeeded'; readonly postId: string }
    | { readonly kind: 'in_progress' }

export interface CsvImportReceiptKey {
    readonly projectId: string
    readonly importId: string
    readonly rowIndex: number
}

/**
 * The attempt lost the row: its lease lapsed and another request took the
 * receipt over (or the receipt vanished) before this attempt could finish.
 * Post creation raises it inside its transaction, so the whole creation
 * rolls back and the newer owner alone decides the row.
 */
export class CsvImportReceiptConflictError extends Error {
    readonly code = 'csv_import_receipt_conflict'

    constructor() {
        super('Another request now owns this imported row')
        this.name = 'CsvImportReceiptConflictError'
    }
}

interface ReceiptRow {
    readonly state: 'in_progress' | 'succeeded' | 'failed'
    readonly postId: string | null
    readonly expiresAt: number
}

export interface CsvImportReceiptStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly leaseMs?: number
    readonly retentionMs?: number
}

function receiptKey(input: CsvImportReceiptKey): CsvImportReceiptKey {
    if (!Number.isSafeInteger(input.rowIndex) || input.rowIndex < 0) {
        throw new DomainInvariantError('invalid_input', 'rowIndex must be a non-negative integer')
    }
    return {
        projectId: requireNonBlank(input.projectId, 'projectId'),
        importId: requireNonBlank(input.importId, 'importId'),
        rowIndex: input.rowIndex,
    }
}

/**
 * Per-row receipts that make a CSV import retry safe after a lost response.
 * A claim either wins the row for this attempt, replays the post an earlier
 * attempt already committed, or reports another live attempt. Completion
 * runs inside the post-creation transaction, so a receipt can only say
 * `succeeded` together with the post it names.
 */
export function createCsvImportReceiptStore(
    database: DatabaseHandle,
    options: CsvImportReceiptStoreOptions
) {
    const sql = database.sql
    const leaseMs = options.leaseMs ?? csvImportReceiptLeaseMs
    const retentionMs = options.retentionMs ?? csvImportReceiptRetentionMs

    const loadStatement = sql.statement<ReceiptRow, [string, string, number]>(`
        select state, post_id as postId, expires_at as expiresAt
        from csv_import_receipts
        where project_id = ?1 and import_id = ?2 and row_index = ?3
    `)
    // Takeover: the retention window closed, the last attempt failed (a
    // corrected row may retry under the same import id), or a live lease
    // lapsed. A succeeded row inside its window and an in-progress row with
    // a live lease never match.
    const takeOverStatement = sql.statement<
        void,
        [string, string, number, string, number, number, number]
    >(`
        update csv_import_receipts
        set state = 'in_progress',
            ownership_token = ?4,
            post_id = null,
            error = null,
            lease_expires_at = ?5,
            expires_at = ?6,
            updated_at = ?7
        where project_id = ?1 and import_id = ?2 and row_index = ?3
          and (expires_at <= ?7
               or state = 'failed'
               or (state = 'in_progress' and lease_expires_at <= ?7))
    `)
    const insertStatement = sql.statement<
        void,
        [string, string, number, string, number, number, number]
    >(`
        insert into csv_import_receipts (
            project_id, import_id, row_index, state, ownership_token,
            post_id, error, lease_expires_at, expires_at, created_at, updated_at
        ) values (?1, ?2, ?3, 'in_progress', ?4, null, null, ?5, ?6, ?7, ?7)
        on conflict (project_id, import_id, row_index) do nothing
    `)
    const completeStatement = sql.statement<
        void,
        [string, string, number, string, string, number, number]
    >(`
        update csv_import_receipts
        set state = 'succeeded',
            post_id = ?5,
            error = null,
            expires_at = ?6,
            updated_at = ?7
        where project_id = ?1 and import_id = ?2 and row_index = ?3
          and state = 'in_progress' and ownership_token = ?4
    `)
    const touchStatement = sql.statement<void, [string, string, number, string, number, number]>(`
        update csv_import_receipts
        set lease_expires_at = ?5, updated_at = ?6
        where project_id = ?1 and import_id = ?2 and row_index = ?3
          and state = 'in_progress' and ownership_token = ?4 and lease_expires_at > ?6
    `)
    const failStatement = sql.statement<
        void,
        [string, string, number, string, string | null, number, number]
    >(`
        update csv_import_receipts
        set state = 'failed',
            post_id = null,
            error = ?5,
            expires_at = ?6,
            updated_at = ?7
        where project_id = ?1 and import_id = ?2 and row_index = ?3
          and state = 'in_progress' and ownership_token = ?4
    `)
    const purgeStatement = sql.statement<void, [number]>(`
        delete from csv_import_receipts where expires_at <= ?1
    `)

    const claimTransaction = defineTransaction(
        database,
        async (input: CsvImportReceiptKey): Promise<CsvImportReceiptClaim> => {
            const at = requireTimestamp(options.now(), 'now')
            const ownershipToken = options.createId()
            const leaseExpiresAt = at + leaseMs
            const expiresAt = at + retentionMs
            const taken = await takeOverStatement.run(
                input.projectId,
                input.importId,
                input.rowIndex,
                ownershipToken,
                leaseExpiresAt,
                expiresAt,
                at
            )
            if (taken.changes === 1) return { kind: 'claimed', ownershipToken }
            const inserted = await insertStatement.run(
                input.projectId,
                input.importId,
                input.rowIndex,
                ownershipToken,
                leaseExpiresAt,
                expiresAt,
                at
            )
            if (inserted.changes === 1) return { kind: 'claimed', ownershipToken }
            const row = await loadStatement.get(input.projectId, input.importId, input.rowIndex)
            if (
                row !== null &&
                row.state === 'succeeded' &&
                row.postId !== null &&
                row.expiresAt > at
            )
                return { kind: 'succeeded', postId: row.postId }
            return { kind: 'in_progress' }
        }
    )

    return {
        async claimCsvImportReceipt(input: CsvImportReceiptKey): Promise<CsvImportReceiptClaim> {
            return claimTransaction.immediate(receiptKey(input))
        },
        /**
         * Renews a live lease after external work (a media fetch) that ran
         * outside any transaction. A lapsed lease cannot be revived: the row
         * is reclaimable, so the attempt must stop instead of creating.
         */
        async touchCsvImportReceipt(
            input: CsvImportReceiptKey & { readonly ownershipToken: string }
        ): Promise<boolean> {
            const key = receiptKey(input)
            const at = requireTimestamp(options.now(), 'now')
            const result = await touchStatement.run(
                key.projectId,
                key.importId,
                key.rowIndex,
                requireNonBlank(input.ownershipToken, 'ownershipToken'),
                at + leaseMs,
                at
            )
            return result.changes === 1
        },
        /**
         * Fenced failure: only the attempt still holding the token can mark
         * the row failed, and the row stays retryable for the retention
         * window. Returns false when a newer attempt owns the row now.
         */
        async failCsvImportReceipt(
            input: CsvImportReceiptKey & {
                readonly ownershipToken: string
                readonly error: string
            }
        ): Promise<boolean> {
            const key = receiptKey(input)
            const at = requireTimestamp(options.now(), 'now')
            const result = await failStatement.run(
                key.projectId,
                key.importId,
                key.rowIndex,
                requireNonBlank(input.ownershipToken, 'ownershipToken'),
                input.error.slice(0, 500),
                at + retentionMs,
                at
            )
            return result.changes === 1
        },
        /**
         * Marks the row succeeded with the post this attempt just created.
         * Runs inside the creation transaction (no transaction of its own),
         * fenced by the ownership token: a superseded attempt changes
         * nothing and raises, rolling its post back with it.
         */
        async completeCsvImportReceipt(
            input: CsvImportReceiptKey & {
                readonly ownershipToken: string
                readonly postId: string
                readonly at: number
            }
        ): Promise<void> {
            const key = receiptKey(input)
            const result = await completeStatement.run(
                key.projectId,
                key.importId,
                key.rowIndex,
                requireNonBlank(input.ownershipToken, 'ownershipToken'),
                requireNonBlank(input.postId, 'postId'),
                input.at + retentionMs,
                input.at
            )
            if (result.changes !== 1) throw new CsvImportReceiptConflictError()
        },
        /** Deletes receipts whose replay window has closed. Returns how many. */
        async purgeExpiredCsvImportReceipts(): Promise<number> {
            const at = requireTimestamp(options.now(), 'now')
            const result = await purgeStatement.run(at)
            return result.changes
        },
    }
}

export type CsvImportReceiptStore = ReturnType<typeof createCsvImportReceiptStore>
