import { Skia, type SkImage } from '@shopify/react-native-skia'
import { useCallback, useEffect, useRef } from 'react'
import { useSharedValue } from 'react-native-reanimated'

import type { BrowserFrame } from '../../lib/assistant-browser'

/** A picture may still be drawn when the next ones arrive: that many are kept. */
const KEPT = 4

/**
 * The page's last picture, handed to the canvas without rendering the screen again: up to thirty
 * arrive each second.
 */
export function useBrowserFrames() {
    const picture = useSharedValue<SkImage | null>(null)
    const kept = useRef<SkImage[]>([])
    const show = useCallback(
        (frame: BrowserFrame) => {
            const data =
                typeof frame === 'string' ? Skia.Data.fromBase64(frame) : Skia.Data.fromBytes(frame)
            const next = Skia.Image.MakeImageFromEncoded(data)
            data.dispose()
            if (next === null) return
            picture.set(next)
            kept.current.push(next)
            while (kept.current.length > KEPT) kept.current.shift()?.dispose()
        },
        [picture]
    )
    useEffect(() => () => void (kept.current = []), [])
    return { picture, show }
}
