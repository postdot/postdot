import { describe, expect, it, spyOn } from 'bun:test'
import { createHmac } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import {
    closeDatabase,
    createAccessStore,
    createDatabase,
    createEventJournalStore,
    runMigrations,
} from '@postdot/db'
import { writeMigratedSqliteDatabase } from '@postdot/db/testing'

import {
    runLocalAccountPasswordRecovery,
    runLocalAccountTwoFactorReset,
} from './local-account-recovery'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const headers = { 'content-type': 'application/json', origin: baseURL }

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(encoded: string): Buffer {
    const clean = encoded.replace(/=+$/u, '').toUpperCase().replace(/\s+/gu, '')
    let bits = 0
    let value = 0
    const bytes: number[] = []
    for (const ch of clean) {
        const index = BASE32_ALPHABET.indexOf(ch)
        if (index < 0) throw new Error(`Invalid base32 character: ${ch}`)
        value = (value << 5) | index
        bits += 5
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff)
            bits -= 8
        }
    }
    return Buffer.from(bytes)
}

function generateTotp(secretBase32: string, timestampMs = Date.now()): string {
    const counter = Math.floor(timestampMs / 1000 / 30)
    const counterBuffer = Buffer.alloc(8)
    counterBuffer.writeBigUInt64BE(BigInt(counter), 0)
    const digest = createHmac('sha1', decodeBase32(secretBase32)).update(counterBuffer).digest()
    const offset = (digest[digest.length - 1] ?? 0) & 0x0f
    const binary =
        (((digest[offset] ?? 0) & 0x7f) << 24) |
        (((digest[offset + 1] ?? 0) & 0xff) << 16) |
        (((digest[offset + 2] ?? 0) & 0xff) << 8) |
        ((digest[offset + 3] ?? 0) & 0xff)
    return String(binary % 1_000_000).padStart(6, '0')
}

function mergeCookies(existing: string, response: Response): string {
    const jar = new Map<string, string>()
    for (const part of existing.split(';')) {
        const trimmed = part.trim()
        if (!trimmed) continue
        const eq = trimmed.indexOf('=')
        if (eq > 0) jar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1))
    }
    const setCookies =
        typeof response.headers.getSetCookie === 'function'
            ? response.headers.getSetCookie()
            : [response.headers.get('set-cookie')].filter((v): v is string => Boolean(v))
    for (const raw of setCookies) {
        const pair = raw.split(';', 1)[0]?.trim()
        if (!pair) continue
        const eq = pair.indexOf('=')
        if (eq <= 0) continue
        const name = pair.slice(0, eq)
        const value = pair.slice(eq + 1)
        if (!value) jar.delete(name)
        else jar.set(name, value)
    }
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

describe('local account recovery command', () => {
    it('resets an existing Better Auth password and rejects its previous password', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-local-account-recovery-'))
        const databaseFilename = join(directory, 'postdot.sqlite')
        const originalPassword = 'original-password-123'
        const recoveredPassword = 'recovered-password-456'
        await writeMigratedSqliteDatabase(databaseFilename)
        const initialDatabase = createDatabase(databaseFilename)
        const auth = createAuth(initialDatabase, {
            baseURL,
            secret,
            access: createAccessStore(initialDatabase),
        })

        try {
            const signup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'recovery@postdot.local',
                        name: 'Recovery User',
                        password: originalPassword,
                    }),
                })
            )
            expect(signup.status).toBe(200)
        } finally {
            closeDatabase(initialDatabase)
        }

        const promptAnswers = [
            databaseFilename,
            'recovery@postdot.local',
            recoveredPassword,
            recoveredPassword,
        ]
        const prompt = async () => {
            const answer = promptAnswers.shift()
            if (answer === undefined) throw new Error('Unexpected additional recovery prompt')
            return answer
        }
        const log = spyOn(console, 'log').mockImplementation(() => undefined)

        try {
            await runLocalAccountPasswordRecovery(
                ['account', 'recover-password', '--database', databaseFilename],
                prompt
            )
            expect(promptAnswers).toHaveLength(0)
        } finally {
            log.mockRestore()
        }

        const recoveredDatabase = createDatabase(databaseFilename)
        try {
            await runMigrations(recoveredDatabase)
            const recoveredAuth = createAuth(recoveredDatabase, {
                baseURL,
                secret,
                access: createAccessStore(recoveredDatabase),
            })
            const oldPasswordResponse = await recoveredAuth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'recovery@postdot.local',
                        password: originalPassword,
                    }),
                })
            )
            const newPasswordResponse = await recoveredAuth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        email: 'recovery@postdot.local',
                        password: recoveredPassword,
                    }),
                })
            )

            expect(oldPasswordResponse.status).not.toBe(200)
            expect(newPasswordResponse.status).toBe(200)
        } finally {
            closeDatabase(recoveredDatabase)
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('stops before requesting credentials when the database confirmation is wrong', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-local-account-recovery-'))
        const databaseFilename = join(directory, 'postdot.sqlite')
        await writeMigratedSqliteDatabase(databaseFilename)
        const database = createDatabase(databaseFilename)
        closeDatabase(database)
        let promptCount = 0

        try {
            await expect(
                runLocalAccountPasswordRecovery(
                    ['account', 'recover-password', '--database', databaseFilename],
                    async () => {
                        promptCount += 1
                        return '/another/database.sqlite'
                    }
                )
            ).rejects.toThrow('confirmation did not match')
            expect(promptCount).toBe(1)
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('targets PostgreSQL by explicit URL and refuses before connecting without the database name', async () => {
        const prompt = async () => {
            throw new Error('The terminal must not be prompted for invalid arguments')
        }
        await expect(
            runLocalAccountPasswordRecovery(
                [
                    'account',
                    'recover-password',
                    '--database',
                    '/tmp/postdot.sqlite',
                    '--database-url',
                    'postgres://localhost/postdot',
                ],
                prompt
            )
        ).rejects.toThrow('exactly one explicit')
        await expect(
            runLocalAccountPasswordRecovery(
                ['account', 'recover-password', '--database-url', 'mysql://localhost/postdot'],
                prompt
            )
        ).rejects.toThrow('postgres:// or postgresql://')
        // An unreachable host proves no connection is attempted before confirmation.
        const asked: string[] = []
        await expect(
            runLocalAccountPasswordRecovery(
                [
                    'account',
                    'recover-password',
                    '--database-url',
                    'postgres://unreachable.invalid/postdot',
                ],
                async message => {
                    asked.push(message)
                    return 'another-database'
                }
            )
        ).rejects.toThrow('confirmation did not match')
        expect(asked).toHaveLength(1)
        expect(asked[0]).toContain('postdot on unreachable.invalid')
    })

    it('requires exactly one explicit database path and rejects unknown options', async () => {
        const prompt = async () => {
            throw new Error('The terminal must not be prompted for invalid arguments')
        }

        await expect(
            runLocalAccountPasswordRecovery(
                [
                    'account',
                    'recover-password',
                    '--database',
                    '/tmp/one.sqlite',
                    '--database',
                    '/tmp/two.sqlite',
                ],
                prompt
            )
        ).rejects.toThrow('exactly one explicit')
        await expect(
            runLocalAccountPasswordRecovery(
                [
                    'account',
                    'recover-password',
                    '--database',
                    '/tmp/postdot.sqlite',
                    '--password',
                    'unsafe',
                ],
                prompt
            )
        ).rejects.toThrow('Unknown account recovery option')
    })

    it('resets two-factor offline, removes backup codes and trusted devices, and writes an audit journal entry', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-two-factor-reset-'))
        const databaseFilename = join(directory, 'postdot.sqlite')
        const password = 'correct-horse-battery-staple'
        const email = 'locked-out@postdot.local'
        await writeMigratedSqliteDatabase(databaseFilename)
        const initialDatabase = createDatabase(databaseFilename)
        const access = createAccessStore(initialDatabase)
        const auth = createAuth(initialDatabase, { baseURL, secret, access })

        try {
            const signup = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-up/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ email, name: 'Locked Out', password }),
                })
            )
            expect(signup.status).toBe(200)
            let cookie = mergeCookies('', signup)

            const enable = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/enable`, {
                    method: 'POST',
                    headers: { ...headers, cookie },
                    body: JSON.stringify({ password }),
                })
            )
            expect(enable.status).toBe(200)
            const { totpURI } = (await enable.json()) as { totpURI: string }
            const totpSecret = new URL(totpURI).searchParams.get('secret')!

            const verify = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: { ...headers, cookie },
                    body: JSON.stringify({ code: generateTotp(totpSecret), trustDevice: true }),
                })
            )
            expect(verify.status).toBe(200)
            cookie = mergeCookies(cookie, verify)

            // Sign out and sign in with trustDevice so a trust-device verification row exists.
            await auth.handler(
                new Request(`${baseURL}/api/auth/sign-out`, {
                    method: 'POST',
                    headers: { ...headers, cookie },
                })
            )
            const challenge = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ email, password }),
                })
            )
            expect(challenge.status).toBe(200)
            expect(await challenge.json()).toMatchObject({ twoFactorRedirect: true })
            const challengeCookie = mergeCookies('', challenge)
            const trustSignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: { ...headers, cookie: challengeCookie },
                    body: JSON.stringify({ code: generateTotp(totpSecret), trustDevice: true }),
                })
            )
            expect(trustSignIn.status).toBe(200)
        } finally {
            closeDatabase(initialDatabase)
        }

        const log = spyOn(console, 'log').mockImplementation(() => undefined)
        let resetResult: Awaited<ReturnType<typeof runLocalAccountTwoFactorReset>>
        try {
            resetResult = await runLocalAccountTwoFactorReset(
                ['account', 'reset-two-factor', '--email', email, '--database', databaseFilename],
                async () => databaseFilename
            )
        } finally {
            log.mockRestore()
        }

        expect(resetResult.email).toBe(email)
        expect(resetResult.clearedTwoFactorCount).toBe(1)
        expect(resetResult.clearedTrustedDeviceCount).toBe(1)
        expect(resetResult.auditEventId).toBeTruthy()

        const recoveredDatabase = createDatabase(databaseFilename)
        try {
            await runMigrations(recoveredDatabase)
            const journal = createEventJournalStore(recoveredDatabase)
            const entries = await journal.readAllAfter({})
            const auditEntry = entries.find(entry => entry.id === resetResult.auditEventId)
            expect(auditEntry).toBeDefined()
            expect(auditEntry?.name).toBe('account.two_factor_reset')
            expect(auditEntry?.payload).toMatchObject({
                email,
                clearedTwoFactorCount: 1,
                clearedTrustedDeviceCount: 1,
                source: 'offline_cli',
            })

            // Sign-in with password now succeeds directly without a two-factor redirect.
            const recoveredAuth = createAuth(recoveredDatabase, {
                baseURL,
                secret,
                access: createAccessStore(recoveredDatabase),
            })
            const signInAfterReset = await recoveredAuth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({ email, password }),
                })
            )
            expect(signInAfterReset.status).toBe(200)
            const signInBody = (await signInAfterReset.json()) as {
                twoFactorRedirect?: boolean
                user?: { email: string }
            }
            expect(signInBody.twoFactorRedirect).toBeUndefined()
            expect(signInBody.user?.email).toBe(email)
        } finally {
            closeDatabase(recoveredDatabase)
            await rm(directory, { recursive: true, force: true })
        }
    })

    it('validates reset-two-factor arguments before prompting', async () => {
        const prompt = async () => {
            throw new Error('The terminal must not be prompted for invalid arguments')
        }
        await expect(
            runLocalAccountTwoFactorReset(
                ['account', 'reset-two-factor', '--database', '/tmp/postdot.sqlite'],
                prompt
            )
        ).rejects.toThrow('--email')
        await expect(
            runLocalAccountTwoFactorReset(
                ['account', 'reset-two-factor', '--email', 'person@example.com'],
                prompt
            )
        ).rejects.toThrow('exactly one explicit')
        await expect(
            runLocalAccountTwoFactorReset(
                [
                    'account',
                    'reset-two-factor',
                    '--email',
                    'person@example.com',
                    '--database',
                    '/tmp/postdot.sqlite',
                    '--unknown',
                    'x',
                ],
                prompt
            )
        ).rejects.toThrow('Unknown account recovery option')
    })
})
