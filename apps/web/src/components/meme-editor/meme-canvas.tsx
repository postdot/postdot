import type Konva from 'konva'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
    Ellipse,
    Group,
    Image as KonvaImage,
    Layer,
    Line,
    Rect,
    Stage,
    Text,
    Transformer,
} from 'react-konva'

import {
    coverRect,
    memeDisplayText,
    memeFontStyleForText,
    memeLayerStrokeWidth,
    snapBox,
    wrapTextLines,
    type MemeDocument,
    type MemeFontFamily,
    type MemeImageLayer,
    type MemeLayer,
    type MemeShapeLayer,
    type MemeTextLayer,
} from './meme-model'

export const MEME_FONT_TOKENS: Record<MemeFontFamily, string> = {
    meme: '--font-canvas-meme',
    display: '--font-canvas-display',
    body: '--font-canvas-body',
    arabic: '--font-canvas-arabic',
    persian: '--font-canvas-persian',
}

const MEME_TEXT_LINE_HEIGHT = 1.12

function readFontToken(styles: CSSStyleDeclaration, name: string): string {
    let value = styles.getPropertyValue(name).trim()
    for (let depth = 0; depth < 3; depth += 1) {
        const next = value.replace(/var\((--[a-z0-9-]+)\)/gu, (_match, inner: string) =>
            styles.getPropertyValue(inner).trim()
        )
        if (next === value) break
        value = next.trim()
    }
    return value
}

/**
 * Canvas 2d cannot read var(), so the design-system stacks are resolved from
 * the tokens at runtime. Every stack keeps its Arabic-script face, so Arabic
 * captions shape in Noto Sans Arabic (or Vazirmatn for the Persian face).
 */
export function resolveMemeFontStacks(): Record<MemeFontFamily, string> {
    const styles = getComputedStyle(document.documentElement)
    const body = readFontToken(styles, '--font-body')
    return {
        meme: readFontToken(styles, MEME_FONT_TOKENS.meme) || body,
        display: readFontToken(styles, MEME_FONT_TOKENS.display) || body,
        body:
            readFontToken(styles, MEME_FONT_TOKENS.body) ||
            readFontToken(styles, '--font-preview') ||
            body,
        arabic: readFontToken(styles, MEME_FONT_TOKENS.arabic) || body,
        persian: readFontToken(styles, MEME_FONT_TOKENS.persian) || body,
    }
}

export function memeFontCss(layer: MemeTextLayer, stacks: Record<MemeFontFamily, string>): string {
    return `${memeFontStyleForText(layer)} ${layer.fontSize}px ${stacks[layer.face]}`
}

export function memeTextHeight(
    layer: MemeTextLayer,
    stacks: Record<MemeFontFamily, string>,
    measureText: (text: string, fontCss: string) => number
): number {
    const lines = wrapTextLines(memeDisplayText(layer), layer.width, text =>
        measureText(text, memeFontCss(layer, stacks))
    )
    return Math.max(1, lines.length) * layer.fontSize * MEME_TEXT_LINE_HEIGHT
}

function useHtmlImage(url: string | null): HTMLImageElement | null {
    const [image, setImage] = useState<HTMLImageElement | null>(null)
    useEffect(() => {
        if (url === null) {
            setImage(null)
            return
        }
        let cancelled = false
        const element = new Image()
        element.crossOrigin = 'anonymous'
        element.onload = () => {
            if (!cancelled) setImage(element)
        }
        element.onerror = () => {
            if (!cancelled) setImage(null)
        }
        element.src = url
        return () => {
            cancelled = true
        }
    }, [url])
    return image
}

interface MemeCanvasProps {
    readonly document: MemeDocument
    readonly viewport: { width: number; height: number }
    readonly fit: number
    readonly zoom: number
    readonly pan: { x: number; y: number }
    readonly exporting: boolean
    readonly accentColor: string
    readonly imageUrlFor: (assetId: string) => string
    readonly measureText: (text: string, fontCss: string) => number
    readonly stageRef: React.RefObject<Konva.Stage | null>
    readonly selectedId: string | null
    readonly editingId?: string | null
    readonly onSelect: (layerId: string | null) => void
    readonly onEditText: (layer: MemeTextLayer) => void
    readonly onLayerCommitted: (
        layerId: string,
        patch: Partial<MemeTextLayer> | Partial<MemeImageLayer> | Partial<MemeShapeLayer>,
        before: MemeDocument
    ) => void
    readonly onViewChange: (next: { zoom: number; pan: { x: number; y: number } }) => void
    readonly onSourceSize: (size: { width: number; height: number }) => void
}

export function MemeCanvas(props: MemeCanvasProps) {
    const {
        document: doc,
        viewport,
        fit,
        zoom,
        pan,
        exporting,
        accentColor,
        imageUrlFor,
        measureText,
        stageRef,
        selectedId,
        editingId = null,
        onSelect,
        onEditText,
        onLayerCommitted,
        onViewChange,
        onSourceSize,
    } = props
    const scale = fit * zoom
    const offset = {
        x: (viewport.width - doc.canvas.width * scale) / 2 + pan.x,
        y: (viewport.height - doc.canvas.height * scale) / 2 + pan.y,
    }
    const transformerRef = useRef<Konva.Transformer>(null)
    const nodeRefs = useRef(new Map<string, Konva.Node>())
    const preDragDocument = useRef<MemeDocument | null>(null)
    const preTransformDocument = useRef<MemeDocument | null>(null)
    const panStart = useRef<{
        x: number
        y: number
        panX: number
        panY: number
        moved: boolean
    } | null>(null)
    const [guides, setGuides] = useState<{ vertical: number[]; horizontal: number[] }>({
        vertical: [],
        horizontal: [],
    })
    const fontStacks = useMemo(resolveMemeFontStacks, [])
    const [fontsReady, setFontsReady] = useState(false)

    useEffect(() => {
        let cancelled = false
        const families = [
            ...new Set(
                Object.values(fontStacks)
                    .map(stack => stack.split(',')[0]?.trim())
                    .filter((family): family is string => Boolean(family))
            ),
        ]
        const loads = families.flatMap(family =>
            [400, 600, 700, 800, 900].map(weight =>
                document.fonts.load(`${weight} 32px ${family}`).catch(() => [])
            )
        )
        // Arabic meme captions fall through the stack to Noto Sans Arabic at
        // weight 900; load that face against real Arabic glyphs before draw.
        const arabicFamily = fontStacks.arabic.split(',')[0]?.trim()
        if (arabicFamily) {
            loads.push(
                document.fonts.load(`900 32px ${arabicFamily}`, 'مرحبا بالعالم').catch(() => [])
            )
        }
        void Promise.all([...loads, document.fonts.ready]).then(() => {
            if (!cancelled) setFontsReady(true)
        })
        return () => {
            cancelled = true
        }
    }, [fontStacks])

    const selectedLayer = doc.layers.find(layer => layer.id === selectedId) ?? null
    const selectedNode = selectedId === null ? null : (nodeRefs.current.get(selectedId) ?? null)

    useEffect(() => {
        const transformer = transformerRef.current
        if (transformer === null) return
        if (selectedNode === null || exporting || editingId !== null) {
            transformer.nodes([])
        } else {
            transformer.nodes([selectedNode])
        }
        transformer.getLayer()?.batchDraw()
    }, [selectedId, selectedNode, exporting, editingId, doc.layers])

    function textHeight(layer: MemeTextLayer): number {
        return memeTextHeight(layer, fontStacks, measureText)
    }

    function layerBox(layer: MemeLayer): {
        x: number
        y: number
        width: number
        height: number
    } {
        return {
            x: layer.x,
            y: layer.y,
            width: layer.width,
            height: layer.kind === 'text' ? textHeight(layer) : layer.height,
        }
    }

    function handleDragStart() {
        preDragDocument.current = doc
    }

    function handleDragMove(layer: MemeLayer, node: Konva.Node) {
        const box = layerBox(layer)
        const others = doc.layers.filter(item => item.id !== layer.id).map(layerBox)
        const snapped = snapBox({ ...box, x: node.x(), y: node.y() }, others, doc.canvas)
        node.x(snapped.box.x)
        node.y(snapped.box.y)
        setGuides({ vertical: snapped.verticalGuides, horizontal: snapped.horizontalGuides })
    }

    function handleDragEnd(layer: MemeLayer, node: Konva.Node) {
        setGuides({ vertical: [], horizontal: [] })
        const before = preDragDocument.current
        preDragDocument.current = null
        if (before === null) return
        onLayerCommitted(layer.id, { x: node.x(), y: node.y() }, before)
    }

    function handleTransformStart() {
        preTransformDocument.current = doc
    }

    function handleTransformEnd(layer: MemeLayer, node: Konva.Node) {
        const before = preTransformDocument.current
        preTransformDocument.current = null
        if (before === null) return
        if (layer.kind === 'text') {
            onLayerCommitted(
                layer.id,
                {
                    x: Math.round(node.x()),
                    y: Math.round(node.y()),
                    width: Math.round(Math.max(20, layer.width * node.scaleX())),
                    fontSize: Math.round(
                        Math.min(512, Math.max(6, layer.fontSize * node.scaleY()))
                    ),
                    rotation: Math.round(node.rotation()),
                },
                before
            )
        } else {
            onLayerCommitted(
                layer.id,
                {
                    x: Math.round(node.x()),
                    y: Math.round(node.y()),
                    width: Math.round(Math.max(10, layer.width * node.scaleX())),
                    height: Math.round(
                        Math.max(
                            layer.kind === 'shape' && layer.shape === 'line' ? 4 : 10,
                            layer.height * node.scaleY()
                        )
                    ),
                    rotation: Math.round(node.rotation()),
                },
                before
            )
        }
        node.scaleX(1)
        node.scaleY(1)
    }

    function handlePointerDown(event: Konva.KonvaEventObject<PointerEvent>) {
        if (event.target !== event.target.getStage()) return
        const pointer = event.target.getStage()?.getPointerPosition()
        if (!pointer) return
        panStart.current = { x: pointer.x, y: pointer.y, panX: pan.x, panY: pan.y, moved: false }
    }

    function handlePointerMove(event: Konva.KonvaEventObject<PointerEvent>) {
        const start = panStart.current
        if (start === null) return
        const pointer = event.target.getStage()?.getPointerPosition()
        if (!pointer) return
        const dx = pointer.x - start.x
        const dy = pointer.y - start.y
        if (!start.moved && Math.hypot(dx, dy) < 4) return
        start.moved = true
        onViewChange({ zoom, pan: { x: start.panX + dx, y: start.panY + dy } })
    }

    function handlePointerUp() {
        const start = panStart.current
        panStart.current = null
        if (start !== null && !start.moved) onSelect(null)
    }

    function handleWheel(event: Konva.KonvaEventObject<WheelEvent>) {
        event.evt.preventDefault()
        const pointer = event.target.getStage()?.getPointerPosition()
        if (!pointer) return
        const factor = event.evt.deltaY < 0 ? 1.1 : 1 / 1.1
        const nextZoom = Math.min(6, Math.max(0.2, zoom * factor))
        const nextScale = fit * nextZoom
        const docX = (pointer.x - offset.x) / scale
        const docY = (pointer.y - offset.y) / scale
        const nextOffsetX = pointer.x - docX * nextScale
        const nextOffsetY = pointer.y - docY * nextScale
        onViewChange({
            zoom: nextZoom,
            pan: {
                x: nextOffsetX - (viewport.width - doc.canvas.width * nextScale) / 2,
                y: nextOffsetY - (viewport.height - doc.canvas.height * nextScale) / 2,
            },
        })
    }

    function registerNode(id: string) {
        return (node: Konva.Node | null) => {
            if (node === null) {
                nodeRefs.current.delete(id)
            } else {
                nodeRefs.current.set(id, node)
            }
        }
    }

    const background = doc.background

    if (!fontsReady) return null

    return (
        <Stage
            ref={stageRef}
            width={Math.max(1, viewport.width)}
            height={Math.max(1, viewport.height)}
            scaleX={scale}
            scaleY={scale}
            x={offset.x}
            y={offset.y}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onWheel={handleWheel}
            data-meme-stage="true">
            <Layer>
                <BackgroundNode
                    background={background}
                    canvas={doc.canvas}
                    imageUrlFor={imageUrlFor}
                    onSourceSize={onSourceSize}
                />
                {doc.layers.map(layer =>
                    layer.kind === 'text' ? (
                        <TextLayerNode
                            key={layer.id}
                            layer={layer}
                            hidden={layer.id === editingId}
                            selected={layer.id === selectedId}
                            fontStacks={fontStacks}
                            bandHeight={layer.background ? textHeight(layer) : 0}
                            registerRef={registerNode(layer.id)}
                            onSelect={onSelect}
                            onEditText={onEditText}
                            onDragStart={handleDragStart}
                            onDragMove={node => handleDragMove(layer, node)}
                            onDragEnd={node => handleDragEnd(layer, node)}
                            onTransformStart={handleTransformStart}
                            onTransformEnd={node => handleTransformEnd(layer, node)}
                        />
                    ) : layer.kind === 'image' ? (
                        <ImageLayerNode
                            key={layer.id}
                            layer={layer}
                            imageUrlFor={imageUrlFor}
                            registerRef={registerNode(layer.id)}
                            onSelect={onSelect}
                            onDragStart={handleDragStart}
                            onDragMove={node => handleDragMove(layer, node)}
                            onDragEnd={node => handleDragEnd(layer, node)}
                            onTransformStart={handleTransformStart}
                            onTransformEnd={node => handleTransformEnd(layer, node)}
                        />
                    ) : (
                        <ShapeLayerNode
                            key={layer.id}
                            layer={layer}
                            registerRef={registerNode(layer.id)}
                            onSelect={onSelect}
                            onDragStart={handleDragStart}
                            onDragMove={node => handleDragMove(layer, node)}
                            onDragEnd={node => handleDragEnd(layer, node)}
                            onTransformStart={handleTransformStart}
                            onTransformEnd={node => handleTransformEnd(layer, node)}
                        />
                    )
                )}
            </Layer>
            <Layer
                listening={false}
                visible={guides.vertical.length > 0 || guides.horizontal.length > 0}>
                {guides.vertical.map(x => (
                    <Line
                        key={`v-${x}`}
                        points={[x, 0, x, doc.canvas.height]}
                        stroke={accentColor}
                        strokeWidth={1 / scale}
                        dash={[6 / scale, 4 / scale]}
                    />
                ))}
                {guides.horizontal.map(y => (
                    <Line
                        key={`h-${y}`}
                        points={[0, y, doc.canvas.width, y]}
                        stroke={accentColor}
                        strokeWidth={1 / scale}
                        dash={[6 / scale, 4 / scale]}
                    />
                ))}
            </Layer>
            <Layer>
                <Transformer
                    ref={transformerRef}
                    borderStroke={accentColor}
                    borderStrokeWidth={Math.min(2, 1 / scale)}
                    anchorStroke={accentColor}
                    anchorFill="#ffffff"
                    anchorSize={Math.min(10, Math.max(6, 7 / scale))}
                    anchorCornerRadius={Math.min(10, Math.max(6, 7 / scale)) / 2}
                    rotateAnchorOffset={24 / scale}
                    rotateAnchorCursor="grab"
                    rotationSnaps={[0, 45, 90, 135, 180, 225, 270, 315]}
                    rotationSnapTolerance={4}
                    keepRatio={selectedLayer?.kind === 'image'}
                    enabledAnchors={
                        selectedLayer?.kind === 'image'
                            ? ['top-left', 'top-right', 'bottom-left', 'bottom-right']
                            : undefined
                    }
                    boundBoxFunc={(oldBox, newBox) => (newBox.width < 12 ? oldBox : newBox)}
                />
            </Layer>
        </Stage>
    )
}

function BackgroundNode({
    background,
    canvas,
    imageUrlFor,
    onSourceSize,
}: {
    readonly background: MemeDocument['background']
    readonly canvas: MemeDocument['canvas']
    readonly imageUrlFor: (assetId: string) => string
    readonly onSourceSize: (size: { width: number; height: number }) => void
}) {
    const image = useHtmlImage(background.kind === 'asset' ? imageUrlFor(background.assetId) : null)
    const reported = useRef<string | null>(null)
    useEffect(() => {
        if (background.kind !== 'asset' || image === null) return
        const key = `${background.assetId}:${image.naturalWidth}x${image.naturalHeight}`
        if (reported.current === key) return
        reported.current = key
        onSourceSize({ width: image.naturalWidth, height: image.naturalHeight })
    }, [background, image, onSourceSize])
    if (background.kind === 'color') {
        return (
            <Rect
                name="meme-background"
                x={0}
                y={0}
                width={canvas.width}
                height={canvas.height}
                fill={background.color}
            />
        )
    }
    if (image === null) {
        return (
            <Rect
                name="meme-background"
                x={0}
                y={0}
                width={canvas.width}
                height={canvas.height}
                fill="#111827"
            />
        )
    }
    const rect = coverRect(image.naturalWidth, image.naturalHeight, canvas.width, canvas.height)
    return (
        <KonvaImage
            name="meme-background"
            image={image}
            x={rect.x}
            y={rect.y}
            width={rect.width}
            height={rect.height}
        />
    )
}

function TextLayerNode({
    layer,
    hidden,
    selected,
    fontStacks,
    bandHeight,
    registerRef,
    onSelect,
    onEditText,
    onDragStart,
    onDragMove,
    onDragEnd,
    onTransformStart,
    onTransformEnd,
}: {
    readonly layer: MemeTextLayer
    readonly hidden: boolean
    readonly selected: boolean
    readonly fontStacks: Record<MemeFontFamily, string>
    readonly bandHeight: number
    readonly registerRef: (node: Konva.Node | null) => void
    readonly onSelect: (layerId: string) => void
    readonly onEditText: (layer: MemeTextLayer) => void
    readonly onDragStart: () => void
    readonly onDragMove: (node: Konva.Node) => void
    readonly onDragEnd: (node: Konva.Node) => void
    readonly onTransformStart: () => void
    readonly onTransformEnd: (node: Konva.Node) => void
}) {
    const strokeWidth = memeLayerStrokeWidth(layer)
    return (
        <Group
            ref={registerRef}
            visible={!hidden}
            name={`meme-layer-${layer.id}`}
            x={layer.x}
            y={layer.y}
            width={layer.width}
            height={Math.max(layer.fontSize, bandHeight)}
            rotation={layer.rotation}
            draggable
            onMouseEnter={event => {
                const stage = event.target.getStage()
                if (stage) stage.container().style.cursor = 'grab'
            }}
            onMouseLeave={event => {
                const stage = event.target.getStage()
                if (stage) stage.container().style.cursor = ''
            }}
            onClick={event => {
                event.cancelBubble = true
                onSelect(layer.id)
            }}
            onTap={event => {
                event.cancelBubble = true
                // Touch has no double-click: a second tap on the selected
                // caption opens its editor, matching the mouse double-click.
                if (selected) {
                    onEditText(layer)
                } else {
                    onSelect(layer.id)
                }
            }}
            onDblClick={event => {
                event.cancelBubble = true
                onSelect(layer.id)
                onEditText(layer)
            }}
            onDragStart={onDragStart}
            onDragMove={event => onDragMove(event.target)}
            onDragEnd={event => onDragEnd(event.target)}
            onTransformStart={onTransformStart}
            onTransformEnd={event => onTransformEnd(event.target)}>
            {layer.background ? (
                <Rect
                    x={0}
                    y={0}
                    width={layer.width}
                    height={bandHeight}
                    fill={layer.background}
                    cornerRadius={layer.fontSize * 0.08}
                />
            ) : null}
            {layer.stroke ? (
                <Text
                    x={0}
                    y={0}
                    width={layer.width}
                    text={memeDisplayText(layer)}
                    fontSize={layer.fontSize}
                    fontFamily={fontStacks[layer.face]}
                    fontStyle={memeFontStyleForText(layer)}
                    align={layer.align}
                    stroke={layer.stroke}
                    strokeWidth={strokeWidth}
                    lineHeight={MEME_TEXT_LINE_HEIGHT}
                />
            ) : null}
            <Text
                x={0}
                y={0}
                width={layer.width}
                text={memeDisplayText(layer)}
                fontSize={layer.fontSize}
                fontFamily={fontStacks[layer.face]}
                fontStyle={memeFontStyleForText(layer)}
                align={layer.align}
                fill={layer.fill}
                lineHeight={MEME_TEXT_LINE_HEIGHT}
            />
        </Group>
    )
}

function ImageLayerNode({
    layer,
    imageUrlFor,
    registerRef,
    onSelect,
    onDragStart,
    onDragMove,
    onDragEnd,
    onTransformStart,
    onTransformEnd,
}: {
    readonly layer: MemeImageLayer
    readonly imageUrlFor: (assetId: string) => string
    readonly registerRef: (node: Konva.Node | null) => void
    readonly onSelect: (layerId: string) => void
    readonly onDragStart: () => void
    readonly onDragMove: (node: Konva.Node) => void
    readonly onDragEnd: (node: Konva.Node) => void
    readonly onTransformStart: () => void
    readonly onTransformEnd: (node: Konva.Node) => void
}) {
    const image = useHtmlImage(imageUrlFor(layer.assetId))
    if (image === null) return null
    return (
        <KonvaImage
            ref={registerRef}
            name={`meme-layer-${layer.id}`}
            image={image}
            x={layer.x}
            y={layer.y}
            width={layer.width}
            height={layer.height}
            rotation={layer.rotation}
            draggable
            onMouseEnter={event => {
                const stage = event.target.getStage()
                if (stage) stage.container().style.cursor = 'grab'
            }}
            onMouseLeave={event => {
                const stage = event.target.getStage()
                if (stage) stage.container().style.cursor = ''
            }}
            onClick={event => {
                event.cancelBubble = true
                onSelect(layer.id)
            }}
            onTap={event => {
                event.cancelBubble = true
                onSelect(layer.id)
            }}
            onDragStart={onDragStart}
            onDragMove={event => onDragMove(event.target)}
            onDragEnd={event => onDragEnd(event.target)}
            onTransformStart={onTransformStart}
            onTransformEnd={event => onTransformEnd(event.target)}
        />
    )
}

function ShapeLayerNode({
    layer,
    registerRef,
    onSelect,
    onDragStart,
    onDragMove,
    onDragEnd,
    onTransformStart,
    onTransformEnd,
}: {
    readonly layer: MemeShapeLayer
    readonly registerRef: (node: Konva.Node | null) => void
    readonly onSelect: (layerId: string) => void
    readonly onDragStart: () => void
    readonly onDragMove: (node: Konva.Node) => void
    readonly onDragEnd: (node: Konva.Node) => void
    readonly onTransformStart: () => void
    readonly onTransformEnd: (node: Konva.Node) => void
}) {
    return (
        <Group
            ref={registerRef}
            name={`meme-layer-${layer.id}`}
            x={layer.x}
            y={layer.y}
            width={layer.width}
            height={layer.height}
            rotation={layer.rotation}
            draggable
            onMouseEnter={event => {
                const stage = event.target.getStage()
                if (stage) stage.container().style.cursor = 'grab'
            }}
            onMouseLeave={event => {
                const stage = event.target.getStage()
                if (stage) stage.container().style.cursor = ''
            }}
            onClick={event => {
                event.cancelBubble = true
                onSelect(layer.id)
            }}
            onTap={event => {
                event.cancelBubble = true
                onSelect(layer.id)
            }}
            onDragStart={onDragStart}
            onDragMove={event => onDragMove(event.target)}
            onDragEnd={event => onDragEnd(event.target)}
            onTransformStart={onTransformStart}
            onTransformEnd={event => onTransformEnd(event.target)}>
            {layer.shape === 'rect' ? (
                <Rect
                    x={0}
                    y={0}
                    width={layer.width}
                    height={layer.height}
                    cornerRadius={8}
                    fill={layer.fill ?? undefined}
                    stroke={layer.stroke ?? undefined}
                    strokeWidth={layer.stroke ? layer.strokeWidth : 0}
                />
            ) : layer.shape === 'circle' ? (
                <Ellipse
                    x={layer.width / 2}
                    y={layer.height / 2}
                    radiusX={Math.max(1, layer.width / 2)}
                    radiusY={Math.max(1, layer.height / 2)}
                    fill={layer.fill ?? undefined}
                    stroke={layer.stroke ?? undefined}
                    strokeWidth={layer.stroke ? layer.strokeWidth : 0}
                />
            ) : (
                <Line
                    points={[0, layer.height / 2, layer.width, layer.height / 2]}
                    stroke={layer.stroke ?? layer.fill ?? '#ef4444'}
                    strokeWidth={Math.max(2, layer.strokeWidth)}
                    lineCap="round"
                    hitStrokeWidth={Math.max(18, layer.strokeWidth + 12)}
                />
            )}
        </Group>
    )
}
