import { File, Paths } from 'expo-file-system'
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

/**
 * One document file per key, for values too large for SecureStore and not
 * secret: the composer draft. Post text can run to many kilobytes, past
 * the Android keychain limit, and plain document storage keeps it there
 * without ever holding a credential. Filenames are the sanitized key, so
 * callers must keep credentials out of the key itself.
 */
function draftFileName(key: string): string {
    const sanitized = key.replaceAll(/[^A-Za-z0-9._-]/g, '_')
    if (sanitized.length <= 180) return `${sanitized}.json`
    let hash = 0x811c9dc5
    for (let index = 0; index < sanitized.length; index++) {
        hash ^= sanitized.charCodeAt(index)
        hash = Math.imul(hash, 0x01000193) >>> 0
    }
    return `${sanitized.slice(0, 160)}-${hash.toString(16).padStart(8, '0')}.json`
}

const draftFileStorage: KeyValueStorage = {
    async getItem(key) {
        const file = new File(Paths.document, draftFileName(key))
        return file.exists ? await file.text() : null
    },
    async setItem(key, value) {
        const file = new File(Paths.document, draftFileName(key))
        file.write(value)
    },
    async removeItem(key) {
        const file = new File(Paths.document, draftFileName(key))
        if (file.exists) file.delete()
    },
}

/** Document files on native (composer drafts), memory only on web. */
export const draftStorage: KeyValueStorage = Platform.OS === 'web' ? webStorage : draftFileStorage

/** Push device keys: shared-access-group SecureStore on native, memory on web. */
export const pushSecureStorage: KeyValueStorage =
    Platform.OS === 'web' ? webStorage : pushSecureStorageBackend

export const isWebTarget = Platform.OS === 'web'
