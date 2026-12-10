// cspell:ignore EFGH
import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { addProfile, loadStoredCredential, saveOAuthCredential } from './configuration'
import type { CliError } from './errors'
import {
    oauthCliClientId,
    refreshAccessToken,
    refreshProfileCredentialIfExpired,
    revokeOAuthToken,
    runDeviceLogin,
} from './oauth-login'

const origin = 'https://postdot.example'

async function isolated(run: (options: { configDir: string }) => Promise<void>) {
    const configDir = mkdtempSync(join(tmpdir(), 'postdot-cli-oauth-'))
    const keys = ['POSTDOT_PROFILE', 'POSTDOT_URL', 'POSTDOT_API_KEY', 'POSTDOT_PROJECT']
    const saved = keys.map(key => [key, process.env[key]] as const)
    for (const key of keys) delete process.env[key]
    try {
        await run({ configDir })
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key]
            else process.env[key] = value
        }
        rmSync(configDir, { recursive: true, force: true })
    }
}

interface StubState {
    polls: number
    mode: 'approve-after-pending' | 'deny' | 'refresh-rejected'
    deviceForm: URLSearchParams | null
    refreshForm: URLSearchParams | null
    revokeForm: URLSearchParams | null
}

function stubFetch(state: StubState): typeof fetch {
    return (async (input: string | URL | Request, init?: RequestInit) => {
        const url =
            typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
        const body = new URLSearchParams(typeof init?.body === 'string' ? init.body : '')
        const json = (status: number, value: unknown) =>
            new Response(JSON.stringify(value), {
                status,
                headers: { 'content-type': 'application/json' },
            })
        if (url === `${origin}/.well-known/oauth-authorization-server`) {
            return json(200, {
                device_authorization_endpoint: `${origin}/oauth/device/code`,
                token_endpoint: `${origin}/oauth/token`,
                revocation_endpoint: `${origin}/oauth/revoke`,
            })
        }
        if (url === `${origin}/oauth/device/code`) {
            state.deviceForm = body
            return json(200, {
                device_code: 'device-1',
                user_code: 'ABCD-EFGH',
                verification_uri: `${origin}/oauth/device`,
                verification_uri_complete: `${origin}/oauth/device?user_code=ABCD-EFGH`,
                expires_in: 600,
                interval: 1,
            })
        }
        if (url === `${origin}/oauth/token`) {
            if (body.get('grant_type') === 'refresh_token') {
                state.refreshForm = body
                if (state.mode === 'refresh-rejected') {
                    return json(400, {
                        error: 'invalid_grant',
                        error_description: 'Refresh token reused',
                    })
                }
                return json(200, {
                    access_token: 'access-2',
                    refresh_token: 'refresh-2',
                    expires_in: 3600,
                    token_type: 'Bearer',
                })
            }
            state.polls += 1
            if (state.mode === 'deny') {
                return json(400, { error: 'access_denied', error_description: 'Denied' })
            }
            if (state.polls === 1) {
                return json(400, { error: 'authorization_pending' })
            }
            return json(200, {
                access_token: 'access-1',
                refresh_token: 'refresh-1',
                expires_in: 3600,
                token_type: 'Bearer',
            })
        }
        if (url === `${origin}/oauth/revoke`) {
            state.revokeForm = body
            return new Response(null, { status: 200 })
        }
        return json(404, { error: 'not_found' })
    }) as typeof fetch
}

const instantSleep = async () => undefined

test('device login shows the code, opens the browser, polls, and stores tokens with owner-only permissions', () =>
    isolated(async options => {
        const state: StubState = {
            polls: 0,
            mode: 'approve-after-pending',
            deviceForm: null,
            refreshForm: null,
            revokeForm: null,
        }
        const lines: string[] = []
        const opened: string[] = []
        const fixedNow = 1_800_000_000_000
        const tokens = await runDeviceLogin(origin, {
            fetchFn: stubFetch(state),
            sleep: instantSleep,
            now: () => fixedNow,
            openBrowser: url => opened.push(url),
            write: line => lines.push(line),
        })
        expect(tokens).toEqual({
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: fixedNow + 3_600_000,
        })
        expect(state.deviceForm?.get('client_id')).toBe(oauthCliClientId)
        expect(state.deviceForm?.get('scope')).toContain('offline_access')
        expect(lines.join('\n')).toContain('ABCD-EFGH')
        expect(opened).toEqual([`${origin}/oauth/device?user_code=ABCD-EFGH`])

        const profile = addProfile(options, { name: 'default', origin }).profiles[0]!
        saveOAuthCredential(options, profile, tokens)
        expect(loadStoredCredential(options, 'default')).toEqual({
            token: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: fixedNow + 3_600_000,
        })
        expect(statSync(join(options.configDir, 'credentials.json')).mode & 0o777).toBe(0o600)
    }))

test('device login surfaces denial and stores nothing', () =>
    isolated(async options => {
        const state: StubState = {
            polls: 0,
            mode: 'deny',
            deviceForm: null,
            refreshForm: null,
            revokeForm: null,
        }
        addProfile(options, { name: 'default', origin })
        await expect(
            runDeviceLogin(origin, {
                fetchFn: stubFetch(state),
                sleep: instantSleep,
                now: () => 1_800_000_000_000,
            })
        ).rejects.toMatchObject({ code: 'oauth_access_denied' } satisfies Partial<CliError>)
        expect(loadStoredCredential(options, 'default')).toBeUndefined()
    }))

test('an expired OAuth credential refreshes once and persists the rotated pair', () =>
    isolated(async options => {
        const state: StubState = {
            polls: 0,
            mode: 'approve-after-pending',
            deviceForm: null,
            refreshForm: null,
            revokeForm: null,
        }
        const fixedNow = 1_800_000_000_000
        const profile = addProfile(options, { name: 'default', origin }).profiles[0]!
        saveOAuthCredential(options, profile, {
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: fixedNow - 1_000,
        })
        const refreshed = await refreshProfileCredentialIfExpired(options, {
            fetchFn: stubFetch(state),
            now: () => fixedNow,
        })
        expect(refreshed).toBe(true)
        expect(state.refreshForm?.get('refresh_token')).toBe('refresh-1')
        expect(loadStoredCredential(options, 'default')).toEqual({
            token: 'access-2',
            refreshToken: 'refresh-2',
            expiresAt: fixedNow + 3_600_000,
        })
        expect(existsSync(join(options.configDir, 'oauth-refresh.lock'))).toBe(false)
    }))

test('a rejected refresh clears the credential and tells the user to log in again', () =>
    isolated(async options => {
        const state: StubState = {
            polls: 0,
            mode: 'refresh-rejected',
            deviceForm: null,
            refreshForm: null,
            revokeForm: null,
        }
        const fixedNow = 1_800_000_000_000
        const profile = addProfile(options, { name: 'default', origin }).profiles[0]!
        saveOAuthCredential(options, profile, {
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: fixedNow - 1_000,
        })
        let caught: unknown
        try {
            await refreshProfileCredentialIfExpired(options, {
                fetchFn: stubFetch(state),
                now: () => fixedNow,
                sleep: instantSleep,
            })
        } catch (error) {
            caught = error
        }
        expect(caught).toMatchObject({ code: 'oauth_refresh_rejected' })
        expect((caught as Error).message).toContain('postdot login')
        expect(loadStoredCredential(options, 'default')).toBeUndefined()
        expect(existsSync(join(options.configDir, 'oauth-refresh.lock'))).toBe(false)
    }))

test('a held refresh lock skips the refresh without touching the credential', () =>
    isolated(async options => {
        const state: StubState = {
            polls: 0,
            mode: 'approve-after-pending',
            deviceForm: null,
            refreshForm: null,
            revokeForm: null,
        }
        const fixedNow = Date.now()
        const profile = addProfile(options, { name: 'default', origin }).profiles[0]!
        saveOAuthCredential(options, profile, {
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: fixedNow - 1_000,
        })
        writeFileSync(join(options.configDir, 'oauth-refresh.lock'), '', { mode: 0o600 })
        const refreshed = await refreshProfileCredentialIfExpired(options, {
            fetchFn: stubFetch(state),
            now: () => fixedNow,
            sleep: instantSleep,
        })
        expect(refreshed).toBe(false)
        expect(state.refreshForm).toBeNull()
        expect(loadStoredCredential(options, 'default')?.token).toBe('access-1')
    }))

test('a fresh OAuth credential is left alone', () =>
    isolated(async options => {
        const state: StubState = {
            polls: 0,
            mode: 'approve-after-pending',
            deviceForm: null,
            refreshForm: null,
            revokeForm: null,
        }
        const fixedNow = 1_800_000_000_000
        const profile = addProfile(options, { name: 'default', origin }).profiles[0]!
        saveOAuthCredential(options, profile, {
            accessToken: 'access-1',
            refreshToken: 'refresh-1',
            expiresAt: fixedNow + 3_600_000,
        })
        expect(
            await refreshProfileCredentialIfExpired(options, {
                fetchFn: stubFetch(state),
                now: () => fixedNow,
            })
        ).toBe(false)
        expect(state.refreshForm).toBeNull()
    }))

test('refresh and revoke call the installation endpoints with the CLI client', async () => {
    const state: StubState = {
        polls: 0,
        mode: 'approve-after-pending',
        deviceForm: null,
        refreshForm: null,
        revokeForm: null,
    }
    const fetchFn = stubFetch(state)
    const tokens = await refreshAccessToken(origin, 'refresh-1', {
        fetchFn,
        now: () => 1_800_000_000_000,
    })
    expect(tokens.refreshToken).toBe('refresh-2')
    expect(await revokeOAuthToken(origin, 'refresh-2', { fetchFn })).toBe(true)
    expect(state.revokeForm?.get('token')).toBe('refresh-2')
    expect(state.revokeForm?.get('client_id')).toBe(oauthCliClientId)
})
