import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeOffIcon } from '@solar-icons/react/linear/eye-off'
import { LockKeyholeMinimalisticIcon } from '@solar-icons/react/linear/lock-keyhole-minimalistic'
import { LockKeyholeMinimalisticUnlockedIcon } from '@solar-icons/react/linear/lock-keyhole-minimalistic-unlocked'
import { useRef, useState, type PointerEvent } from 'react'

import * as m from '@/paraglide/messages.js'

import { patchLayers } from '../canvas/image-canvas'
import type { LayerImages } from '../canvas/layer-images'
import { basePhoto, moveToIndex, type ImageDocument, type Layer } from '../model/image-document'
import type { History } from '../model/use-history'
import { ArrowIcon, BlurIcon, EllipseIcon, LineIcon, RectangleIcon, TextIcon } from './editor-icons'

const ROW = 36

export function layerName(layer: Layer, isPhoto: boolean): string {
    if (layer.kind === 'text') return layer.text.trim().split('\n')[0] || m.image_text_label()
    if (layer.kind === 'image') return isPhoto ? m.image_photo_label() : m.image_picture_label()
    if (layer.kind === 'blur') return m.image_blur_label()
    if (layer.shape === 'rect') return m.image_rectangle_label()
    if (layer.shape === 'ellipse') return m.image_circle_label()
    return layer.shape === 'line' ? m.image_line_label() : m.image_arrow_label()
}

const SHAPE_ICONS = {
    rect: RectangleIcon,
    ellipse: EllipseIcon,
    line: LineIcon,
    arrow: ArrowIcon,
}

interface LayersPanelProps {
    readonly history: History<ImageDocument>
    readonly images: LayerImages
    readonly selection: readonly string[]
    readonly onSelect: (ids: string[]) => void
}

/** The objects, top first. Drag a row to restack it. */
export function LayersPanel({ history, images, selection, onSelect }: LayersPanelProps) {
    const { layers } = history.document
    const photo = basePhoto(history.document)
    const rows = layers.toReversed()
    const [drag, setDrag] = useState<{ id: string; dy: number } | null>(null)
    const start = useRef<{ y: number; index: number } | null>(null)

    const last = rows.length - (photo ? 2 : 1)
    const target = (dy: number) =>
        Math.min(last, Math.max(0, (start.current?.index ?? 0) + Math.round(dy / ROW)))

    function onPointerDown(event: PointerEvent<HTMLElement>, layer: Layer, index: number) {
        if (event.button !== 0 || (event.target as Element).closest('[data-row-action]')) return
        if (event.shiftKey) {
            onSelect(
                selection.includes(layer.id)
                    ? selection.filter(id => id !== layer.id)
                    : [...selection, layer.id]
            )
            return
        }
        onSelect([layer.id])
        if (layer === photo) return
        start.current = { y: event.clientY, index }
        event.currentTarget.setPointerCapture(event.pointerId)
    }

    function drop() {
        if (start.current && drag) {
            const to = target(drag.dy)
            if (to !== start.current.index)
                history.update(current => moveToIndex(current, drag.id, layers.length - 1 - to))
        }
        start.current = null
        setDrag(null)
    }

    if (rows.length === 0)
        return <p className="px-2 text-xs text-muted-foreground">{m.image_empty_hint()}</p>
    return (
        <ul className="grid" aria-label={m.image_layers_label()}>
            {rows.map((layer, index) => {
                const isPhoto = layer === photo
                const name = layerName(layer, isPhoto)
                const selected = selection.includes(layer.id)
                const dragged = drag?.id === layer.id
                const Icon =
                    layer.kind === 'shape'
                        ? SHAPE_ICONS[layer.shape]
                        : layer.kind === 'blur'
                          ? BlurIcon
                          : TextIcon
                let shift = 0
                if (drag && start.current && !dragged) {
                    const [from, to] = [start.current.index, target(drag.dy)]
                    if (index > from && index <= to) shift = -ROW
                    if (index < from && index >= to) shift = ROW
                }
                const toggle = (patch: Partial<Pick<Layer, 'hidden' | 'locked'>>) =>
                    history.update(current => patchLayers(current, [layer.id], () => patch))
                return (
                    <li
                        key={layer.id}
                        style={{
                            height: ROW,
                            transform: dragged
                                ? `translateY(${drag.dy}px)`
                                : `translateY(${shift}px)`,
                        }}
                        className={cn(
                            'group/layer relative flex touch-pan-y items-center gap-2 rounded-md ps-2 pe-1 text-xs select-none',
                            drag && !dragged && 'transition-transform duration-150',
                            dragged && 'z-10 bg-surface-raised shadow-overlay',
                            selected ? 'bg-surface-selected' : 'hover:bg-surface-hover',
                            layer.hidden && 'text-muted-foreground'
                        )}
                        onPointerDown={event => onPointerDown(event, layer, index)}
                        onPointerMove={event => {
                            if (start.current === null) return
                            const dy = event.clientY - start.current.y
                            if (drag || Math.abs(dy) > 4) setDrag({ id: layer.id, dy })
                        }}
                        onPointerUp={drop}
                        onPointerCancel={() => {
                            start.current = null
                            setDrag(null)
                        }}>
                        <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
                            {layer.kind === 'image' ? (
                                <img
                                    alt=""
                                    draggable={false}
                                    src={images.urlFor(layer.assetId)}
                                    className="size-5 rounded-sm object-cover"
                                />
                            ) : (
                                <Icon />
                            )}
                        </span>
                        <button
                            type="button"
                            aria-pressed={selected}
                            className="min-w-0 flex-1 cursor-default truncate rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            // Pointers select on press, above; this answers the keyboard.
                            onClick={event => {
                                if (event.detail === 0) onSelect([layer.id])
                            }}>
                            {name}
                        </button>
                        <span data-row-action="true" className="flex">
                            <IconButton
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                tooltip={false}
                                label={`${layer.locked ? m.image_unlock_label() : m.image_lock_label()}, ${name}`}
                                className={cn(
                                    'text-muted-foreground',
                                    !layer.locked &&
                                        'opacity-0 group-hover/layer:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'
                                )}
                                onClick={() => toggle({ locked: !layer.locked })}>
                                {layer.locked ? (
                                    <LockKeyholeMinimalisticIcon aria-hidden="true" />
                                ) : (
                                    <LockKeyholeMinimalisticUnlockedIcon aria-hidden="true" />
                                )}
                            </IconButton>
                            <IconButton
                                type="button"
                                variant="ghost"
                                size="icon-xs"
                                tooltip={false}
                                label={`${layer.hidden ? m.image_show_label() : m.image_hide_label()}, ${name}`}
                                className={cn(
                                    'text-muted-foreground',
                                    !layer.hidden &&
                                        'opacity-0 group-hover/layer:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'
                                )}
                                onClick={() => toggle({ hidden: !layer.hidden })}>
                                {layer.hidden ? (
                                    <EyeOffIcon aria-hidden="true" />
                                ) : (
                                    <EyeIcon aria-hidden="true" />
                                )}
                            </IconButton>
                        </span>
                    </li>
                )
            })}
        </ul>
    )
}
