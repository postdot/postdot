import { describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'

import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createAuth, postdotUserApiKeyConfigId } from './index'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'

const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(input: string): Buffer {
    const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '')
    let bits = 0
    let value = 0
    const bytes: number[] = []
    for (const ch of cleaned) {
        const index = base32Alphabet.indexOf(ch)
        if (index < 0) continue
        value = (value << 5) | index
        bits += 5
        if (bits >= 8) {
            bits -= 8
            bytes.push((value >>> bits) & 0xff)
        }
    }
    return Buffer.from(bytes)
}

function generateTotpCode(totpUri: string, nowMs = Date.now()): string {
    const url = new URL(totpUri)
    const rawSecret = url.searchParams.get('secret')
    if (!rawSecret) throw new Error(`Missing secret parameter in TOTP URI: ${totpUri}`)
    const key = decodeBase32(rawSecret)
    const counter = Math.floor(nowMs / 1000 / 30)
    const counterBuffer = Buffer.alloc(8)
    counterBuffer.writeBigUInt64BE(BigInt(counter))
    const digest = createHmac('sha1', key).update(counterBuffer).digest()
    const offset = digest[digest.length - 1]! & 0x0f
    const binary =
        ((digest[offset]! & 0x7f) << 24) |
        ((digest[offset + 1]! & 0xff) << 16) |
        ((digest[offset + 2]! & 0xff) << 8) |
        (digest[offset + 3]! & 0xff)
    return String(binary % 1_000_000).padStart(6, '0')
}

function collectCookies(response: Response, jar: Map<string, string>): string {
    const setCookies = response.headers.getSetCookie?.() ?? []
    for (const entry of setCookies) {
        const pair = entry.split(';', 1)[0]?.trim()
        if (!pair) continue
        const eq = pair.indexOf('=')
        if (eq <= 0) continue
        const name = pair.slice(0, eq)
        const value = pair.slice(eq + 1)
        if (value === '' || entry.toLowerCase().includes('max-age=0')) {
            jar.delete(name)
        } else {
            jar.set(name, value)
        }
    }
    return [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
}

async function createFixture() {
    const { database } = await openTestDatabase()
    const access = createAccessStore(database)
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
    })
    return { auth, access, database }
}

async function signUpOwner(auth: ReturnType<typeof createAuth>, email: string, password: string) {
    const jar = new Map<string, string>()
    const response = await auth.handler(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name: 'Two-Factor Owner', password }),
        })
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: { id: string; email: string } }
    const cookie = collectCookies(response, jar)
    return { user: body.user, jar, cookie }
}

describe('Two-factor authentication', () => {
    it('enables, verifies, encrypts secrets at rest, and requires a TOTP code on sign-in', async () => {
        const { auth, database } = await createFixture()
        const email = 'totp-owner@postdot.local'
        const password = 'correct-horse-battery-staple'

        try {
            const { user, jar } = await signUpOwner(auth, email, password)
            const cookieHeader = () =>
                [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')

            const enableResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/enable`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: cookieHeader(),
                    },
                    body: JSON.stringify({ password }),
                })
            )
            expect(enableResponse.status).toBe(200)
            const enabled = (await enableResponse.json()) as {
                method: string
                totpURI: string
                backupCodes: string[]
            }
            expect(enabled.method).toBe('totp')
            expect(enabled.backupCodes).toHaveLength(10)
            const parsedUri = new URL(enabled.totpURI)
            expect(parsedUri.protocol).toBe('otpauth:')
            expect(parsedUri.searchParams.get('issuer')).toBe('Postdot')
            const plaintextSecret = parsedUri.searchParams.get('secret')!
            expect(plaintextSecret.length).toBeGreaterThan(10)

            // Stored secret and backup codes must be encrypted at rest, never plaintext.
            const storedRow = await database.sql
                .statement<{
                    secret: string
                    backupCodes: string
                    verified: number
                }>(
                    'select secret, backup_codes as backupCodes, verified from two_factor where user_id = ?1'
                )
                .get(user.id)
            expect(storedRow).not.toBeNull()
            expect(storedRow!.secret).not.toContain(plaintextSecret)
            expect(storedRow!.backupCodes).not.toContain(enabled.backupCodes[0]!)
            expect(storedRow!.verified).toBe(0)

            // Before confirming the TOTP code, twoFactorEnabled stays false.
            const beforeVerify = await auth.api.getSession({
                headers: new Headers({ cookie: cookieHeader() }),
            })
            expect(
                (beforeVerify?.user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled
            ).toBe(false)

            // Confirm setup with a valid 6-digit TOTP code.
            const verifySetupResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: cookieHeader(),
                    },
                    body: JSON.stringify({ code: generateTotpCode(enabled.totpURI) }),
                })
            )
            expect(verifySetupResponse.status).toBe(200)
            collectCookies(verifySetupResponse, jar)

            const afterVerify = await auth.api.getSession({
                headers: new Headers({ cookie: cookieHeader() }),
            })
            expect(
                (afterVerify?.user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled
            ).toBe(true)

            // Fresh sign-in must pause for two-factor verification with no active session.
            const signInJar = new Map<string, string>()
            const signInCookie = () =>
                [...signInJar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')

            const passwordSignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({ email, password }),
                })
            )
            expect(passwordSignIn.status).toBe(200)
            collectCookies(passwordSignIn, signInJar)
            expect(await passwordSignIn.json()).toMatchObject({
                twoFactorRedirect: true,
                twoFactorMethods: ['totp'],
            })

            // No session yet until the code is verified.
            const pendingSession = await auth.api.getSession({
                headers: new Headers({ cookie: signInCookie() }),
            })
            expect(pendingSession).toBeNull()

            // Wrong code is rejected.
            const wrongCodeResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: signInCookie(),
                    },
                    body: JSON.stringify({ code: '000000' }),
                })
            )
            expect(wrongCodeResponse.status).toBe(401)

            // A cookie without an origin is refused before its code is read: the phone app names one.
            const phoneResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: signInCookie() },
                    body: JSON.stringify({ code: '000000' }),
                })
            )
            expect(phoneResponse.status).toBe(403)

            // Valid code completes sign-in and trusts the device when requested.
            const completeSignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: signInCookie(),
                    },
                    body: JSON.stringify({
                        code: generateTotpCode(enabled.totpURI),
                        trustDevice: true,
                    }),
                })
            )
            expect(completeSignIn.status).toBe(200)
            collectCookies(completeSignIn, signInJar)

            const activeSession = await auth.api.getSession({
                headers: new Headers({ cookie: signInCookie() }),
            })
            expect(activeSession?.user.id).toBe(user.id)

            // Next sign-in carrying the trust-device cookie skips the 2FA challenge.
            const trustedSignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: signInCookie(),
                    },
                    body: JSON.stringify({ email, password }),
                })
            )
            expect(trustedSignIn.status).toBe(200)
            const trustedBody = (await trustedSignIn.json()) as {
                twoFactorRedirect?: boolean
                user?: { id: string }
            }
            expect(trustedBody.twoFactorRedirect).toBeUndefined()
            expect(trustedBody.user?.id).toBe(user.id)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('consumes a backup code once, supports regeneration, disables cleanly, and leaves API keys working', async () => {
        const { auth, database } = await createFixture()
        const email = 'backup-owner@postdot.local'
        const password = 'correct-horse-battery-staple'

        try {
            const { user, jar } = await signUpOwner(auth, email, password)
            const cookieHeader = () =>
                [...jar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')

            // Create a personal API key before enabling two-factor.
            const createdKey = await auth.api.createApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    name: 'Automation key',
                    userId: user.id,
                },
            })

            const enableResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/enable`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: cookieHeader(),
                    },
                    body: JSON.stringify({ password }),
                })
            )
            expect(enableResponse.status).toBe(200)
            const enabled = (await enableResponse.json()) as {
                totpURI: string
                backupCodes: string[]
            }

            const confirmResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: cookieHeader(),
                    },
                    body: JSON.stringify({ code: generateTotpCode(enabled.totpURI) }),
                })
            )
            expect(confirmResponse.status).toBe(200)
            collectCookies(confirmResponse, jar)

            // API keys keep working unchanged when the owner has two-factor on.
            const verifiedKey = await auth.api.verifyApiKey({
                body: {
                    configId: postdotUserApiKeyConfigId,
                    key: createdKey.key,
                },
            })
            expect(verifiedKey.valid).toBe(true)
            expect(verifiedKey.key?.referenceId).toBe(user.id)

            // Sign in using the first backup code.
            const backupJar = new Map<string, string>()
            const backupCookie = () =>
                [...backupJar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')

            const firstSignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({ email, password }),
                })
            )
            expect(firstSignIn.status).toBe(200)
            collectCookies(firstSignIn, backupJar)

            const usedCode = enabled.backupCodes[0]!
            const verifyBackup = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-backup-code`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: backupCookie(),
                    },
                    body: JSON.stringify({ code: usedCode }),
                })
            )
            expect(verifyBackup.status).toBe(200)
            collectCookies(verifyBackup, backupJar)
            const backupSession = await auth.api.getSession({
                headers: new Headers({ cookie: backupCookie() }),
            })
            expect(backupSession?.user.id).toBe(user.id)

            // Reusing the same backup code on a new sign-in must fail.
            const replayJar = new Map<string, string>()
            const replayCookie = () =>
                [...replayJar.entries()].map(([name, value]) => `${name}=${value}`).join('; ')
            const replaySignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({ email, password }),
                })
            )
            collectCookies(replaySignIn, replayJar)
            const replayBackup = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/verify-backup-code`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: replayCookie(),
                    },
                    body: JSON.stringify({ code: usedCode }),
                })
            )
            expect(replayBackup.status).toBe(401)

            // Regenerate backup codes returns 10 new codes.
            const regenerated = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/generate-backup-codes`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: cookieHeader(),
                    },
                    body: JSON.stringify({ password }),
                })
            )
            expect(regenerated.status).toBe(200)
            const regeneratedBody = (await regenerated.json()) as {
                status: boolean
                backupCodes: string[]
            }
            expect(regeneratedBody.status).toBe(true)
            expect(regeneratedBody.backupCodes).toHaveLength(10)
            expect(regeneratedBody.backupCodes).not.toEqual(enabled.backupCodes)

            // Seed a trusted device from another browser before disabling two-factor.
            const otherDeviceId = 'trust-device-other-browser-123'
            await database.sql
                .statement<void, [string, string, string, number, number, number]>(
                    'insert into verification (id, identifier, value, expires_at, created_at, updated_at) values (?1, ?2, ?3, ?4, ?5, ?6)'
                )
                .run(
                    'ver-other-device',
                    otherDeviceId,
                    user.id,
                    Date.now() + 30 * 24 * 60 * 60 * 1000,
                    Date.now(),
                    Date.now()
                )

            // Disable two-factor with password removes the two_factor row, clears all trusted
            // devices for this account, and allows plain sign-in.
            const disableResponse = await auth.handler(
                new Request(`${baseURL}/api/auth/two-factor/disable`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: cookieHeader(),
                    },
                    body: JSON.stringify({ password }),
                })
            )
            expect(disableResponse.status).toBe(200)
            collectCookies(disableResponse, jar)

            const remainingRow = await database.sql
                .statement('select id from two_factor where user_id = ?1')
                .get(user.id)
            expect(remainingRow).toBeNull()

            const remainingTrustedDevices = await database.sql
                .statement<{ id: string }, [string]>(
                    "select id from verification where identifier like 'trust-device-%' and value = ?1"
                )
                .all(user.id)
            expect(remainingTrustedDevices).toHaveLength(0)

            const plainSignIn = await auth.handler(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({ email, password }),
                })
            )
            expect(plainSignIn.status).toBe(200)
            const plainBody = (await plainSignIn.json()) as {
                twoFactorRedirect?: boolean
                user?: { id: string }
            }
            expect(plainBody.twoFactorRedirect).toBeUndefined()
            expect(plainBody.user?.id).toBe(user.id)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
