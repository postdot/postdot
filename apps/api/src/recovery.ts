import { readRecoveryHold, releaseRecoveryHold, type RecoveryHold } from '@postdot/db'

export interface RecoveryService {
    held(): boolean
    view(): { held: boolean; hold: RecoveryHold | null }
    resume(token: string): void
}

export function createRecoveryService(
    databaseFilename: string | null,
    onResume: () => void
): RecoveryService {
    let hold = databaseFilename === null ? null : readRecoveryHold(databaseFilename)
    return {
        held: () => hold !== null,
        view: () => ({ held: hold !== null, hold }),
        resume(token) {
            if (hold === null || hold.token !== token || databaseFilename === null)
                throw new Error('Recovery hold changed')
            releaseRecoveryHold(databaseFilename, token)
            hold = null
            onResume()
        },
    }
}

/** Recovery is entered offline; no mutating request may cross it except acknowledgement. */
export function recoveryBlocksRequest(request: Request): boolean {
    const path = new URL(request.url).pathname
    if (
        path.startsWith('/api/auth/') &&
        !['/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/get-session'].includes(path)
    )
        return true
    if (path.startsWith('/api/oauth/') && path.endsWith('/callback')) return true
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return false
    // Choosing another backup is a way out of a restore that was not the right one.
    if (path === '/api/settings/backups' || path.startsWith('/api/settings/backups/')) return false
    if (
        request.method === 'POST' &&
        (path === '/api/settings/recovery/resume' || path === '/api/diagnostics/checks')
    )
        return false
    return !['/api/auth/sign-in/email', '/api/auth/sign-out', '/api/auth/get-session'].includes(
        path
    )
}
