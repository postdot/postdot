import * as SecureStore from 'expo-secure-store'
import { Platform } from 'react-native'

export interface KeyValueStorage {
    getItem(key: string): Promise<string | null>
    setItem(key: string, value: string): Promise<void>
    removeItem(key: string): Promise<void>
}

const webStorage: KeyValueStorage = {
    async getItem(key) {
        try {
            return globalThis.localStorage?.getItem(key) ?? null
        } catch {
            return null
        }
    },
    async setItem(key, value) {
        try {
            globalThis.localStorage?.setItem(key, value)
        } catch {
            // Private browsing can refuse writes. The session then simply does not persist.
        }
    },
    async removeItem(key) {
        try {
            globalThis.localStorage?.removeItem(key)
        } catch {
            // Nothing to clean up when storage is unavailable.
        }
    },
}

const secureStorage: KeyValueStorage = {
    getItem: key => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    removeItem: key => SecureStore.deleteItemAsync(key),
}

/** SecureStore on iOS and Android. A plain fallback keeps Expo web development running. */
export const tokenStorage: KeyValueStorage = Platform.OS === 'web' ? webStorage : secureStorage
