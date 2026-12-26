// cspell:ignore XYWH
import { FILTERS, type Filter } from '@postdot/image-model'
import { Canvas, createPicture, Picture, Skia, type SkImage } from '@shopify/react-native-skia'
import { useMemo } from 'react'

import { RADIUS } from '../../lib/theme'
import { picturePaint } from './paint'

const SIDE = 64

/** The middle of the picture, through a filter. */
export function FilterPreview({
    picture,
    name,
}: {
    readonly picture: SkImage | null
    readonly name: Filter
}) {
    const drawn = useMemo(
        () =>
            createPicture(
                canvas => {
                    if (picture === null) return
                    const [width, height] = [picture.width(), picture.height()]
                    const side = Math.min(width, height)
                    canvas.drawImageRect(
                        picture,
                        Skia.XYWHRect((width - side) / 2, (height - side) / 2, side, side),
                        Skia.XYWHRect(0, 0, SIDE, SIDE),
                        picturePaint({ adjustments: FILTERS[name] })
                    )
                },
                Skia.XYWHRect(0, 0, SIDE, SIDE)
            ),
        [picture, name]
    )
    return (
        <Canvas style={{ width: SIDE, height: SIDE, borderRadius: RADIUS, overflow: 'hidden' }}>
            <Picture picture={drawn} />
        </Canvas>
    )
}
