import { growText, type Layer, type PlacedBox, type TextLayer } from '@postdot/image-model'

import { layoutText } from './fonts'

export const layerHeight = (layer: Layer): number =>
    layer.kind === 'text' ? layoutText(layer).height : layer.height

export const boxOf = (layer: Layer): PlacedBox => ({
    x: layer.x,
    y: layer.y,
    width: layer.width,
    height: layerHeight(layer),
    rotation: layer.rotation,
})

/** After its text or type changed, an automatic box grows from its aligned side. */
export const fitText = (layer: TextLayer): TextLayer =>
    layer.autoWidth ? growText(layer, layoutText(layer).width) : layer
