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

/** SecureStore on iOS and Android. Memory only on web (development preview). */
export const tokenStorage: KeyValueStorage = Platform.OS === 'web' ? webStorage : secureStorage

export const isWebTarget = Platform.OS === 'web'
