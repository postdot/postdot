import {
    basePhoto,
    groupsAround,
    type ImageDocument,
    type Layer,
    MAX_NAME,
    patchLayers,
    placeAbove,
    renameLayers,
    stackRows,
    type StackRow,
} from '@postdot/image-model'
import { ContextMenu, ContextMenuTrigger } from '@postdot/ui/components/context-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeOffIcon } from '@solar-icons/react/linear/eye-off'
import { LockKeyholeMinimalisticIcon } from '@solar-icons/react/linear/lock-keyhole-minimalistic'
import { LockKeyholeMinimalisticUnlockedIcon } from '@solar-icons/react/linear/lock-keyhole-minimalistic-unlocked'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { PenToolIcon } from '@solar-icons/react/linear/pen-tool'
import { useRef, useState, type PointerEvent, type ReactNode } from 'react'

import * as m from '@/paraglide/messages.js'

import { sourceOf, type LayerImages } from '../canvas/layer-images'
import type { History } from '../model/use-history'
import { ArrowIcon, BlurIcon, EllipseIcon, LineIcon, RectangleIcon, TextIcon } from './editor-icons'

const ROW = 36

export function layerName(layer: Layer, isPhoto: boolean): string {
    if (layer.name !== null) return layer.name
    if (layer.kind === 'text') return layer.text.trim().split('\n')[0] || m.image_text_label()
    if (layer.kind === 'image') return isPhoto ? m.image_photo_label() : m.image_picture_label()
    if (layer.kind === 'vector' || layer.kind === 'drawing') return m.image_drawing_label()
    if (layer.kind === 'blur') return m.image_blur_label()
    if (layer.kind === 'path') return m.image_path_label()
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
    /** The actions on the picked layers, opened from a row. */
    readonly menu: ReactNode
    /** The picked row is being named. */
    readonly renaming: boolean
    readonly onRename: (renaming: boolean) => void
    readonly onSelect: (ids: string[]) => void
}

/**
 * The objects, top first. Drag a row to restack it, or into a group and out of it. F2 or a double
 * click names it.
 */
export function LayersPanel({
    history,
    images,
    selection,
    menu,
    renaming,
    onRename,
    onSelect,
}: LayersPanelProps) {
    const photo = basePhoto(history.document)
    const [shut, setShut] = useState<ReadonlySet<string>>(new Set())
    // What is being named is shown, whatever was closed around it.
    const around = renaming
        ? groupsAround(history.document, selection).filter(({ id }) => shut.has(id))
        : []
    const closed =
        around.length === 0
            ? shut
            : new Set([...shut].filter(key => !around.some(({ id }) => id === key)))
    const rows = stackRows(history.document, closed)
    const [drag, setDrag] = useState<{ index: number; count: number; dy: number } | null>(null)
    const start = useRef<{ y: number; index: number } | null>(null)

    // The rows a drag takes along, and where they may land among the others.
    const countAt = (index: number) => {
        const { group } = rows[index]!
        if (group === null) return 1
        return 1 + rows.filter(({ path }) => path.some(({ id }) => id === group.id)).length
    }
    const target = ({ index, count, dy }: NonNullable<typeof drag>) =>
        Math.min(rows.length - count - (photo ? 1 : 0), Math.max(0, index + Math.round(dy / ROW)))

    function onPointerDown(event: PointerEvent<HTMLElement>, row: StackRow, index: number) {
        if ((event.target as Element).closest('[data-row-action]')) return
        const ids = row.layers.map(layer => layer.id)
        const picked = ids.every(id => selection.includes(id))
        if (event.button === 2) {
            if (!picked) onSelect(ids)
            return
        }
        if (event.button !== 0) return
        if (event.shiftKey || event.ctrlKey || event.metaKey) {
            onSelect(
                picked
                    ? selection.filter(id => !ids.includes(id))
                    : [...new Set([...selection, ...ids])]
            )
            return
        }
        onSelect(ids)
        if (row.layers[0] === photo) return
        start.current = { y: event.clientY, index }
        event.currentTarget.setPointerCapture(event.pointerId)
    }

    function drop() {
        if (drag) {
            const to = target(drag)
            const moving = rows[drag.index]!
            const rest = rows.filter(
                (_, index) => index < drag.index || index >= drag.index + drag.count
            )
            if (to !== drag.index) {
                const below = rest[to]
                const above = rest[to - 1]
                // Above the row of a group is outside it; between its members is inside. Under
                // the last member of its own group, a row is still in it.
                const own = moving.path.at(-1)
                const stays = own && above?.path.some(({ id }) => id === own.id)
                const open = below?.path ?? []
                const into = stays && open.length < moving.path.length ? moving.path : open
                history.update(current =>
                    placeAbove(
                        current,
                        moving.layers.map(layer => layer.id),
                        below?.layers[0]?.id ?? null,
                        into
                    )
                )
            }
        }
        start.current = null
        setDrag(null)
    }

    if (rows.length === 0)
        return <p className="px-2 text-xs text-muted-foreground">{m.image_empty_hint()}</p>
    return (
        <ContextMenu>
            <ContextMenuTrigger
                render={<ul className="grid grid-cols-1" aria-label={m.image_layers_label()} />}>
                {rows.map((row, index) => {
                    const [layer] = row.layers as [Layer]
                    const { group } = row
                    const isPhoto = layer === photo
                    const name = group
                        ? (group.name ?? m.image_group_label())
                        : layerName(layer, isPhoto)
                    const selected = row.layers.every(item => selection.includes(item.id))
                    const naming = renaming && selected && row.layers.length === selection.length
                    const dragged =
                        drag !== null && index >= drag.index && index < drag.index + drag.count
                    const hidden = row.layers.every(item => item.hidden)
                    const locked = row.layers.every(item => item.locked)
                    let shift = dragged ? drag.dy : 0
                    if (drag && !dragged) {
                        const to = target(drag)
                        if (index > drag.index && index < to + drag.count) shift = -ROW * drag.count
                        if (index < drag.index && index >= to) shift = ROW * drag.count
                    }
                    const toggle = (patch: Partial<Pick<Layer, 'hidden' | 'locked'>>) =>
                        history.update(current =>
                            patchLayers(
                                current,
                                row.layers.map(item => item.id),
                                () => patch
                            )
                        )
                    return (
                        <li
                            key={row.key}
                            data-layer-row={
                                group ? 'group' : row.path.length > 0 ? 'member' : 'layer'
                            }
                            style={{
                                height: ROW,
                                transform: `translateY(${shift}px)`,
                                // Deep in, the name keeps most of the width.
                                paddingInlineStart: 8 + Math.min(row.path.length, 5) * 14,
                            }}
                            className={cn(
                                'group/layer relative flex touch-pan-y items-center gap-2 rounded-md pe-1 text-xs select-none',
                                drag && !dragged && 'transition-transform duration-150',
                                dragged && 'z-10 bg-surface-raised shadow-overlay',
                                selected ? 'bg-surface-selected' : 'hover:bg-surface-hover',
                                hidden && 'text-muted-foreground'
                            )}
                            onPointerDown={event => onPointerDown(event, row, index)}
                            // A press is held by the row, for the drag: so are its clicks.
                            onDoubleClick={event => {
                                if (!(event.target as Element).closest('[data-row-action]'))
                                    onRename(true)
                            }}
                            onPointerMove={event => {
                                if (start.current === null) return
                                const dy = event.clientY - start.current.y
                                if (drag || Math.abs(dy) > 4) {
                                    const from = start.current.index
                                    setDrag({ index: from, count: countAt(from), dy })
                                }
                            }}
                            onPointerUp={drop}
                            onPointerCancel={() => {
                                start.current = null
                                setDrag(null)
                            }}>
                            {group ? (
                                <button
                                    type="button"
                                    data-row-action="true"
                                    aria-label={name}
                                    aria-expanded={!closed.has(group.id)}
                                    className="flex size-5 shrink-0 items-center justify-center rounded-sm text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    onClick={() => {
                                        const next = new Set(closed)
                                        if (!next.delete(group.id)) next.add(group.id)
                                        setShut(next)
                                    }}>
                                    <AltArrowDownIcon
                                        aria-hidden="true"
                                        className={cn(
                                            'size-3.5 transition-transform',
                                            closed.has(group.id) && '-rotate-90 rtl:rotate-90'
                                        )}
                                    />
                                </button>
                            ) : (
                                <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground [&_svg]:size-4">
                                    <LayerMark layer={layer} images={images} />
                                </span>
                            )}
                            {naming ? (
                                <NameField
                                    label={m.channel_rename()}
                                    name={name}
                                    onDone={typed => {
                                        onRename(false)
                                        if (typed === null || typed.trim() === name) return
                                        history.update(current =>
                                            renameLayers(
                                                current,
                                                row.layers.map(item => item.id),
                                                typed
                                            )
                                        )
                                    }}
                                />
                            ) : (
                                <button
                                    type="button"
                                    aria-pressed={selected}
                                    className="min-w-0 flex-1 cursor-default truncate rounded-sm text-start outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                    // Pointers select on press, above; this answers the keyboard.
                                    onClick={event => {
                                        if (event.detail === 0)
                                            onSelect(row.layers.map(item => item.id))
                                    }}>
                                    {name}
                                </button>
                            )}
                            <span data-row-action="true" className="flex">
                                <IconButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-xs"
                                    tooltip={false}
                                    label={`${locked ? m.image_unlock_label() : m.image_lock_label()}, ${name}`}
                                    className={cn(
                                        'text-muted-foreground',
                                        !locked &&
                                            'opacity-0 group-hover/layer:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100'
                                    )}
                                    onClick={() => toggle({ locked: !locked })}>
                                    {locked ? (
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
                                    label={`${hidden ? m.image_show_label() : m.image_hide_label()}, ${name}`}
                                    className="text-muted-foreground"
                                    onClick={() => toggle({ hidden: !hidden })}>
                                    {hidden ? (
                                        <EyeOffIcon aria-hidden="true" />
                                    ) : (
                                        <EyeIcon aria-hidden="true" />
                                    )}
                                </IconButton>
                            </span>
                        </li>
                    )
                })}
            </ContextMenuTrigger>
            {menu}
        </ContextMenu>
    )
}

/** The name of a row, while it is typed. Enter or leaving keeps it, Escape does not. */
function NameField({
    label,
    name,
    onDone,
}: {
    readonly label: string
    readonly name: string
    readonly onDone: (typed: string | null) => void
}) {
    const done = useRef(false)
    const finish = (typed: string | null) => {
        if (done.current) return
        done.current = true
        onDone(typed)
    }
    return (
        <input
            data-row-action="true"
            aria-label={label}
            defaultValue={name}
            maxLength={MAX_NAME}
            dir="auto"
            ref={input => {
                if (input && document.activeElement !== input && !done.current) {
                    input.focus()
                    input.select()
                }
            }}
            className="h-7 min-w-0 flex-1 rounded-sm bg-surface-control px-1 outline-none ring-2 ring-ring"
            onBlur={event => finish(event.currentTarget.value)}
            onKeyDown={event => {
                event.stopPropagation()
                if (event.key === 'Enter') finish(event.currentTarget.value)
                if (event.key === 'Escape') finish(null)
            }}
        />
    )
}

function LayerMark({ layer, images }: { readonly layer: Layer; readonly images: LayerImages }) {
    if (layer.kind === 'image' || layer.kind === 'vector')
        return (
            <img
                alt=""
                draggable={false}
                src={images.urlFor(sourceOf(layer))}
                className={cn(
                    'size-5 rounded-sm',
                    layer.kind === 'image' ? 'object-cover' : 'object-contain'
                )}
            />
        )
    if (layer.kind === 'drawing') return <PenIcon aria-hidden="true" />
    if (layer.kind === 'path') return <PenToolIcon aria-hidden="true" />
    const Icon =
        layer.kind === 'shape'
            ? SHAPE_ICONS[layer.shape]
            : layer.kind === 'blur'
              ? BlurIcon
              : TextIcon
    return <Icon />
}
