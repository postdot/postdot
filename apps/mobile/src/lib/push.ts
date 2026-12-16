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
    env: Readonly<Record<string, string | undefined>> = process.env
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
    const keys = stored ?? (await generatePushDeviceKeys())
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
    // Ask for the platform notification grant now (iOS authorization,
    // Android 13+ POST_NOTIFICATIONS): this runs after sign-in, the moment
    // the user opted into push by enabling it, never at cold launch.
    try {
        await input.bridge?.requestPushRegistration?.()
    } catch {
        // Registration still proceeds; the grant can be asked again later.
    }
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
        return { status: 'failed', error }
    }
}

export type PushRoute =
    | {
          readonly name: 'publication'
          readonly projectId: string
          readonly publicationId: string
      }
    | { readonly name: 'notification-settings' }
    | { readonly name: 'queue' }

/** Maps a decrypted notification URL to the in-app route it opens. */
export function resolvePushRoute(url: string): PushRoute {
    let pathname: string
    try {
        pathname = new URL(url).pathname
    } catch {
        pathname = url.split('?')[0] ?? url
    }
    const publication = /^\/dashboard\/projects\/([^/]+)\/publications\/([^/]+)$/.exec(pathname)
    if (publication !== null) {
        return {
            name: 'publication',
            projectId: decodeURIComponent(publication[1]!),
            publicationId: decodeURIComponent(publication[2]!),
        }
    }
    if (pathname === '/dashboard/preferences/notifications') {
        return { name: 'notification-settings' }
    }
    return { name: 'queue' }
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
