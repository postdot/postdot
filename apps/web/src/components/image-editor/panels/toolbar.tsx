import {
    type CropState,
    mirror,
    resetCrop,
    type ShapeKind,
    type StrokeTool,
    type Size,
    toCrop,
    turnLeft,
} from '@postdot/image-model'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowUpIcon } from '@solar-icons/react/linear/alt-arrow-up'
import { CropMinimalisticIcon } from '@solar-icons/react/linear/crop-minimalistic'
import { CursorIcon } from '@solar-icons/react/linear/cursor'
import { FlipHorizontalIcon } from '@solar-icons/react/linear/flip-horizontal'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { HandIcon } from '@solar-icons/react/linear/hand'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { RotateAnticlockwiseIcon } from '@solar-icons/react/linear/rotate-anticlockwise'
import { SmileCircleIcon } from '@solar-icons/react/linear/smile-circle'
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic'
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'

import PublicationEmojiPicker from '@/components/publication-emoji-picker'
import { api, type MediaReference } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import type { Tool } from '../canvas/image-canvas'
import type { History } from '../model/use-history'
import { DRAW_TOOLS } from './draw-panel'
import { ArrowIcon, BlurIcon, EllipseIcon, LineIcon, RectangleIcon, TextIcon } from './editor-icons'
import { keepFocus } from './section'

export const TOOL_KEYS: Record<string, Tool> = {
    v: 'select',
    h: 'hand',
    t: 'text',
    r: 'rect',
    o: 'ellipse',
    l: 'line',
    a: 'arrow',
    b: 'blur',
    p: 'pen',
    d: 'brush',
    e: 'eraser',
}

const SHAPES: [ShapeKind, () => string, ComponentType, string][] = [
    ['rect', () => m.image_rectangle_label(), RectangleIcon, 'R'],
    ['ellipse', () => m.image_circle_label(), EllipseIcon, 'O'],
    ['line', () => m.image_line_label(), LineIcon, 'L'],
    ['arrow', () => m.image_arrow_label(), ArrowIcon, 'A'],
]

const floating =
    'absolute bottom-4 left-1/2 z-10 flex max-w-[calc(100%-1rem)] -translate-x-1/2 items-center gap-0.5 rounded-lg bg-surface-overlay p-1 shadow-overlay sm:gap-1'

interface ToolbarProps {
    readonly tool: Tool
    readonly projectId: string
    readonly canCrop: boolean
    readonly onTool: (tool: Tool) => void
    readonly onCrop: () => void
    readonly onAddFiles: (files: File[]) => void
    readonly onAddAsset: (assetId: string) => void
    readonly onAddEmoji: (emoji: string) => void
}

export function Toolbar({
    tool,
    projectId,
    canCrop,
    onTool,
    onCrop,
    onAddFiles,
    onAddAsset,
    onAddEmoji,
}: ToolbarProps) {
    // The shape button keeps the last shape drawn, one press away.
    const [shape, setShape] = useState<ShapeKind>('rect')
    const active = SHAPES.find(([kind]) => kind === tool)?.[0] ?? shape
    const [, name, ShapeIcon, key] = SHAPES.find(([kind]) => kind === active)!
    const [lastStroke, setLastStroke] = useState<StrokeTool | 'pen'>('pencil')
    // Also when it was taken with its key.
    const drawn = DRAW_TOOLS.find(([kind]) => kind === tool)?.[0]
    if (drawn !== undefined && drawn !== lastStroke) setLastStroke(drawn)
    const stroke = drawn ?? lastStroke
    const [, strokeName, strokeIcon, strokeKey] = DRAW_TOOLS.find(([kind]) => kind === stroke)!
    const [emojiOpen, setEmojiOpen] = useState(false)

    const button = (value: Tool, label: string, icon: ReactNode, shortcut: string) => (
        <IconButton
            type="button"
            variant="ghost"
            size="icon-lg"
            label={label}
            shortcut={shortcut}
            aria-pressed={tool === value}
            data-image-tool={value}
            className="aria-pressed:bg-action! aria-pressed:text-action-foreground! [&_svg]:size-5!"
            onMouseDown={keepFocus}
            onClick={() => onTool(value)}>
            {icon}
        </IconButton>
    )

    return (
        <div role="toolbar" aria-label={m.image_tools_label()} className={floating}>
            {button('select', m.image_tool_select_label(), <CursorIcon aria-hidden="true" />, 'V')}
            <span className="max-md:hidden">
                {button('hand', m.image_tool_hand_label(), <HandIcon aria-hidden="true" />, 'H')}
            </span>
            {button('text', m.image_text_label(), <TextIcon />, 'T')}
            {button(active, name(), <ShapeIcon />, key)}
            <ToolMenu
                label={m.image_shapes_label()}
                name="shapes"
                tools={SHAPES.map(([kind, label, Icon, shortcut]) => [
                    kind,
                    label(),
                    <Icon key={kind} />,
                    shortcut,
                ])}
                onTool={kind => {
                    setShape(kind)
                    onTool(kind)
                }}
            />
            {button(stroke, strokeName(), strokeIcon, strokeKey)}
            <ToolMenu
                label={m.image_draw_label()}
                name="strokes"
                tools={DRAW_TOOLS.map(([kind, label, icon, shortcut]) => [
                    kind,
                    label(),
                    icon,
                    shortcut,
                ])}
                onTool={onTool}
            />
            {button('blur', m.image_blur_label(), <BlurIcon />, 'B')}
            <ImagePicker projectId={projectId} onFiles={onAddFiles} onAsset={onAddAsset} />
            <Popover open={emojiOpen} onOpenChange={setEmojiOpen}>
                <PopoverTrigger
                    render={
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-lg"
                            label={m.image_add_emoji()}
                            className="[&_svg]:size-5!"
                        />
                    }>
                    <SmileCircleIcon aria-hidden="true" />
                </PopoverTrigger>
                <PopoverContent padded={false} side="top" align="center">
                    <PublicationEmojiPicker
                        onSelect={emoji => {
                            onAddEmoji(emoji)
                            setEmojiOpen(false)
                        }}
                    />
                </PopoverContent>
            </Popover>
            <IconButton
                type="button"
                variant="ghost"
                size="icon-lg"
                label={m.image_crop_label()}
                shortcut="C"
                disabled={!canCrop}
                className="[&_svg]:size-5!"
                onClick={onCrop}>
                <CropMinimalisticIcon aria-hidden="true" />
            </IconButton>
        </div>
    )
}

/** The other tools of a kind, from the small arrow beside the last one used. */
function ToolMenu<Kind extends Tool>({
    label,
    name,
    tools,
    onTool,
}: {
    readonly label: string
    readonly name: string
    readonly tools: readonly (readonly [Kind, string, ReactNode, string])[]
    readonly onTool: (tool: Kind) => void
}) {
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <Button
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        aria-label={label}
                        data-image-tools={name}
                        className="-ms-1 w-5"
                    />
                }>
                <AltArrowUpIcon aria-hidden="true" className="size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="center" className="min-w-40">
                {tools.map(([kind, toolName, icon, shortcut]) => (
                    <DropdownMenuItem key={kind} onClick={() => onTool(kind)}>
                        {icon}
                        {toolName}
                        <DropdownMenuShortcut className="max-md:hidden">
                            {shortcut}
                        </DropdownMenuShortcut>
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

/** What one press does to a crop; the ratio and the angle are in the panel. */
export function CropToolbar({
    history,
    natural,
}: {
    readonly history: History<CropState>
    readonly natural: Size
}) {
    const { frame } = history.document
    const whole = toCrop(frame, natural) === null
    const button = (
        label: string,
        icon: ReactNode,
        change: (state: CropState) => CropState,
        disabled = false
    ) => (
        <IconButton
            type="button"
            variant="ghost"
            size="icon-lg"
            label={label}
            disabled={disabled}
            className="[&_svg]:size-5!"
            onMouseDown={keepFocus}
            onClick={() => history.update(change)}>
            {icon}
        </IconButton>
    )
    return (
        <div role="toolbar" aria-label={m.image_crop_label()} className={floating}>
            {button(
                m.media_editor_rotate_left(),
                <RotateAnticlockwiseIcon aria-hidden="true" />,
                turnLeft
            )}
            {button(m.media_editor_flip(), <FlipHorizontalIcon aria-hidden="true" />, mirror)}
            {button(
                m.media_editor_reset(),
                <RefreshIcon aria-hidden="true" />,
                state => resetCrop(state, natural),
                whole
            )}
        </div>
    )
}

function ImagePicker({
    projectId,
    onFiles,
    onAsset,
}: {
    readonly projectId: string
    readonly onFiles: (files: File[]) => void
    readonly onAsset: (assetId: string) => void
}) {
    const [open, setOpen] = useState(false)
    const [media, setMedia] = useState<MediaReference[] | null>(null)
    const input = useRef<HTMLInputElement>(null)

    useEffect(() => {
        if (!open || media !== null) return
        let active = true
        api.listMedia(projectId, { limit: 60 })
            .then(result => result.media)
            .catch(() => [])
            .then(items => {
                if (!active) return
                setMedia(
                    items.filter(item =>
                        item.representations.some(entry => entry.family === 'image')
                    )
                )
            })
        return () => {
            active = false
        }
    }, [open, media, projectId])

    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger
                render={
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-lg"
                        label={m.image_add_image()}
                        className="[&_svg]:size-5!"
                    />
                }>
                <GalleryAddIcon aria-hidden="true" />
            </PopoverTrigger>
            <PopoverContent side="top" align="center" className="grid w-72 gap-3">
                <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                        setOpen(false)
                        input.current?.click()
                    }}>
                    <UploadMinimalisticIcon aria-hidden="true" />
                    {m.media_upload_image()}
                </Button>
                <div
                    className={cn(
                        'grid max-h-64 grid-cols-3 gap-1.5 overflow-y-auto',
                        media?.length === 0 && 'hidden'
                    )}>
                    {media === null
                        ? Array.from({ length: 6 }, (_, index) => (
                              <div
                                  key={index}
                                  className="aspect-square animate-pulse rounded-md bg-surface-inset"
                              />
                          ))
                        : media.map(item => (
                              <button
                                  key={item.asset.id}
                                  type="button"
                                  aria-label={item.asset.originalFilename}
                                  className="aspect-square overflow-hidden rounded-md bg-surface-inset outline-none hover:opacity-80 focus-visible:ring-2 focus-visible:ring-ring"
                                  onClick={() => {
                                      setOpen(false)
                                      onAsset(item.asset.id)
                                  }}>
                                  <img
                                      alt=""
                                      loading="lazy"
                                      src={api.mediaContentUrl(
                                          projectId,
                                          item.asset.id,
                                          'thumbnail'
                                      )}
                                      className="size-full object-cover"
                                  />
                              </button>
                          ))}
                </div>
            </PopoverContent>
            <input
                ref={input}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={event => {
                    onFiles([...(event.target.files ?? [])])
                    event.target.value = ''
                }}
            />
        </Popover>
    )
}
