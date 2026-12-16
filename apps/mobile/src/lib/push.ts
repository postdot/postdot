import {
    decryptPushNotification,
    generatePushDeviceKeys,
    parseStoredPushDeviceKeys,
    type PushNotificationPlaintext,
    type StoredPushDeviceKeys,
} from './push-crypto'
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

export async function ensurePushDeviceKeys(
    storage: KeyValueStorage
): Promise<StoredPushDeviceKeys> {
    const stored = parseStoredPushDeviceKeys(await storage.getItem(pushDeviceKeysStorageKey))
    if (stored !== null) return stored
    const keys = await generatePushDeviceKeys()
    await storage.setItem(pushDeviceKeysStorageKey, JSON.stringify(keys))
    return keys
}

export async function registerPushDeviceWithServer(input: {
    readonly storage: KeyValueStorage
    readonly getToken: PushTokenProvider
    readonly register: RegisterPushDeviceFn
}): Promise<PushRegistrationResult> {
    const keys = await ensurePushDeviceKeys(input.storage)
    const token = await input.getToken()
    if (token === null || token.token.trim().length === 0) return { status: 'skipped' }
    await input.register({
        platform: token.platform,
        deviceToken: token.token,
        publicKey: keys.publicKey,
    })
    return { status: 'registered', keys }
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
 * Sign-in hook: registers this device when push is configured. Never
 * throws, so a relay or token failure cannot break signing in.
 */
export async function syncPushRegistrationAfterSignIn(input: {
    readonly storage: KeyValueStorage
    readonly getToken: PushTokenProvider
    readonly register: RegisterPushDeviceFn
    readonly enabled?: boolean
}): Promise<PushRegistrationResult> {
    if (!(input.enabled ?? isPushRegistrationEnabled())) return { status: 'skipped' }
    try {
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
