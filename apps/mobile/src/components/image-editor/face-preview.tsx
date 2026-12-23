// cspell:ignore XYWH
import { createText, fontOf, nearestWeight } from '@postdot/image-model'
import { Canvas, createPicture, Picture, Skia } from '@shopify/react-native-skia'
import { useEffect, useMemo, useState } from 'react'
import { Pressable } from 'react-native'

import { useApp } from '../../lib/state'
import { RADIUS_SM } from '../../lib/theme'
import { drawLine, layoutText, loadFace, onFaces } from './fonts'

const HEIGHT = 44
const PADDING = 14

/** The name of a face, written in it. */
export function FacePreview({
    id,
    selected,
    onPress,
}: {
    readonly id: string
    readonly selected: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    const { name, group } = fontOf(id)
    const [version, setVersion] = useState(0)
    useEffect(() => {
        const stop = onFaces(() => setVersion(count => count + 1))
        void loadFace(id).catch(() => undefined)
        return stop
    }, [id])
    const color = selected ? theme.background : theme.ink
    const { picture, width } = useMemo(() => {
        const layer = createText({
            text: group === 'arabic' ? `${name} أبجد` : name,
            typeface: id,
            weight: nearestWeight(id, 600),
            fontSize: 18,
            lineHeight: 1,
            color,
        })
        const layout = layoutText(layer)
        const box = { width: Math.ceil(layout.width) + PADDING * 2, height: HEIGHT }
        return {
            width: box.width,
            picture: createPicture(
                canvas =>
                    drawLine(
                        canvas,
                        layer,
                        layer.text,
                        PADDING,
                        (HEIGHT - layout.height) / 2 + layout.baseline
                    ),
                Skia.XYWHRect(0, 0, box.width, box.height)
            ),
        }
        // `version` stands for the files of the face.
    }, [id, name, group, color, version])
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={name}
            accessibilityState={{ selected }}
            onPress={onPress}
            style={({ pressed }) => ({
                width,
                height: HEIGHT,
                borderRadius: RADIUS_SM,
                overflow: 'hidden',
                backgroundColor: selected ? theme.ink : theme.recessed,
                opacity: pressed ? 0.7 : 1,
            })}>
            <Canvas pointerEvents="none" style={{ flex: 1 }}>
                <Picture picture={picture} />
            </Canvas>
        </Pressable>
    )
}
