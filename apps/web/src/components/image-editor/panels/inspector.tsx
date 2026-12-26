import {
    alignLayers,
    basePhoto,
    type BlurLayer,
    clampPage,
    drawingColor,
    fontOf,
    type ImageDocument,
    type ImageLayer,
    canSplit,
    isOpenShape,
    type Layer,
    type LayerPatch,
    type PathLayer,
    matchPreset,
    MAX_FONT_SIZE,
    MAX_PAGE_SIZE,
    MIN_FONT_SIZE,
    MIN_PAGE_SIZE,
    nearestWeight,
    PAGE_PRESETS,
    type PagePreset,
    resizePage,
    rotatePlacedBox,
    scaledType,
    type ShapeLayer,
    type Size,
    type TextLayer,
    type TextStyle,
    textStyle,
    toggleBold,
    patchLayers,
    recolored,
    type Pen,
} from '@postdot/image-model'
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
import { AlignBottomIcon } from '@solar-icons/react/linear/align-bottom'
import { AlignHorizontalCenterIcon } from '@solar-icons/react/linear/align-horizontal-center'
import { AlignLeftIcon } from '@solar-icons/react/linear/align-left'
import { AlignRightIcon } from '@solar-icons/react/linear/align-right'
import { AlignTopIcon } from '@solar-icons/react/linear/align-top'
import { AlignVerticalCenterIcon } from '@solar-icons/react/linear/align-vertical-center'
import { CropMinimalisticIcon } from '@solar-icons/react/linear/crop-minimalistic'
import { LayersIcon } from '@solar-icons/react/linear/layers'
import { PenToolIcon } from '@solar-icons/react/linear/pen-tool'
import { TextAlignCenterIcon } from '@solar-icons/react/linear/text-align-center'
import { TextAlignLeftIcon } from '@solar-icons/react/linear/text-align-left'
import { TextAlignRightIcon } from '@solar-icons/react/linear/text-align-right'
import { TextBoldIcon } from '@solar-icons/react/linear/text-bold'
import { TextItalicIcon } from '@solar-icons/react/linear/text-italic'

import { ActionTooltip } from '@/components/action-tooltip'
import * as m from '@/paraglide/messages.js'

import { boxOf } from '../canvas/image-canvas'
import type { LayerImages } from '../canvas/layer-images'
import { fitText, layerHeight, loadFont } from '../model/text-layout'
import type { History } from '../model/use-history'
import { AdjustSection } from './adjust-section'
import { ColorField } from './color-picker'
import {
    AngleIcon,
    LineHeightIcon,
    OpacityIcon,
    RadiusIcon,
    ThicknessIcon,
    BlurIcon,
} from './editor-icons'
import { EffectsSection } from './effects-section'
import { FontPicker } from './font-picker'
import { NumberField } from './number-field'
import { colors, OptionalColor } from './optional-color'
import { LineLook, PointsSection } from './path-panel'
import { row, Section, segment, segments, ShapeRow } from './section'

interface InspectorProps {
    readonly history: History<ImageDocument>
    readonly images: LayerImages
    readonly selected: readonly Layer[]
    readonly original: Size | null
    readonly used: readonly string[]
    readonly ink: string
    readonly pen: Pen
    readonly onCrop: (id: string) => void
    readonly onEditPoints: (id: string) => void
    readonly onSplit: (id: string) => void
}

/** The properties of what is selected, or of the page when nothing is. */
export function Inspector({
    history,
    images,
    selected,
    original,
    used,
    ink,
    pen,
    onCrop,
    onEditPoints,
    onSplit,
}: InspectorProps) {
    const single = selected.length === 1 ? selected[0]! : null
    if (selected.length === 0)
        return <PageProperties {...{ history, images, original, used, onCrop }} />
    const shaped = pen.shaped !== null && pen.shaped.id === single?.id ? pen.shaped : null
    // While its points are moved or drawn, a path is not placed as a whole.
    if (single?.kind === 'path' && (shaped !== null || pen.draft !== null))
        return (
            <>
                {shaped ? <PointsSection history={history} pen={pen} layer={shaped} /> : null}
                <ShapeProperties {...{ history, used }} layer={single} />
            </>
        )
    return (
        <>
            <Arrange history={history} selected={selected} />
            {single ? (
                <>
                    <Placement history={history} layer={single} />
                    {single.kind === 'text' ? (
                        <TextProperties {...{ history, used, ink }} layer={single} />
                    ) : single.kind === 'shape' || single.kind === 'path' ? (
                        <>
                            {single.kind === 'path' && !single.locked ? (
                                <Button
                                    type="button"
                                    variant="secondary"
                                    onClick={() => onEditPoints(single.id)}>
                                    <PenToolIcon aria-hidden="true" />
                                    {m.image_path_edit_label()}
                                </Button>
                            ) : null}
                            <ShapeProperties {...{ history, used }} layer={single} />
                        </>
                    ) : single.kind === 'blur' ? (
                        <BlurProperties history={history} layer={single} />
                    ) : single.kind === 'drawing' ? (
                        <Section>
                            <div className="flex">
                                <ColorField
                                    label={m.image_color_label()}
                                    value={drawingColor(single)}
                                    used={used}
                                    {...colors(history, color =>
                                        edit(history, single, recolored(single, color))
                                    )}
                                />
                            </div>
                        </Section>
                    ) : single.kind === 'vector' ? (
                        !single.locked && canSplit(history.read(), single) ? (
                            <Button
                                type="button"
                                variant="secondary"
                                onClick={() => onSplit(single.id)}>
                                <LayersIcon aria-hidden="true" />
                                {m.image_vector_split_label()}
                            </Button>
                        ) : null
                    ) : (
                        <ImageProperties {...{ history, images }} layer={single} onCrop={onCrop} />
                    )}
                    {single.kind === 'blur' ? null : (
                        <EffectsSection {...{ history, used }} layer={single} />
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

/** Edits one layer; `fitText` keeps automatic text boxes on their text. */
function edit(history: History<ImageDocument>, layer: Layer, patch: LayerPatch, key?: string) {
    history.apply(
        current =>
            patchLayers(current, [layer.id], now => {
                const next = { ...now, ...patch } as Layer
                return next.kind === 'text' ? fitText(next) : next
            }),
        key && `${key} ${layer.id}`
    )
}

const scrub = (history: History<ImageDocument>) => ({
    onScrubStart: history.begin,
    onScrubEnd: history.commit,
})

function Arrange({
    history,
    selected,
}: {
    readonly history: History<ImageDocument>
    readonly selected: readonly Layer[]
}) {
    const align = (axis: 'x' | 'y', share: number) =>
        history.update(current =>
            alignLayers(
                current,
                selected.map(layer => layer.id),
                axis,
                share,
                layerHeight
            )
        )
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
    readonly history: History<ImageDocument>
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
    readonly history: History<ImageDocument>
    readonly layer: Layer
}) {
    const open = layer.kind === 'shape' && isOpenShape(layer.shape)
    const height = layerHeight(layer)

    function resize(width: number, nextHeight: number | null, key: string) {
        if (layer.kind === 'text') return edit(history, layer, { width, autoWidth: false }, key)
        if (layer.kind === 'image' || layer.kind === 'vector' || layer.kind === 'drawing') {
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
                {layer.kind === 'blur' ? null : <Opacity history={history} layers={[layer]} />}
                {layer.kind === 'image' ||
                layer.kind === 'blur' ||
                (layer.kind === 'shape' && layer.shape === 'rect') ? (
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

function TextProperties({
    history,
    layer,
    used,
    ink,
}: {
    readonly history: History<ImageDocument>
    readonly layer: TextLayer
    readonly used: readonly string[]
    readonly ink: string
}) {
    const { weights } = fontOf(layer.typeface)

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
                <div className="grid grid-cols-[minmax(0,1fr)_4.75rem] gap-2">
                    <FontPicker
                        value={layer.typeface}
                        onChange={typeface =>
                            void restyle({
                                typeface,
                                weight: nearestWeight(typeface, layer.weight),
                            })
                        }
                    />
                    <Select
                        value={`${layer.weight}`}
                        disabled={weights.length === 1}
                        onValueChange={value => {
                            if (value) void restyle({ weight: Number(value) })
                        }}>
                        <SelectTrigger
                            size="sm"
                            aria-label={m.image_font_weight_label()}
                            className="border-0 bg-surface-inset px-2.5 text-xs tabular-nums hover:bg-surface-selected pointer-coarse:data-[size=sm]:h-10">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="min-w-24">
                            <SelectGroup>
                                {weights.map(weight => (
                                    <SelectItem key={weight} value={`${weight}`}>
                                        <span
                                            className="tabular-nums"
                                            style={{
                                                fontFamily: `var(--font-canvas-${layer.typeface})`,
                                                fontWeight: weight,
                                            }}>
                                            {weight}
                                        </span>
                                    </SelectItem>
                                ))}
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                </div>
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
                                weight:
                                    value.includes('bold') === pressed.includes('bold')
                                        ? layer.weight
                                        : toggleBold(layer),
                                italic: value.includes('italic'),
                                uppercase: value.includes('uppercase'),
                            })
                        }>
                        <ToggleGroupItem
                            value="bold"
                            aria-label={m.image_bold_label()}
                            className={segment}
                            disabled={weights.length === 1}>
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
    readonly history: History<ImageDocument>
    readonly layer: ShapeLayer | PathLayer
    readonly used: readonly string[]
}) {
    if (layer.kind === 'shape' && isOpenShape(layer.shape)) {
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
            {layer.kind === 'path' && layer.stroke !== null ? (
                <LineLook layer={layer} onChange={look => edit(history, layer, look)} />
            ) : null}
        </>
    )
}

function ImageProperties({
    history,
    images,
    layer,
    onCrop,
}: {
    readonly history: History<ImageDocument>
    readonly images: LayerImages
    readonly layer: ImageLayer
    readonly onCrop: (id: string) => void
}) {
    return (
        <>
            <Button type="button" variant="secondary" onClick={() => onCrop(layer.id)}>
                <CropMinimalisticIcon aria-hidden="true" />
                {m.image_crop_label()}
            </Button>
            <AdjustSection {...{ history, images }} layer={layer} />
        </>
    )
}

function BlurProperties({
    history,
    layer,
}: {
    readonly history: History<ImageDocument>
    readonly layer: BlurLayer
}) {
    return (
        <Section title={m.image_blur_label()}>
            <ToggleGroup
                aria-label={m.image_blur_label()}
                className={segments}
                value={[layer.effect]}
                onValueChange={([effect]) => {
                    if (effect) edit(history, layer, { effect: effect as BlurLayer['effect'] })
                }}>
                <ToggleGroupItem value="blur" className={cn(segment, 'text-xs')}>
                    {m.image_blur_soft_label()}
                </ToggleGroupItem>
                <ToggleGroupItem value="pixels" className={cn(segment, 'text-xs')}>
                    {m.image_blur_pixels_label()}
                </ToggleGroupItem>
            </ToggleGroup>
            <NumberField
                label={m.image_blur_strength_label()}
                mark={<BlurIcon />}
                value={layer.amount}
                min={2}
                max={400}
                onChange={amount => edit(history, layer, { amount }, 'amount')}
                {...scrub(history)}
            />
        </Section>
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
    images,
    original,
    used,
    onCrop,
}: Pick<InspectorProps, 'history' | 'images' | 'original' | 'used' | 'onCrop'>) {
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
                    {presets.map(([preset, size]) => (
                        <ShapeRow
                            key={preset}
                            id={preset}
                            name={presetName(preset)}
                            detail={
                                preset === 'original'
                                    ? `${size.width} × ${size.height}`
                                    : RATIOS[preset]
                            }
                            ratio={size.width / size.height}
                            pressed={preset === current}
                            onClick={() => resize(size)}
                        />
                    ))}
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
                <ImageProperties {...{ history, images }} layer={photo} onCrop={onCrop} />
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
