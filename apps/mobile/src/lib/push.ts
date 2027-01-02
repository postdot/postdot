import {
    decryptPushNotification,
    generatePushDeviceKeys,
    parseStoredPushDeviceKeys,
    type PushNotificationPlaintext,
    type StoredPushDeviceKeys,
} from './push-crypto'
import type { NativePushBridge } from './push-native'
import type { KeyValueStorage } from './storage'

/**
 * Mobile push registration and notification handling (ADR-115).
 *
 * Behind configuration on purpose: real device tokens need the Firebase
 * project (Android) and Apple push credentials (iOS), which the owner
 * provisions later. Without `EXPO_PUBLIC_PUSH_ENABLED=true` and a token
 * provider from the native build, every entry point here is a no-op and
 * the app runs exactly as before.
 */

export const pushDeviceKeysStorageKey = 'postdot.push.deviceKeys'
export const pushDeviceIdStorageKey = 'postdot.push.deviceId'
export const pendingPushDeregistrationKey = 'postdot.push.pendingDeregisterId'

export type PushPlatform = 'android' | 'ios'

export interface PushToken {
    readonly token: string
    readonly platform: PushPlatform
}

/** Supplies the FCM/APNs device token from the native build, or null when not provisioned. */
export type PushTokenProvider = () => Promise<PushToken | null>

export interface RegisterPushDeviceRequest {
    readonly platform: PushPlatform
    readonly deviceToken: string
    readonly publicKey: string
}

export type RegisterPushDeviceFn = (input: RegisterPushDeviceRequest) => Promise<unknown>

export type PushRegistrationResult =
    | { readonly status: 'registered'; readonly keys: StoredPushDeviceKeys }
    | { readonly status: 'skipped' }
    | { readonly status: 'failed'; readonly error: unknown }

export function isPushRegistrationEnabled(
    // Written out in full: a build puts the value in place of these words, and leaves
    // `process.env` itself empty.
    env: Readonly<Record<string, string | undefined>> = {
        EXPO_PUBLIC_PUSH_ENABLED: process.env.EXPO_PUBLIC_PUSH_ENABLED,
    }
): boolean {
    return env.EXPO_PUBLIC_PUSH_ENABLED === 'true'
}

/**
 * Token provider for builds without Firebase/APNs files: always null, so
 * registration skips cleanly. The native dev build replaces this once the
 * owner provisions the projects (see `apps/mobile/native/README.md`).
 */
export const unconfiguredPushTokenProvider: PushTokenProvider = async () => null

/** EC private scalar (`d`) from a stored JWK, for the Android Keystore copy. */
export function privateScalarFromStoredKeys(keys: StoredPushDeviceKeys): string {
    const parsed = JSON.parse(keys.privateKeyJwk) as { readonly d?: unknown }
    if (typeof parsed.d !== 'string' || parsed.d.length === 0) {
        throw new Error('invalid stored push private key')
    }
    return parsed.d
}

export async function ensurePushDeviceKeys(
    storage: KeyValueStorage,
    bridge?: NativePushBridge | null
): Promise<StoredPushDeviceKeys> {
    const stored = parseStoredPushDeviceKeys(await storage.getItem(pushDeviceKeysStorageKey))
    const keys = stored ?? (await (bridge?.generateDeviceKeys?.() ?? generatePushDeviceKeys()))
    if (stored === null) {
        await storage.setItem(pushDeviceKeysStorageKey, JSON.stringify(keys))
    }
    // Mirror the key where the asleep-state handler reads it without JS:
    // Android EncryptedSharedPreferences (iOS uses the SecureStore shared
    // access group above, so the bridge is a no-op there). Best effort:
    // foreground decryption keeps working from SecureStore either way.
    if (bridge != null) {
        try {
            await bridge.storeDeviceKeys({
                privateScalarBase64Url: privateScalarFromStoredKeys(keys),
                publicSpkiBase64Url: keys.publicKey,
            })
        } catch {
            // The native copy retries on the next registration sync.
        }
    }
    return keys
}

export async function registerPushDeviceWithServer(input: {
    readonly storage: KeyValueStorage
    readonly getToken: PushTokenProvider
    readonly register: RegisterPushDeviceFn
    readonly bridge?: NativePushBridge | null
}): Promise<PushRegistrationResult> {
    const keys = await ensurePushDeviceKeys(input.storage, input.bridge ?? null)
    const token = await input.getToken()
    if (token === null || token.token.trim().length === 0) return { status: 'skipped' }
    const registered = await input.register({
        platform: token.platform,
        deviceToken: token.token,
        publicKey: keys.publicKey,
    })
    // Remember the server device id so sign-out can delete this device.
    if (typeof registered === 'object' && registered !== null) {
        const id = (registered as { readonly id?: unknown }).id
        if (typeof id === 'string' && id.length > 0) {
            await input.storage.setItem(pushDeviceIdStorageKey, id)
        }
    }
    return { status: 'registered', keys }
}

/**
 * Sign-out cleanup (review Medium 6): deletes this device on the server
 * and erases the local keys (SecureStore and the native copy). Never
 * throws: a failed server delete still erases locally, and the orphaned
 * row is dropped by the server-side device cap.
 */
export async function removePushDeviceOnSignOut(input: {
    readonly storage: KeyValueStorage
    readonly remove: (deviceId: string) => Promise<unknown>
    readonly bridge?: NativePushBridge | null
}): Promise<{ readonly removed: boolean }> {
    let removed = false
    try {
        const deviceId = await input.storage.getItem(pushDeviceIdStorageKey)
        if (deviceId !== null && deviceId.length > 0) {
            await input.remove(deviceId)
            removed = true
        }
    } catch {
        removed = false
    } finally {
        await input.storage.removeItem(pushDeviceIdStorageKey)
        await input.storage.removeItem(pushDeviceKeysStorageKey)
        try {
            await input.bridge?.eraseDeviceKeys()
        } catch {
            // Local SecureStore copy is already gone.
        }
    }
    return { removed }
}

/**
 * Re-registers after FCM/APNs rotates the device token, reusing the same
 * device key pair so already-addressed ciphertext stays readable.
 */
export async function handlePushTokenRefresh(input: {
    readonly storage: KeyValueStorage
    readonly register: RegisterPushDeviceFn
    readonly token: PushToken
}): Promise<PushRegistrationResult> {
    return registerPushDeviceWithServer({
        storage: input.storage,
        register: input.register,
        getToken: async () => input.token,
    })
}

/**
 * Forced session expiry (review round 2, M6 gap): the session is already
 * dead, so the server delete cannot run now. Erase the local keys
 * immediately and queue the device id; the next successful connection
 * deregisters it before registering fresh (flushPendingPushDeregistration
 * inside the sign-in sync). Never throws.
 */
export async function erasePushDeviceAfterSessionExpiry(input: {
    readonly storage: KeyValueStorage
    readonly bridge?: NativePushBridge | null
}): Promise<void> {
    try {
        const deviceId = await input.storage.getItem(pushDeviceIdStorageKey)
        if (deviceId !== null && deviceId.length > 0) {
            await input.storage.setItem(pendingPushDeregistrationKey, deviceId)
        }
    } catch {
        // Erasure below still runs.
    }
    try {
        await input.storage.removeItem(pushDeviceIdStorageKey)
        await input.storage.removeItem(pushDeviceKeysStorageKey)
    } catch {
        // Best effort on a failing store; sign-out expiry must not hang.
    }
    try {
        await input.bridge?.eraseDeviceKeys()
    } catch {
        // Local SecureStore copy is already gone.
    }
}

/** Deletes a queued deregistration from an earlier forced expiry. */
export async function flushPendingPushDeregistration(input: {
    readonly storage: KeyValueStorage
    readonly remove: (deviceId: string) => Promise<unknown>
}): Promise<boolean> {
    const deviceId = await input.storage.getItem(pendingPushDeregistrationKey)
    if (deviceId === null || deviceId.length === 0) return false
    await input.remove(deviceId)
    await input.storage.removeItem(pendingPushDeregistrationKey)
    return true
}

/**
 * Registers this phone now and each time the app comes back to the front, one registration
 * after the other: two at once would each make a key, register one and keep the other.
 *
 * The permission is asked once. Its window leaves the app and comes back to it, so asking on
 * every return asks forever, until the system closes the app (0.12.92).
 */
export function keepPushRegistered(input: {
    readonly ask: () => Promise<unknown>
    readonly register: () => Promise<unknown>
    /** Calls back on every return to the front, and answers how to stop. */
    readonly onForeground: (listener: () => void) => () => void
}): () => void {
    let last: Promise<unknown> = input.ask().catch(() => undefined)
    const register = () => {
        last = last.then(input.register, input.register)
    }
    register()
    return input.onForeground(register)
}

/**
 * Sign-in hook: registers this device when push is configured. Never
 * throws, so a relay or token failure cannot break signing in.
 */
export async function syncPushRegistrationAfterSignIn(input: {
    readonly storage: KeyValueStorage
    readonly getToken: PushTokenProvider
    readonly register: RegisterPushDeviceFn
    readonly enabled?: boolean
    readonly bridge?: NativePushBridge | null
    /** Deletes a device queued by a forced expiry, when one is pending. */
    readonly remove?: (deviceId: string) => Promise<unknown>
}): Promise<PushRegistrationResult> {
    if (!(input.enabled ?? isPushRegistrationEnabled())) return { status: 'skipped' }
    try {
        if (input.remove !== undefined) {
            await flushPendingPushDeregistration({
                storage: input.storage,
                remove: input.remove,
            }).catch(() => false)
        }
        return await registerPushDeviceWithServer(input)
    } catch (error) {
        // Nobody sees this result: without a word here, no notification ever comes and nothing
        // says why.
        console.warn('This phone could not register for notifications', error)
        return { status: 'failed', error }
    }
}

export type PushRoute =
    | {
          readonly name: 'publication'
          readonly projectId: string
          readonly publicationId: string
      }
    /** A post referenced by a mention notification; resolved to its lead publication on open. */
    | {
          readonly name: 'post'
          readonly projectId: string
          readonly postId: string
      }
    /** A channel connection that needs attention. */
    | {
          readonly name: 'channels'
          readonly projectId: string | null
          readonly channelId: string | null
      }
    /** The conversation of a bot, at the line it said. */
    | { readonly name: 'bot'; readonly botId: string; readonly lineId: number | null }
    /** The performance page of a project, where the weekly digest lands. */
    | { readonly name: 'performance'; readonly projectId: string }
    | { readonly name: 'notification-settings' }
    | { readonly name: 'queue' }

/**
 * Well-formed id shape for anything a deep link may name: starts
 * alphanumeric, then letters, digits, underscore or hyphen, 128 chars at
 * most. Server ids are UUIDs or readable fixture slugs; an encoded slash,
 * dot segment or punctuation fails here instead of reaching a route.
 */
const pushRouteIdPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export function isWellFormedPushId(value: string): boolean {
    return pushRouteIdPattern.test(value)
}

function decodePathSegment(raw: string): string | null {
    try {
        return decodeURIComponent(raw)
    } catch {
        return null
    }
}

/** A line of a conversation, or null for anything that is not one. */
function readLineId(value: unknown): number | null {
    const line = typeof value === 'string' && /^\d{1,15}$/.test(value) ? Number(value) : value
    return typeof line === 'number' && Number.isSafeInteger(line) && line > 0 ? line : null
}

/**
 * Parses a notification or deep-link URL into the route it opens, or null
 * when the URL is not a known Postdot route. Only http(s) web URLs, the
 * app `postdot` scheme and bare paths are accepted, and only the exact
 * dashboard shapes below: a publication, a bot, the notification
 * preferences, or the default queue for the dashboard root. Everything else — other
 * schemes, unknown paths, extra segments, malformed ids — is null, and
 * the caller opens the default screen.
 */
export function parsePushDeepLink(input: string): PushRoute | null {
    const trimmed = input.trim()
    if (trimmed.length === 0 || trimmed.length > 2048) return null
    if (/[\s\\]/.test(trimmed)) return null
    let pathname: string
    let query: URLSearchParams
    let hash = ''
    if (trimmed.startsWith('/')) {
        pathname = trimmed.split(/[?#]/)[0]!
        query = new URLSearchParams(/\?([^#]*)/.exec(trimmed)?.[1] ?? '')
        hash = /#(.*)$/.exec(trimmed)?.[1] ?? ''
    } else {
        let url: URL
        try {
            url = new URL(trimmed)
        } catch {
            return null
        }
        const scheme = url.protocol.toLowerCase()
        if (scheme !== 'http:' && scheme !== 'https:' && scheme !== 'postdot:') return null
        if (url.username !== '' || url.password !== '') return null
        // `postdot://dashboard/...` puts the first segment in the host.
        const hostPath = scheme === 'postdot:' && url.hostname !== '' ? `/${url.hostname}` : ''
        pathname = `${hostPath}${url.pathname}`
        query = url.searchParams
        hash = url.hash.startsWith('#') ? url.hash.slice(1) : url.hash
    }
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1)
    if (pathname === '' || pathname === '/') return { name: 'queue' }
    const segments = pathname.split('/').slice(1)
    if (segments.some(segment => segment.length === 0)) return null
    if (segments.length === 5 && segments[0] === 'dashboard' && segments[1] === 'projects') {
        const projectId = decodePathSegment(segments[2]!)
        const itemId = decodePathSegment(segments[4]!)
        if (
            projectId === null ||
            itemId === null ||
            !isWellFormedPushId(projectId) ||
            !isWellFormedPushId(itemId)
        ) {
            return null
        }
        if (segments[3] === 'publications') {
            return { name: 'publication', projectId, publicationId: itemId }
        }
        if (segments[3] === 'posts') {
            return { name: 'post', projectId, postId: itemId }
        }
        return null
    }
    if (segments.length === 4 && segments[0] === 'dashboard' && segments[1] === 'projects') {
        const projectId = decodePathSegment(segments[2]!)
        if (projectId === null || !isWellFormedPushId(projectId)) return null
        if (segments[3] === 'performance') return { name: 'performance', projectId }
        if (segments[3] === 'channels') {
            let channelId: string | null = null
            if (hash !== '') {
                const decodedHash = decodePathSegment(hash)
                if (decodedHash === null || !isWellFormedPushId(decodedHash)) return null
                channelId = decodedHash
            }
            return { name: 'channels', projectId, channelId }
        }
        return null
    }
    if (segments.length === 2 && segments[0] === 'dashboard' && segments[1] === 'channels') {
        const rawProject = query.get('project')
        let projectId: string | null = null
        if (rawProject !== null && rawProject !== '') {
            if (!isWellFormedPushId(rawProject)) return null
            projectId = rawProject
        }
        let channelId: string | null = null
        if (hash !== '') {
            const decodedHash = decodePathSegment(hash)
            if (decodedHash === null || !isWellFormedPushId(decodedHash)) return null
            channelId = decodedHash
        }
        return { name: 'channels', projectId, channelId }
    }
    if (segments.length === 3 && segments[0] === 'dashboard' && segments[1] === 'bots') {
        const botId = decodePathSegment(segments[2]!)
        if (botId === null || botId === 'new' || !isWellFormedPushId(botId)) return null
        return { name: 'bot', botId, lineId: readLineId(query.get('line')) }
    }
    if (
        segments.length === 3 &&
        segments[0] === 'dashboard' &&
        segments[1] === 'preferences' &&
        segments[2] === 'notifications'
    ) {
        return { name: 'notification-settings' }
    }
    if (segments.length === 1 && segments[0] === 'dashboard') return { name: 'queue' }
    return null
}

/** Validates a route object read back from storage; anything off-shape is null. */
export function validatePushRoute(value: unknown): PushRoute | null {
    if (typeof value !== 'object' || value === null) return null
    const record = value as Record<string, unknown>
    if (record.name === 'notification-settings') return { name: 'notification-settings' }
    if (record.name === 'queue') return { name: 'queue' }
    if (record.name === 'bot') {
        if (typeof record.botId !== 'string' || !isWellFormedPushId(record.botId)) return null
        return { name: 'bot', botId: record.botId, lineId: readLineId(record.lineId) }
    }
    if (record.name === 'performance') {
        if (typeof record.projectId !== 'string' || !isWellFormedPushId(record.projectId))
            return null
        return { name: 'performance', projectId: record.projectId }
    }
    if (record.name === 'publication') {
        if (
            typeof record.projectId !== 'string' ||
            typeof record.publicationId !== 'string' ||
            !isWellFormedPushId(record.projectId) ||
            !isWellFormedPushId(record.publicationId)
        ) {
            return null
        }
        return {
            name: 'publication',
            projectId: record.projectId,
            publicationId: record.publicationId,
        }
    }
    if (record.name === 'post') {
        if (
            typeof record.projectId !== 'string' ||
            typeof record.postId !== 'string' ||
            !isWellFormedPushId(record.projectId) ||
            !isWellFormedPushId(record.postId)
        ) {
            return null
        }
        return { name: 'post', projectId: record.projectId, postId: record.postId }
    }
    if (record.name === 'channels') {
        const projectId = record.projectId === null ? null : record.projectId
        const channelId = record.channelId === null ? null : record.channelId
        if (
            projectId !== null &&
            (typeof projectId !== 'string' || !isWellFormedPushId(projectId))
        ) {
            return null
        }
        if (
            channelId !== null &&
            (typeof channelId !== 'string' || !isWellFormedPushId(channelId))
        ) {
            return null
        }
        return { name: 'channels', projectId, channelId }
    }
    return null
}

/** Maps a decrypted notification URL to the in-app route it opens. */
export function resolvePushRoute(url: string): PushRoute {
    return parsePushDeepLink(url) ?? { name: 'queue' }
}

/**
 * Pending deep-link target (push tap while signed out). The target lives
 * only in secure storage — never in a URL that reaches logs — and expires
 * after about 15 minutes so a stale tap cannot reopen onto a later
 * account's session.
 */
export const pendingTargetStorageKey = 'postdot.push.pendingTarget'
export const PENDING_TARGET_TTL_MS = 15 * 60_000

export interface PendingTargetEntry {
    readonly v: 1
    readonly route: PushRoute
    readonly expiresAt: number
}

function parseStoredPendingTarget(text: string | null): PendingTargetEntry | null {
    if (text === null) return null
    try {
        const parsed = JSON.parse(text) as Record<string, unknown>
        if (parsed.v !== 1 || typeof parsed.expiresAt !== 'number') return null
        const route = validatePushRoute(parsed.route)
        if (route === null) return null
        return { v: 1, route, expiresAt: parsed.expiresAt }
    } catch {
        return null
    }
}

/** Keeps an actionable route until sign-in can consume it. The queue is the default screen, so it is never stored. */
export async function storePendingTarget(
    storage: KeyValueStorage,
    route: PushRoute,
    now: number = Date.now()
): Promise<void> {
    const validated = validatePushRoute(route)
    if (validated === null || validated.name === 'queue') return
    const stored: PendingTargetEntry = {
        v: 1,
        route: validated,
        expiresAt: now + PENDING_TARGET_TTL_MS,
    }
    await storage.setItem(pendingTargetStorageKey, JSON.stringify(stored))
}

/**
 * The stored entry while it is still valid, expiry included so a caller
 * holding it in memory re-checks the deadline before opening anything.
 * An expired or malformed entry is removed as it is read, so a later
 * read never resurrects it.
 */
export async function peekPendingTargetEntry(
    storage: KeyValueStorage,
    now: number = Date.now()
): Promise<PendingTargetEntry | null> {
    const raw = await storage.getItem(pendingTargetStorageKey)
    if (raw === null) return null
    const stored = parseStoredPendingTarget(raw)
    if (stored === null || now >= stored.expiresAt) {
        await storage.removeItem(pendingTargetStorageKey)
        return null
    }
    return stored
}

/** The stored route while it is still valid. */
export async function peekPendingTarget(
    storage: KeyValueStorage,
    now: number = Date.now()
): Promise<PushRoute | null> {
    return (await peekPendingTargetEntry(storage, now))?.route ?? null
}

/** Reads the stored route and removes it, so it opens exactly once. */
export async function takePendingTarget(
    storage: KeyValueStorage,
    now: number = Date.now()
): Promise<PushRoute | null> {
    const route = await peekPendingTarget(storage, now)
    if (route !== null) await storage.removeItem(pendingTargetStorageKey)
    return route
}

export async function clearPendingTarget(storage: KeyValueStorage): Promise<void> {
    await storage.removeItem(pendingTargetStorageKey)
}

export type PendingTargetResolution =
    | { readonly status: 'open'; readonly route: PushRoute }
    | { readonly status: 'unavailable'; readonly route: PushRoute }
    | { readonly status: 'none' }

/**
 * Decides a pending target against the projects the signed-in account can
 * see. A publication in a project outside that list is dropped by the
 * caller with a calm notice; routes without a project always open.
 */
export function resolvePendingTarget(
    route: PushRoute | null,
    visibleProjectIds: ReadonlySet<string>
): PendingTargetResolution {
    if (route === null) return { status: 'none' }
    if (
        (route.name === 'publication' || route.name === 'post' || route.name === 'performance') &&
        !visibleProjectIds.has(route.projectId)
    ) {
        return { status: 'unavailable', route }
    }
    if (
        route.name === 'channels' &&
        route.projectId !== null &&
        !visibleProjectIds.has(route.projectId)
    ) {
        return { status: 'unavailable', route }
    }
    return { status: 'open', route }
}

/**
 * Foreground handling: decrypts one envelope, resolves its route and
 * hands both to the caller for display and navigation. Asleep handling
 * runs the same decrypt in the native handlers (see `native/README.md`).
 */
export async function handlePushNotification(input: {
    readonly keys: StoredPushDeviceKeys
    readonly envelope: string
    readonly navigate: (route: PushRoute) => void
}): Promise<{ readonly notification: PushNotificationPlaintext; readonly route: PushRoute }> {
    const notification = await decryptPushNotification(input.keys, input.envelope)
    const route = resolvePushRoute(notification.url)
    input.navigate(route)
    return { notification, route }
}
