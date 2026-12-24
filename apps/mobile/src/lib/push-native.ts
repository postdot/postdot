import type { PushPlatform, PushToken, PushTokenProvider } from './push'
import type { StoredPushDeviceKeys } from './push-crypto'

/**
 * Bridge to the local `PostdotPush` native module (ADR-115 review High 1,
 * Medium 12). The module exists in provisioned dev builds:
 *
 * - Android: device keys live in EncryptedSharedPreferences (Keystore-backed)
 *   readable by the FirebaseMessagingService without JS, and FCM token
 *   refresh (`onNewToken`) stores the token there for the next JS sync.
 * - iOS: device keys are mirrored into the shared keychain access group
 *   (separate scalar/SPKI items at AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY)
 *   for the notification service extension, and APNs token changes are
 *   captured by an app-delegate subscriber into the same group.
 *
 * Every function degrades to a no-op when the module is absent (Expo Go,
 * web preview, tests), so importing this file is always safe.
 */
export interface NativePushBridge {
    /** A key pair for this device. A phone gives JavaScript nothing to make one with. */
    generateDeviceKeys?: () => Promise<StoredPushDeviceKeys>
    storeDeviceKeys(input: {
        readonly privateScalarBase64Url: string
        readonly publicSpkiBase64Url: string
    }): Promise<void>
    getPushToken(): Promise<string | null>
    eraseDeviceKeys(): Promise<void>
    /** iOS: authorization + registerForRemoteNotifications. Android 13+: POST_NOTIFICATIONS request. */
    requestPushRegistration?: () => Promise<void>
}

interface NativeModuleLike {
    generateDeviceKeys?: () => Promise<StoredPushDeviceKeys>
    storeDeviceKeys(input: {
        readonly privateScalarBase64Url: string
        readonly publicSpkiBase64Url: string
    }): Promise<void>
    getPushToken(): Promise<string | null>
    eraseDeviceKeys(): Promise<void>
    requestPushRegistration?: () => Promise<void>
}

export function loadNativePushBridge(
    loader: () => NativeModuleLike | null = loadExpoNativeModule
): NativePushBridge | null {
    try {
        const native = loader()
        if (native === null) return null
        return {
            generateDeviceKeys:
                native.generateDeviceKeys === undefined
                    ? undefined
                    : () => native.generateDeviceKeys!(),
            storeDeviceKeys: input => native.storeDeviceKeys(input),
            getPushToken: () => native.getPushToken(),
            eraseDeviceKeys: () => native.eraseDeviceKeys(),
            requestPushRegistration:
                native.requestPushRegistration === undefined
                    ? undefined
                    : () => native.requestPushRegistration!(),
        }
    } catch {
        return null
    }
}

function loadExpoNativeModule(): NativeModuleLike | null {
    // A literal require: Metro only bundles what it can read, and there is no global one.
    const core = require('expo') as {
        requireOptionalNativeModule?: (name: string) => NativeModuleLike | null
    }
    return core.requireOptionalNativeModule?.('PostdotPush') ?? null
}

/** Token provider backed by the native module's captured FCM/APNs token. */
export function createNativePushTokenProvider(
    bridge: NativePushBridge | null,
    platform: PushPlatform
): PushTokenProvider {
    return async (): Promise<PushToken | null> => {
        if (bridge === null) return null
        const token = await bridge.getPushToken()
        if (token === null || token.trim().length === 0) return null
        return { token, platform }
    }
}
