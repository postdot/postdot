import { Button } from '@postdot/ui/components/button'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { cn } from '@postdot/ui/lib/utils'
import { AddIcon } from '@solar-icons/react/linear/add'
import { AlignBottomIcon } from '@solar-icons/react/linear/align-bottom'
import { AlignHorizontalCenterIcon } from '@solar-icons/react/linear/align-horizontal-center'
import { AlignLeftIcon } from '@solar-icons/react/linear/align-left'
import { AlignRightIcon } from '@solar-icons/react/linear/align-right'
import { AlignTopIcon } from '@solar-icons/react/linear/align-top'
import { AlignVerticalCenterIcon } from '@solar-icons/react/linear/align-vertical-center'
import { CropMinimalisticIcon } from '@solar-icons/react/linear/crop-minimalistic'
import { MinusIcon } from '@solar-icons/react/linear/minus'
import { TextAlignCenterIcon } from '@solar-icons/react/linear/text-align-center'
import { TextAlignLeftIcon } from '@solar-icons/react/linear/text-align-left'
import { TextAlignRightIcon } from '@solar-icons/react/linear/text-align-right'
import { TextBoldIcon } from '@solar-icons/react/linear/text-bold'
import { TextItalicIcon } from '@solar-icons/react/linear/text-italic'
import type { ReactNode } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import * as m from '@/paraglide/messages.js'

import { ColorField, type ColorEdits } from './color-picker'
import { AngleIcon, LineHeightIcon, OpacityIcon, RadiusIcon, ThicknessIcon } from './editor-icons'
import { boundsOf, rotatePlacedBox } from './geometry'
import { boxOf, patchLayers } from './image-canvas'
import {
    basePhoto,
    clampPage,
    isOpenShape,
    matchPreset,
    MAX_FONT_SIZE,
    MAX_PAGE_SIZE,
    MIN_FONT_SIZE,
    MIN_PAGE_SIZE,
    PAGE_PRESETS,
    resizePage,
    scaledType,
    textStyle,
    type FontId,
    type ImageDocument,
    type ImageLayer,
    type Layer,
    type LayerPatch,
    type PagePreset,
    type ShapeLayer,
    type Size,
    type TextLayer,
    type TextStyle,
} from './image-document'
import { NumberField } from './number-field'
import { fitText, FONT_IDS, FONT_NAMES, layerHeight, loadFont } from './text-layout'
import type { DocumentHistory } from './use-document-history'

interface InspectorProps {
    readonly history: DocumentHistory
    readonly selected: readonly Layer[]
    readonly original: Size | null
    readonly used: readonly string[]
    readonly ink: string
    readonly onCrop: (id: string) => void
}

/** The properties of what is selected, or of the page when nothing is. */
export function Inspector({ history, selected, original, used, ink, onCrop }: InspectorProps) {
    const single = selected.length === 1 ? selected[0]! : null
    if (selected.length === 0) return <PageProperties {...{ history, original, used, onCrop }} />
    return (
        <>
            <Arrange history={history} selected={selected} />
            {single ? (
                <>
                    <Placement history={history} layer={single} />
                    {single.kind === 'text' ? (
                        <TextProperties {...{ history, used, ink }} layer={single} />
                    ) : single.kind === 'shape' ? (
                        <ShapeProperties {...{ history, used }} layer={single} />
                    ) : (
                        <ImageProperties history={history} layer={single} onCrop={onCrop} />
                    )}
                </>
            ) : (
                <Section>
                    <Opacity history={history} layers={selected} />
                </Section>
            )}
        </>
    )
}

function Section({
    title,
    action,
    className,
    children,
}: {
    readonly className?: string
    readonly title?: string
    readonly action?: ReactNode
    readonly children?: ReactNode
}) {
    return (
        <section className={cn('grid gap-2', className)}>
            {title ? (
                <div className="flex h-7 items-center justify-between">
                    <h3 className="text-xs font-medium">{title}</h3>
                    {action}
                </div>
            ) : null}
            {children}
        </section>
    )
}

const row = 'grid grid-cols-2 gap-2'

/** Edits one layer; `fitText` keeps automatic text boxes on their text. */
function edit(history: DocumentHistory, layer: Layer, patch: LayerPatch, key?: string) {
    history.apply(
        current =>
            patchLayers(current, [layer.id], now => {
                const next = { ...now, ...patch } as Layer
                return next.kind === 'text' ? fitText(next) : next
            }),
        key && `${key} ${layer.id}`
    )
}

const scrub = (history: DocumentHistory) => ({
    onScrubStart: history.begin,
    onScrubEnd: history.commit,
})

const colors = (history: DocumentHistory, apply: (color: string) => void): ColorEdits => ({
    onStart: history.begin,
    onChange: apply,
    onEnd: history.commit,
})

function Arrange({
    history,
    selected,
}: {
    readonly history: DocumentHistory
    readonly selected: readonly Layer[]
}) {
    // One object lines up with the page, several with each other.
    function align(axis: 'x' | 'y', share: number) {
        const { page } = history.document
        const frame =
            selected.length === 1
                ? { x: 0, y: 0, width: page.width, height: page.height }
                : boundsOf(selected.map(boxOf))
        const side = axis === 'x' ? 'width' : 'height'
        history.update(current =>
            patchLayers(
                current,
                selected.filter(layer => !layer.locked).map(layer => layer.id),
                layer => {
                    const bounds = boundsOf([boxOf(layer)])
                    const to = frame[axis] + (frame[side] - bounds[side]) * share
                    return { [axis]: layer[axis] + to - bounds[axis] }
                }
            )
        )
    }
    const buttons = [
        ['x', 0, m.image_align_left_label(), AlignLeftIcon],
        ['x', 0.5, m.image_align_center_label(), AlignHorizontalCenterIcon],
        ['x', 1, m.image_align_right_label(), AlignRightIcon],
        ['y', 0, m.image_align_top_label(), AlignTopIcon],
        ['y', 0.5, m.image_align_middle_label(), AlignVerticalCenterIcon],
        ['y', 1, m.image_align_bottom_label(), AlignBottomIcon],
    ] as const
    return (
        <div dir="ltr" className="flex justify-between max-md:order-last">
            {buttons.map(([axis, share, label, Icon]) => (
                <IconButton
                    key={label}
                    type="button"
                    variant="ghost"
                    size="icon"
                    label={label}
                    onClick={() => align(axis, share)}>
                    <Icon aria-hidden="true" />
                </IconButton>
            ))}
        </div>
    )
}

function Opacity({
    history,
    layers,
}: {
    readonly history: DocumentHistory
    readonly layers: readonly Layer[]
}) {
    const ids = layers.map(layer => layer.id)
    return (
        <NumberField
            label={m.image_opacity_label()}
            mark={<OpacityIcon />}
            value={layers[0]!.opacity * 100}
            suffix="%"
            min={0}
            max={100}
            onChange={value =>
                history.apply(
                    current => patchLayers(current, ids, () => ({ opacity: value / 100 })),
                    `opacity ${ids.join()}`
                )
            }
            {...scrub(history)}
        />
    )
}

function Placement({
    history,
    layer,
}: {
    readonly history: DocumentHistory
    readonly layer: Layer
}) {
    const open = layer.kind === 'shape' && isOpenShape(layer.shape)
    const height = layerHeight(layer)

    function resize(width: number, nextHeight: number | null, key: string) {
        if (layer.kind === 'text') return edit(history, layer, { width, autoWidth: false }, key)
        if (layer.kind === 'image') {
            const scale = nextHeight === null ? width / layer.width : nextHeight / layer.height
            const size = { width: layer.width * scale, height: layer.height * scale }
            return edit(history, layer, size, key)
        }
        edit(history, layer, { width, ...(nextHeight === null ? {} : { height: nextHeight }) }, key)
    }

    return (
        // On a phone, what the object is comes before where it is.
        <Section className="max-md:order-last">
            <div className={row}>
                <NumberField
                    label={`${m.image_position_label()} X`}
                    mark="X"
                    value={layer.x}
                    onChange={x => edit(history, layer, { x }, 'x')}
                    {...scrub(history)}
                />
                <NumberField
                    label={`${m.image_position_label()} Y`}
                    mark="Y"
                    value={layer.y}
                    onChange={y => edit(history, layer, { y }, 'y')}
                    {...scrub(history)}
                />
                <NumberField
                    label={m.image_width_label()}
                    mark="W"
                    min={1}
                    value={layer.width}
                    onChange={width => resize(width, null, 'width')}
                    {...scrub(history)}
                />
                <NumberField
                    label={m.image_height_label()}
                    mark="H"
                    min={1}
                    value={height}
                    disabled={layer.kind === 'text' || open}
                    onChange={next => resize(layer.width, next, 'height')}
                    {...scrub(history)}
                />
                <NumberField
                    label={m.image_rotation_label()}
                    mark={<AngleIcon />}
                    value={layer.rotation}
                    suffix="°"
                    onChange={angle => {
                        const { x, y, rotation } = rotatePlacedBox(boxOf(layer), angle)
                        edit(history, layer, { x, y, rotation }, 'rotation')
                    }}
                    {...scrub(history)}
                />
                <Opacity history={history} layers={[layer]} />
                {layer.kind === 'image' || (layer.kind === 'shape' && layer.shape === 'rect') ? (
                    <NumberField
                        label={m.image_corner_radius_label()}
                        mark={<RadiusIcon />}
                        value={layer.radius}
                        min={0}
                        max={Math.round(Math.min(layer.width, layer.height) / 2)}
                        onChange={radius => edit(history, layer, { radius }, 'radius')}
                        {...scrub(history)}
                    />
                ) : null}
            </div>
        </Section>
    )
}

const STYLES: TextStyle[] = ['plain', 'title', 'outline', 'label']

function styleName(style: TextStyle): string {
    if (style === 'plain') return m.image_style_plain()
    if (style === 'title') return m.image_style_title_label()
    if (style === 'outline') return m.image_outline_label()
    return m.image_style_tag_label()
}

const segment =
    'h-7 flex-1 rounded-[2px] px-0 hover:bg-transparent hover:text-foreground data-pressed:bg-surface-raised data-pressed:text-foreground data-pressed:shadow-sm dark:data-pressed:bg-surface-control-hover pointer-coarse:h-9'
const segments = 'h-8 gap-0.5 rounded-md bg-surface-inset p-0.5 pointer-coarse:h-10'

function TextProperties({
    history,
    layer,
    used,
    ink,
}: {
    readonly history: DocumentHistory
    readonly layer: TextLayer
    readonly used: readonly string[]
    readonly ink: string
}) {
    async function restyle(patch: Partial<TextLayer>) {
        // Measured in a fallback face, an automatic box would keep the wrong width.
        await loadFont({ ...layer, ...patch })
        edit(history, layer, patch)
    }
    const pressed = [
        layer.weight >= 600 ? 'bold' : '',
        layer.italic ? 'italic' : '',
        layer.uppercase ? 'uppercase' : '',
    ].filter(Boolean)

    return (
        <>
            <Section title={m.image_text_label()}>
                <div className="grid grid-cols-4 gap-1.5">
                    {STYLES.map(style => (
                        <ActionTooltip key={style} label={styleName(style)}>
                            <button
                                type="button"
                                aria-label={styleName(style)}
                                data-image-text-style={style}
                                className="flex h-11 items-center justify-center rounded-md bg-surface-inset text-lg outline-none hover:bg-surface-selected focus-visible:ring-2 focus-visible:ring-ring"
                                onClick={() => void restyle(textStyle(style, layer.fontSize, ink))}>
                                <StylePreview style={style} />
                            </button>
                        </ActionTooltip>
                    ))}
                </div>
                <Select
                    value={layer.typeface}
                    onValueChange={value => {
                        if (value) void restyle({ typeface: value as FontId })
                    }}>
                    <SelectTrigger
                        size="sm"
                        aria-label={m.image_font_label()}
                        className="border-0 bg-surface-inset text-xs hover:bg-surface-selected pointer-coarse:h-10">
                        <SelectValue>
                            {(value: string | null) => FONT_NAMES[value as FontId]}
                        </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                        <SelectGroup>
                            {FONT_IDS.map(font => (
                                <SelectItem key={font} value={font}>
                                    <span
                                        className="text-base"
                                        style={{ fontFamily: `var(--font-canvas-${font})` }}>
                                        {FONT_NAMES[font]}
                                    </span>
                                </SelectItem>
                            ))}
                        </SelectGroup>
                    </SelectContent>
                </Select>
                <div className={row}>
                    <NumberField
                        label={m.image_font_size()}
                        mark={<span className="text-sm">A</span>}
                        value={layer.fontSize}
                        min={MIN_FONT_SIZE}
                        max={MAX_FONT_SIZE}
                        onChange={size =>
                            edit(history, layer, scaledType(layer, size / layer.fontSize), 'size')
                        }
                        {...scrub(history)}
                    />
                    <NumberField
                        label={m.image_line_height_label()}
                        mark={<LineHeightIcon />}
                        value={layer.lineHeight}
                        min={0.5}
                        max={4}
                        step={0.05}
                        digits={2}
                        onChange={lineHeight => edit(history, layer, { lineHeight }, 'leading')}
                        {...scrub(history)}
                    />
                </div>
                <div className={row}>
                    <ToggleGroup
                        multiple
                        aria-label={m.image_text_style_label()}
                        className={segments}
                        value={pressed}
                        onValueChange={value =>
                            void restyle({
                                weight: value.includes('bold')
                                    ? Math.max(600, layer.weight)
                                    : Math.min(400, layer.weight),
                                italic: value.includes('italic'),
                                uppercase: value.includes('uppercase'),
                            })
                        }>
                        <ToggleGroupItem
                            value="bold"
                            aria-label={m.image_bold_label()}
                            className={segment}
                            disabled={layer.typeface === 'poster'}>
                            <TextBoldIcon aria-hidden="true" />
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="italic"
                            aria-label={m.image_italic_label()}
                            className={segment}>
                            <TextItalicIcon aria-hidden="true" />
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="uppercase"
                            aria-label={m.image_uppercase_label()}
                            className={cn(segment, 'text-xs')}>
                            AA
                        </ToggleGroupItem>
                    </ToggleGroup>
                    <ToggleGroup
                        dir="ltr"
                        aria-label={m.image_alignment_label()}
                        className={segments}
                        value={[layer.align]}
                        onValueChange={([align]) => {
                            if (align) edit(history, layer, { align: align as TextLayer['align'] })
                        }}>
                        <ToggleGroupItem
                            value="left"
                            aria-label={m.image_align_left_label()}
                            className={segment}>
                            <TextAlignLeftIcon aria-hidden="true" />
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="center"
                            aria-label={m.image_align_center_label()}
                            className={segment}>
                            <TextAlignCenterIcon aria-hidden="true" />
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="right"
                            aria-label={m.image_align_right_label()}
                            className={segment}>
                            <TextAlignRightIcon aria-hidden="true" />
                        </ToggleGroupItem>
                    </ToggleGroup>
                </div>
                <div className="flex">
                    <ColorField
                        label={m.image_text_color_label()}
                        value={layer.color}
                        used={used}
                        {...colors(history, color => edit(history, layer, { color }))}
                    />
                </div>
            </Section>
            <Outline
                {...{ history, used }}
                color={layer.outline?.color ?? null}
                width={layer.outline?.width ?? 0}
                onAdd={() =>
                    edit(history, layer, {
                        outline: {
                            color: '#000000',
                            width: Math.max(1, Math.round(layer.fontSize / 10)),
                        },
                    })
                }
                onRemove={() => edit(history, layer, { outline: null })}
                onColor={color =>
                    edit(history, layer, {
                        outline: { color, width: layer.outline?.width ?? 1 },
                    })
                }
                onWidth={width =>
                    edit(
                        history,
                        layer,
                        { outline: { color: layer.outline?.color ?? '#000000', width } },
                        'outline'
                    )
                }
            />
            <OptionalColor
                {...{ history, used }}
                title={m.image_background_label()}
                color={layer.background}
                onAdd={() => edit(history, layer, { background: '#111111' })}
                onRemove={() => edit(history, layer, { background: null })}
                onColor={background => edit(history, layer, { background })}
            />
        </>
    )
}

/** The style itself is the sample: no name to read. */
function StylePreview({ style }: { readonly style: TextStyle }) {
    if (style === 'title') return <span className="font-extrabold">Aa</span>
    if (style === 'outline')
        return (
            <span
                className="text-white uppercase [-webkit-text-stroke:3px_#000] [paint-order:stroke_fill]"
                style={{ fontFamily: 'var(--font-canvas-poster)' }}>
                Aa
            </span>
        )
    if (style === 'label')
        return (
            <span className="rounded-sm bg-[#111] px-1.5 py-0.5 text-sm font-bold text-white">
                Aa
            </span>
        )
    return <span>Aa</span>
}

function OptionalColor({
    history,
    used,
    title,
    color,
    onAdd,
    onRemove,
    onColor,
    children,
}: {
    readonly history: DocumentHistory
    readonly used: readonly string[]
    readonly title: string
    readonly color: string | null
    readonly onAdd: () => void
    readonly onRemove: () => void
    readonly onColor: (color: string) => void
    readonly children?: ReactNode
}) {
    return (
        <Section
            title={title}
            action={
                color === null ? (
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        label={`${m.common_add()}, ${title}`}
                        onClick={onAdd}>
                        <AddIcon aria-hidden="true" />
                    </IconButton>
                ) : (
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        label={`${m.common_remove()}, ${title}`}
                        onClick={onRemove}>
                        <MinusIcon aria-hidden="true" />
                    </IconButton>
                )
            }>
            {color === null ? null : (
                <div className={children ? row : 'flex'}>
                    <ColorField
                        label={title}
                        value={color}
                        used={used}
                        {...colors(history, onColor)}
                    />
                    {children}
                </div>
            )}
        </Section>
    )
}

function Outline({
    width,
    onWidth,
    ...color
}: Omit<Parameters<typeof OptionalColor>[0], 'title' | 'children'> & {
    readonly width: number
    readonly onWidth: (width: number) => void
}) {
    return (
        <OptionalColor {...color} title={m.image_outline_label()}>
            <NumberField
                label={m.image_thickness_label()}
                mark={<ThicknessIcon />}
                value={width}
                min={1}
                max={400}
                onChange={onWidth}
                {...scrub(color.history)}
            />
        </OptionalColor>
    )
}

function ShapeProperties({
    history,
    layer,
    used,
}: {
    readonly history: DocumentHistory
    readonly layer: ShapeLayer
    readonly used: readonly string[]
}) {
    if (isOpenShape(layer.shape)) {
        return (
            <Section>
                <div className={row}>
                    <ColorField
                        label={m.image_color_label()}
                        value={layer.stroke ?? '#000000'}
                        used={used}
                        {...colors(history, stroke => edit(history, layer, { stroke }))}
                    />
                    <NumberField
                        label={m.image_thickness_label()}
                        mark={<ThicknessIcon />}
                        value={layer.strokeWidth}
                        min={1}
                        max={400}
                        onChange={strokeWidth => edit(history, layer, { strokeWidth }, 'thickness')}
                        {...scrub(history)}
                    />
                </div>
            </Section>
        )
    }
    return (
        <>
            <OptionalColor
                {...{ history, used }}
                title={m.image_fill_label()}
                color={layer.fill}
                onAdd={() => edit(history, layer, { fill: '#d4d4d4' })}
                onRemove={() => edit(history, layer, { fill: null })}
                onColor={fill => edit(history, layer, { fill })}
            />
            <Outline
                {...{ history, used }}
                color={layer.stroke}
                width={layer.strokeWidth}
                onAdd={() => edit(history, layer, { stroke: '#111111' })}
                onRemove={() => edit(history, layer, { stroke: null })}
                onColor={stroke => edit(history, layer, { stroke })}
                onWidth={strokeWidth => edit(history, layer, { strokeWidth }, 'thickness')}
            />
        </>
    )
}

function ImageProperties({
    layer,
    onCrop,
}: {
    readonly history: DocumentHistory
    readonly layer: ImageLayer
    readonly onCrop: (id: string) => void
}) {
    return (
        <Button type="button" variant="secondary" onClick={() => onCrop(layer.id)}>
            <CropMinimalisticIcon aria-hidden="true" />
            {m.image_crop_label()}
        </Button>
    )
}

function presetName(preset: PagePreset): string {
    switch (preset) {
        case 'original':
            return m.image_preset_source_label()
        case 'square':
            return m.image_preset_square_label()
        case 'portrait':
            return m.image_preset_portrait_label()
        case 'wide':
            return m.image_preset_wide_label()
        case 'story':
            return m.image_preset_story_label()
    }
}

const RATIOS = { square: '1:1', portrait: '4:5', wide: '16:9', story: '9:16' } as const

function PageProperties({
    history,
    original,
    used,
    onCrop,
}: Omit<InspectorProps, 'selected' | 'ink'>) {
    const { page } = history.document
    const photo = basePhoto(history.document)
    const current = matchPreset(page, original)
    const presets: [PagePreset, Size][] = [
        ...(original ? ([['original', original]] as [PagePreset, Size][]) : []),
        ...(Object.entries(PAGE_PRESETS) as [PagePreset, Size][]),
    ]
    const resize = (size: Size, key?: string) =>
        history.apply(document => resizePage(document, clampPage(size), layerHeight), key)
    const setColor = (color: string | null) =>
        history.apply((document: ImageDocument) => ({
            ...document,
            page: { ...document.page, color },
        }))

    return (
        <>
            <Section title={m.image_page_label()}>
                <div className="grid gap-0.5" role="group" aria-label={m.image_page_label()}>
                    {presets.map(([preset, size]) => {
                        const scale = 16 / Math.max(size.width, size.height)
                        return (
                            <button
                                key={preset}
                                type="button"
                                aria-pressed={preset === current}
                                data-image-preset={preset}
                                className="-mx-2 flex h-8 items-center gap-2 rounded-md px-2 text-start text-xs outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-surface-selected pointer-coarse:h-10"
                                onClick={() => resize(size)}>
                                <span
                                    aria-hidden="true"
                                    className="flex size-5 shrink-0 items-center justify-center">
                                    <span
                                        className="rounded-[2px] border-[1.5px] border-current"
                                        style={{
                                            width: size.width * scale,
                                            height: size.height * scale,
                                        }}
                                    />
                                </span>
                                <span className="min-w-0 flex-1 truncate">
                                    {presetName(preset)}
                                </span>
                                <span dir="ltr" className="text-muted-foreground tabular-nums">
                                    {preset === 'original'
                                        ? `${size.width} × ${size.height}`
                                        : RATIOS[preset]}
                                </span>
                            </button>
                        )
                    })}
                </div>
                <div className={row}>
                    <NumberField
                        label={m.image_width_label()}
                        mark="W"
                        value={page.width}
                        min={MIN_PAGE_SIZE}
                        max={MAX_PAGE_SIZE}
                        onChange={width => resize({ ...page, width }, 'page width')}
                        {...scrub(history)}
                    />
                    <NumberField
                        label={m.image_height_label()}
                        mark="H"
                        value={page.height}
                        min={MIN_PAGE_SIZE}
                        max={MAX_PAGE_SIZE}
                        onChange={height => resize({ ...page, height }, 'page height')}
                        {...scrub(history)}
                    />
                </div>
            </Section>
            {photo ? (
                <Section title={m.image_photo_label()}>
                    <Button type="button" variant="secondary" onClick={() => onCrop(photo.id)}>
                        <CropMinimalisticIcon aria-hidden="true" />
                        {m.image_crop_label()}
                    </Button>
                </Section>
            ) : (
                <OptionalColor
                    {...{ history, used }}
                    title={m.image_background_label()}
                    color={page.color}
                    onAdd={() => setColor('#ffffff')}
                    onRemove={() => setColor(null)}
                    onColor={setColor}
                />
            )}
        </>
    )
}
