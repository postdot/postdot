import { MobileApiError, extractSessionCookie, postAuth, sharedJson } from './api'
import type { Connection } from './connection'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** The account of the person: its password and its second step. Only a session changes them. */

export interface Account {
    readonly email: string
    readonly twoFactorEnabled: boolean
}

export interface TwoFactorStart {
    /** The `otpauth:` address, which an authenticator app of this phone opens. */
    readonly address: string
    readonly backupCodes: readonly string[]
}

export async function readAccount(connection: Connection): Promise<Account | null> {
    const session = (await sharedJson(connection, '/api/auth/get-session', {
        method: 'GET',
    })) as {
        readonly user?: { readonly email: string; readonly twoFactorEnabled?: boolean | null }
    } | null
    return session?.user === undefined
        ? null
        : {
              email: session.user.email,
              twoFactorEnabled: session.user.twoFactorEnabled === true,
          }
}

async function post(connection: Connection, path: string, body: Readonly<Record<string, unknown>>) {
    const { credentials, serverUrl } = connection
    if (credentials.kind !== 'cookie') throw new MobileApiError(403, 'forbidden', '')
    const { headers, body: answer } = await postAuth(
        serverUrl,
        path,
        body,
        credentials.cookie,
        fetch
    )
    return { cookie: extractSessionCookie(headers), answer }
}

/** Gives the cookie of the session that takes the place of this one. The others are closed. */
export async function changePassword(
    connection: Connection,
    currentPassword: string,
    newPassword: string
): Promise<string | null> {
    const body = { currentPassword, newPassword, revokeOtherSessions: true }
    return (await post(connection, 'change-password', body)).cookie
}

export async function startTwoFactor(
    connection: Connection,
    password: string
): Promise<TwoFactorStart> {
    const { answer } = await post(connection, 'two-factor/enable', { password })
    const { totpURI, backupCodes } = answer as {
        readonly totpURI: string
        readonly backupCodes: readonly string[]
    }
    return { address: totpURI, backupCodes }
}

/** The first right code turns the second step on. Gives the cookie of the new session. */
export async function confirmTwoFactor(
    connection: Connection,
    code: string
): Promise<string | null> {
    return (await post(connection, 'two-factor/verify-totp', { code })).cookie
}

export async function newBackupCodes(
    connection: Connection,
    password: string
): Promise<readonly string[]> {
    const { answer } = await post(connection, 'two-factor/generate-backup-codes', { password })
    return (answer as { readonly backupCodes: readonly string[] }).backupCodes
}

export async function turnOffTwoFactor(
    connection: Connection,
    password: string
): Promise<string | null> {
    return (await post(connection, 'two-factor/disable', { password })).cookie
}

export async function sendEmailVerification(connection: Connection, email: string) {
    await post(connection, 'send-verification-email', { email, callbackURL: connection.serverUrl })
}

export interface Passkey {
    readonly id: string
    readonly name?: string | null
    readonly createdAt: string | number
}

export const listPasskeys = async (connection: Connection) =>
    (await sharedJson(connection, '/api/auth/passkey/list-user-passkeys', {
        method: 'GET',
    })) as readonly Passkey[]

export const renamePasskey = (connection: Connection, id: string, name: string) =>
    post(connection, 'passkey/update-passkey', { id, name })

export const removePasskey = (connection: Connection, id: string) =>
    post(connection, 'passkey/delete-passkey', { id })

/** The link of the email opens Studio, which asks for the new password. */
export async function askPasswordReset(
    serverUrl: string,
    studioUrl: string,
    email: string,
    fetcher: typeof fetch = fetch
): Promise<void> {
    const body = { email, redirectTo: `${studioUrl}/reset-password` }
    await postAuth(serverUrl, 'request-password-reset', body, null, fetcher)
}

export function resetProblem(error: unknown): StudioMessageKey {
    return error instanceof MobileApiError && error.code === 'RESET_PASSWORD_DISABLED'
        ? studioKey('auth_password_reset_unavailable')
        : studioKey('api_action_unfinished')
}

/** The key inside an `otpauth:` address, for an app that takes it by hand. */
export const setupKey = (address: string): string =>
    decodeURIComponent(/[?&]secret=([^&]+)/u.exec(address)?.[1] ?? '')

/** Why a new password cannot be sent, or null when it can. */
export function passwordProblem(
    current: string,
    next: string,
    again: string
): StudioMessageKey | null {
    if (current === '' || next === '' || again === '') return studioKey('account_password_required')
    if (next !== again) return studioKey('auth_password_reset_mismatch')
    return next.length < 8 ? studioKey('account_password_failed') : null
}

export const isWrongPassword = (error: unknown): boolean =>
    error instanceof MobileApiError && error.code === 'INVALID_PASSWORD'

/** A wrong code is refused as a session would be, so it must not end this one. */
export const isWrongCode = (error: unknown): boolean =>
    error instanceof MobileApiError && [400, 401].includes(error.status)
