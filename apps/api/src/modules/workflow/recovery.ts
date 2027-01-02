import { isPostgresTransactionConflict } from '@postdot/db'

const transientPostgresCodes = new Set([
    '08000',
    '08001',
    '08003',
    '08004',
    '08006',
    '08007',
    '08P01',
    '57P01',
    '57P02',
    '57P03',
    'ERR_POSTGRES_CONNECTION_CLOSED',
    'ECONNREFUSED',
    'ECONNRESET',
    'ETIMEDOUT',
    'EPIPE',
])

const transientSqliteCodes = new Set([
    'SQLITE_FULL',
    'SQLITE_BUSY',
    'SQLITE_LOCKED',
    'SQLITE_IOERR',
    'ENOSPC',
])

function errorCodes(error: unknown): readonly string[] {
    if (error === null || typeof error !== 'object') return []
    const record = error as { readonly errno?: unknown; readonly code?: unknown }
    const codes: string[] = []
    if (typeof record.errno === 'string') codes.push(record.errno)
    if (typeof record.code === 'string') codes.push(record.code)
    return codes
}

function isRecoverableWorkflowError(dialect: string, error: unknown): boolean {
    if (dialect === 'postgres') {
        if (isPostgresTransactionConflict(error)) return true
        return errorCodes(error).some(code => transientPostgresCodes.has(code))
    }
    if (dialect === 'sqlite') {
        return errorCodes(error).some(code => transientSqliteCodes.has(code))
    }
    return false
}

/** Retry scheduling from durable state, never replay a provider call directly. */
export function workflowRecoveryDelay(
    dialect: string,
    error: unknown,
    failures: number
): number | null {
    if (!isRecoverableWorkflowError(dialect, error)) return null
    return Math.min(30_000, 1_000 * 2 ** Math.min(failures - 1, 5))
}
