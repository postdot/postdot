import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

export interface KeyValueStorage {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
    removeItem(key: string): Promise<void>
}

/**
 * Web is a development preview only: credentials live in memory for the page
 * session and are never written to browser storage. The connect screen shows
 * a visible note saying so whenever this target runs.
 */
const memory = new Map<string, string>()
const webStorage: KeyValueStorage = {
    async getItem(key) {
        return memory.get(key) ?? null
    },
    async setItem(key, value) {
        memory.set(key, value)
    },
    async removeItem(key) {
        memory.delete(key)
    },
}

const secureStorage: KeyValueStorage = {
    getItem: key => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    removeItem: key => SecureStore.deleteItemAsync(key),
}

/**
 * Shared keychain access group for push keys (ADR-115 review High 1/9).
 * The iOS notification service extension reads the device key from this
 * group, so push items live here at
 * `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: available to background handlers
 * after first unlock, never migrated to a new device from a backup.
 */
export const pushKeychainAccessGroup = 'app.postdot.mobile.shared'

const pushSecureStorageOptions = {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
    accessGroup: pushKeychainAccessGroup,
} as const

const pushSecureStorageBackend: KeyValueStorage = {
    getItem: key => SecureStore.getItemAsync(key, pushSecureStorageOptions),
    setItem: (key, value) => SecureStore.setItemAsync(key, value, pushSecureStorageOptions),
    removeItem: key => SecureStore.deleteItemAsync(key, pushSecureStorageOptions),
}

/** SecureStore on iOS and Android. Memory only on web (development preview). */
export const tokenStorage: KeyValueStorage = Platform.OS === 'web' ? webStorage : secureStorage

/** Push device keys: shared-access-group SecureStore on native, memory on web. */
export const pushSecureStorage: KeyValueStorage =
    Platform.OS === 'web' ? webStorage : pushSecureStorageBackend

export const isWebTarget = Platform.OS === 'web'
