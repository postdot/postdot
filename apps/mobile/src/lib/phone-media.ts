import * as ImagePicker from 'expo-image-picker'
import { Platform } from 'react-native'

import type { PickerAssetLike } from './media-attachments'

/** What the phone gave, or why it gave nothing. */
export type PhoneMedia =
    | { readonly kind: 'chosen'; readonly assets: readonly PickerAssetLike[] }
    | { readonly kind: 'left' }
    | { readonly kind: 'refused'; readonly of: 'camera' | 'photos'; readonly canAskAgain: boolean }
    | { readonly kind: 'failed' }

const given = (result: ImagePicker.ImagePickerResult): PhoneMedia =>
    result.canceled || result.assets.length === 0
        ? { kind: 'left' }
        : { kind: 'chosen', assets: result.assets }

async function photosRefused(): Promise<PhoneMedia | null> {
    const { granted, canAskAgain } = await ImagePicker.requestMediaLibraryPermissionsAsync()
    return granted ? null : { kind: 'refused', of: 'photos', canAskAgain }
}

/** `onePicture` for what shows a single one, such as an avatar. */
export async function chooseFromPhone(onePicture = false): Promise<PhoneMedia> {
    try {
        // The system pickers of iOS and Android 13 need no permission: only
        // older Android versions ask first.
        if (Platform.OS === 'android' && Number(Platform.Version) < 33) {
            const refused = await photosRefused()
            if (refused !== null) return refused
        }
        return given(
            await ImagePicker.launchImageLibraryAsync({
                mediaTypes: onePicture ? ['images'] : ['images', 'videos'],
                allowsMultipleSelection: !onePicture,
                quality: 0.85,
            })
        )
    } catch {
        // Some phones want the permission all the same: asking says which it was.
        return (await photosRefused().catch(() => null)) ?? { kind: 'failed' }
    }
}

export async function takeWithCamera(): Promise<PhoneMedia> {
    try {
        const { granted, canAskAgain } = await ImagePicker.requestCameraPermissionsAsync()
        if (!granted) return { kind: 'refused', of: 'camera', canAskAgain }
        return given(
            await ImagePicker.launchCameraAsync({ mediaTypes: ['images', 'videos'], quality: 0.85 })
        )
    } catch {
        return { kind: 'failed' }
    }
}
