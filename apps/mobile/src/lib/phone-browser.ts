import * as Crypto from 'expo-crypto'
import * as WebBrowser from 'expo-web-browser'
import { Platform } from 'react-native'

import type { PhoneBrowser } from './browser-sign-in'
import { encodeBase64Url } from './push-crypto'

/** The browser of the phone, over the app, and the random numbers of its system. */
export const phoneBrowser: PhoneBrowser = {
    open: async (url, returnUrl) => {
        const result = await WebBrowser.openAuthSessionAsync(url, returnUrl)
        return result.type === 'success' ? result.url : null
    },
    secret: () => encodeBase64Url(Crypto.getRandomBytes(32)),
    digest: async text =>
        (
            await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text, {
                encoding: Crypto.CryptoEncoding.BASE64,
            })
        )
            .replaceAll('+', '-')
            .replaceAll('/', '_')
            .replace(/=+$/u, ''),
}

/** What this phone is called, to name a passkey after it. iOS keeps it to itself. */
export function phoneName(): string {
    if (Platform.OS !== 'android') return ''
    const { Brand, Model } = Platform.constants
    const name = Model.toLowerCase().startsWith(Brand.toLowerCase()) ? Model : `${Brand} ${Model}`
    return name.charAt(0).toUpperCase() + name.slice(1)
}
