import { spawn } from 'node:child_process'
import { closeSync, openSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
    clearCredential,
    configurationDirectory,
    loadStoredCredential,
    normalizeOrigin,
    resolveConnection,
    saveOAuthCredential,
    type ConfigurationOptions,
} from './configuration'
import { CliError } from './errors'

export const oauthCliClientId = 'postdot-cli'
const deviceScope = 'project:read publication:manage offline_access'
const defaultRequestTimeoutMs = 30_000

export interface OAuthTokenSet {
    readonly accessToken: string
    readonly refreshToken: string
    readonly expiresAt: number
}

interface DeviceAuthorization {
    readonly deviceCode: string
    readonly userCode: string
    readonly verificationUri: string
    readonly expiresInSeconds: number
    readonly intervalSeconds: number
}

interface OAuthEndpoints {
    readonly deviceAuthorizationEndpoint: string
    readonly tokenEndpoint: string
    readonly revocationEndpoint: string
}

export interface DeviceLoginDependencies {
    readonly fetchFn?: typeof fetch
    readonly sleep?: (milliseconds: number) => Promise<void>
    readonly now?: () => number
    readonly openBrowser?: (url: string) => void
    readonly write?: (line: string) => void
    readonly timeoutMs?: number
}

function recordOf(value: unknown): Record<string, unknown> | null {
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

async function readJsonResponse(
    fetchFn: typeof fetch,
    url: string,
    init: RequestInit,
    timeoutMs: number
): Promise<{ readonly status: number; readonly body: Record<string, unknown> | null }> {
    const response = await fetchFn(url, {
        ...init,
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
    })
    const parsed: unknown = await response.json().catch(() => null)
    return { status: response.status, body: recordOf(parsed) }
}

function endpointFor(
    origin: string,
    candidate: unknown,
    fallbackPath: string,
    label: string
): string {
    if (typeof candidate !== 'string' || candidate.length === 0) return `${origin}${fallbackPath}`
    const url = new URL(candidate, origin)
    if (url.origin !== origin) {
        throw new CliError(
            `The server advertised a ${label} endpoint on another origin. Refusing to follow it.`,
            'oauth_discovery_untrusted',
            2
        )
    }
    return url.href
}

async function discoverEndpoints(
    origin: string,
    fetchFn: typeof fetch,
    timeoutMs: number
): Promise<OAuthEndpoints> {
    let metadata: Record<string, unknown> | null = null
    try {
        const discovered = await readJsonResponse(
            fetchFn,
            `${origin}/.well-known/oauth-authorization-server`,
            { method: 'GET', headers: { accept: 'application/json' } },
            timeoutMs
        )
        metadata = discovered.status >= 200 && discovered.status < 300 ? discovered.body : null
    } catch {
        metadata = null
    }
    return {
        deviceAuthorizationEndpoint: endpointFor(
            origin,
            metadata?.device_authorization_endpoint,
            '/oauth/device/code',
            'device authorization'
        ),
        tokenEndpoint: endpointFor(origin, metadata?.token_endpoint, '/oauth/token', 'token'),
        revocationEndpoint: endpointFor(
            origin,
            metadata?.revocation_endpoint,
            '/oauth/revoke',
            'revocation'
        ),
    }
}

function formBody(fields: Record<string, string>): string {
    return new URLSearchParams(fields).toString()
}

function tokenSetFrom(
    body: Record<string, unknown>,
    fallbackRefreshToken: string,
    nowMs: number
): OAuthTokenSet {
    const accessToken = body.access_token
    const expiresIn = body.expires_in
    if (typeof accessToken !== 'string' || accessToken.length === 0) {
        throw new CliError(
            'The server response did not include an access token.',
            'oauth_token_invalid',
            3
        )
    }
    if (typeof expiresIn !== 'number' || !Number.isFinite(expiresIn) || expiresIn <= 0) {
        throw new CliError(
            'The server response did not include a token lifetime.',
            'oauth_token_invalid',
            3
        )
    }
    return {
        accessToken,
        refreshToken:
            typeof body.refresh_token === 'string' && body.refresh_token.length > 0
                ? body.refresh_token
                : fallbackRefreshToken,
        expiresAt: nowMs + expiresIn * 1_000,
    }
}

function openBrowserDefault(url: string): void {
    try {
        if (process.platform === 'win32') {
            const child = spawn('cmd', ['/c', 'start', '', url], {
                detached: true,
                stdio: 'ignore',
                windowsVerbatimArguments: true,
            })
            child.unref()
            return
        }
        const command = process.platform === 'darwin' ? 'open' : 'xdg-open'
        const child = spawn(command, [url], { detached: true, stdio: 'ignore' })
        child.on('error', () => undefined)
        child.unref()
    } catch {
        // Opening the browser is a convenience. The printed URL always works.
    }
}

/**
 * Runs the OAuth device authorization flow (RFC 8628) against one installation:
 * discover endpoints, request a code, show it, then poll until the person
 * approves in Studio. Returns the token set without persisting it.
 */
export async function runDeviceLogin(
    originInput: string,
    dependencies: DeviceLoginDependencies = {}
): Promise<OAuthTokenSet> {
    const origin = normalizeOrigin(originInput)
    const fetchFn = dependencies.fetchFn ?? fetch
    const sleep =
        dependencies.sleep ??
        ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
    const now = dependencies.now ?? Date.now
    const timeoutMs = dependencies.timeoutMs ?? defaultRequestTimeoutMs
    const write = dependencies.write ?? (() => undefined)

    const endpoints = await discoverEndpoints(origin, fetchFn, timeoutMs)
    const deviceResponse = await readJsonResponse(
        fetchFn,
        endpoints.deviceAuthorizationEndpoint,
        {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: formBody({ client_id: oauthCliClientId, scope: deviceScope }),
        },
        timeoutMs
    ).catch(() => null)
    const deviceBody: Record<string, unknown> | null = deviceResponse?.body ?? null
    if (
        deviceResponse === null ||
        deviceResponse.status < 200 ||
        deviceResponse.status >= 300 ||
        deviceBody === null ||
        typeof deviceBody.device_code !== 'string' ||
        typeof deviceBody.user_code !== 'string' ||
        typeof deviceBody.verification_uri !== 'string'
    ) {
        const description =
            typeof deviceBody?.error_description === 'string'
                ? deviceBody.error_description
                : 'The server did not start a device sign-in.'
        throw new CliError(description, 'oauth_device_failed', 3)
    }
    const device: DeviceAuthorization = {
        deviceCode: deviceBody.device_code,
        userCode: deviceBody.user_code,
        verificationUri:
            typeof deviceBody.verification_uri_complete === 'string' &&
            deviceBody.verification_uri_complete.length > 0
                ? deviceBody.verification_uri_complete
                : deviceBody.verification_uri,
        expiresInSeconds:
            typeof deviceBody.expires_in === 'number' && deviceBody.expires_in > 0
                ? deviceBody.expires_in
                : 600,
        intervalSeconds:
            typeof deviceBody.interval === 'number' && deviceBody.interval > 0
                ? deviceBody.interval
                : 5,
    }

    write(`Approve this sign-in in your browser: ${device.verificationUri}`)
    write(`Enter this code: ${device.userCode}`)
    ;(dependencies.openBrowser ?? openBrowserDefault)(device.verificationUri)

    const deadline = now() + device.expiresInSeconds * 1_000
    let intervalMs = Math.max(1_000, device.intervalSeconds * 1_000)
    for (;;) {
        const polled = await readJsonResponse(
            fetchFn,
            endpoints.tokenEndpoint,
            {
                method: 'POST',
                headers: { 'content-type': 'application/x-www-form-urlencoded' },
                body: formBody({
                    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
                    device_code: device.deviceCode,
                    client_id: oauthCliClientId,
                }),
            },
            timeoutMs
        ).catch(() => null)
        if (
            polled !== null &&
            polled.status >= 200 &&
            polled.status < 300 &&
            polled.body !== null
        ) {
            return tokenSetFrom(polled.body, '', now())
        }
        const error = typeof polled?.body?.error === 'string' ? polled.body.error : null
        if (error === 'authorization_pending') {
            if (now() >= deadline) break
            await sleep(intervalMs)
            continue
        }
        if (error === 'slow_down') {
            intervalMs += 5_000
            if (now() >= deadline) break
            await sleep(intervalMs)
            continue
        }
        if (error === 'access_denied') {
            throw new CliError('The sign-in was denied in the browser.', 'oauth_access_denied', 3)
        }
        if (error === 'expired_token') {
            throw new CliError(
                'The sign-in code expired. Run login again.',
                'oauth_code_expired',
                3
            )
        }
        if (now() >= deadline) break
        const description =
            typeof polled?.body?.error_description === 'string'
                ? polled.body.error_description
                : 'The sign-in did not complete.'
        throw new CliError(description, 'oauth_device_failed', 3)
    }
    throw new CliError('The sign-in code expired. Run login again.', 'oauth_code_expired', 3)
}

/** Exchanges a refresh token for a rotated pair at the installation itself. */
export async function refreshAccessToken(
    originInput: string,
    refreshToken: string,
    dependencies: Pick<DeviceLoginDependencies, 'fetchFn' | 'timeoutMs' | 'now'> = {}
): Promise<OAuthTokenSet> {
    const origin = normalizeOrigin(originInput)
    const fetchFn = dependencies.fetchFn ?? fetch
    const timeoutMs = dependencies.timeoutMs ?? defaultRequestTimeoutMs
    const endpoints = await discoverEndpoints(origin, fetchFn, timeoutMs)
    const response = await readJsonResponse(
        fetchFn,
        endpoints.tokenEndpoint,
        {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: formBody({
                grant_type: 'refresh_token',
                refresh_token: refreshToken,
                client_id: oauthCliClientId,
            }),
        },
        timeoutMs
    ).catch(() => null)
    if (
        response === null ||
        response.status < 200 ||
        response.status >= 300 ||
        response.body === null
    ) {
        // A server response means explicit rejection (clear the credential);
        // no response means a network problem (keep it for the next attempt).
        if (response !== null && response.status >= 400) {
            const description =
                typeof response.body?.error_description === 'string'
                    ? response.body.error_description
                    : 'The server rejected the saved sign-in.'
            throw new CliError(description, 'oauth_refresh_rejected', 3)
        }
        throw new CliError(
            'Refreshing the sign-in failed. Run login again.',
            'oauth_refresh_failed',
            3
        )
    }
    return tokenSetFrom(response.body, refreshToken, (dependencies.now ?? Date.now)())
}

/** Best-effort server-side revocation; false means the local sign-in still clears. */
export async function revokeOAuthToken(
    originInput: string,
    token: string,
    dependencies: Pick<DeviceLoginDependencies, 'fetchFn' | 'timeoutMs'> = {}
): Promise<boolean> {
    try {
        const origin = normalizeOrigin(originInput)
        const fetchFn = dependencies.fetchFn ?? fetch
        const timeoutMs = dependencies.timeoutMs ?? defaultRequestTimeoutMs
        const endpoints = await discoverEndpoints(origin, fetchFn, timeoutMs)
        const response = await fetchFn(endpoints.revocationEndpoint, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: formBody({ token, client_id: oauthCliClientId }),
            signal: AbortSignal.timeout(timeoutMs),
            redirect: 'error',
        })
        return response.status >= 200 && response.status < 300
    } catch {
        return false
    }
}

const refreshSkewMs = 60_000

/**
 * Refreshes the selected profile credential when it is an OAuth credential
 * near expiry. API key credentials and environment tokens never change here.
 * Called from the program pre-action hook for ordinary commands.
 */
const refreshLockName = 'oauth-refresh.lock'
const refreshLockStaleMs = 30_000

function tryAcquireRefreshLock(directory: string, nowMs: number): number | null {
    const path = join(directory, refreshLockName)
    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            return openSync(path, 'wx', 0o600)
        } catch {
            try {
                if (nowMs - statSync(path).mtimeMs > refreshLockStaleMs) {
                    unlinkSync(path)
                    continue
                }
            } catch {
                return null
            }
            return null
        }
    }
    return null
}

function releaseRefreshLock(directory: string, fd: number): void {
    try {
        closeSync(fd)
    } catch {
        // The lock file removal below still runs.
    }
    try {
        unlinkSync(join(directory, refreshLockName))
    } catch {
        // Already gone.
    }
}

export async function refreshProfileCredentialIfExpired(
    options: ConfigurationOptions & { readonly timeoutMs?: number },
    dependencies: Pick<DeviceLoginDependencies, 'fetchFn' | 'now' | 'sleep'> = {}
): Promise<boolean> {
    let settings: ReturnType<typeof resolveConnection>
    try {
        settings = resolveConnection(options)
    } catch {
        return false
    }
    if (settings.credentialSource !== 'profile' || settings.profile === undefined) return false
    const profileName = settings.profile
    const now = dependencies.now ?? Date.now
    const sleep =
        dependencies.sleep ??
        ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)))
    const isStale = (expiresAt: number | undefined) =>
        expiresAt !== undefined && expiresAt <= now() + refreshSkewMs

    const initial = loadStoredCredential(options, profileName)
    if (
        initial === undefined ||
        initial.refreshToken === undefined ||
        !isStale(initial.expiresAt)
    ) {
        return false
    }

    // One refresher at a time: parallel CLI processes racing the rotation
    // would look like refresh-token reuse and revoke the grant.
    const directory = configurationDirectory(options)
    const lockFd = tryAcquireRefreshLock(directory, now())
    if (lockFd === null) {
        for (let attempt = 0; attempt < 8; attempt += 1) {
            const current = loadStoredCredential(options, profileName)
            if (current !== undefined && !isStale(current.expiresAt)) return false
            await sleep(250)
        }
        return false
    }
    try {
        const credential = loadStoredCredential(options, profileName)
        if (
            credential === undefined ||
            credential.refreshToken === undefined ||
            !isStale(credential.expiresAt)
        ) {
            return false
        }
        let tokens: OAuthTokenSet
        try {
            tokens = await refreshAccessToken(settings.origin, credential.refreshToken, {
                fetchFn: dependencies.fetchFn,
                timeoutMs: options.timeoutMs,
                now,
            })
        } catch (error) {
            if (error instanceof CliError && error.code === 'oauth_refresh_rejected') {
                clearCredential(options)
                throw new CliError(
                    'Your saved sign-in was rejected by the server and removed. Run postdot login to sign in again.',
                    'oauth_refresh_rejected',
                    3
                )
            }
            throw error
        }
        saveOAuthCredential(options, { name: profileName, origin: settings.origin }, tokens)
        return true
    } finally {
        releaseRefreshLock(directory, lockFd)
    }
}
