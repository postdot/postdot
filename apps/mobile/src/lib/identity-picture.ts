import { FilterMode, ImageFormat, MipmapMode, Skia } from '@shopify/react-native-skia'

import { MobileApiError } from './api'

// cspell:ignore XYWH

/** Larger than any place that shows it, and far under the 2 MB the server takes. */
const EDGE = 512

/**
 * A picture of the phone as an avatar: small, whole, and without the place it was taken. Phones
 * give photos of several megabytes, which the server refuses.
 */
export async function avatarFrom(uri: string): Promise<string> {
    const picture = Skia.Image.MakeImageFromEncoded(await Skia.Data.fromURI(uri))
    if (picture === null) throw new MobileApiError(0, 'identity_image_format', '')
    const scale = Math.min(1, EDGE / Math.max(picture.width(), picture.height()))
    const width = Math.max(1, Math.round(picture.width() * scale))
    const height = Math.max(1, Math.round(picture.height() * scale))
    const surface = Skia.Surface.Make(width, height)
    if (surface === null) throw new MobileApiError(0, 'identity_image_format', '')
    surface
        .getCanvas()
        .drawImageRectOptions(
            picture,
            Skia.XYWHRect(0, 0, picture.width(), picture.height()),
            Skia.XYWHRect(0, 0, width, height),
            FilterMode.Linear,
            MipmapMode.Linear,
            Skia.Paint()
        )
    surface.flush()
    return surface.makeImageSnapshot().encodeToBase64(ImageFormat.PNG, 100)
}
