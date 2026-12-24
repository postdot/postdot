import {
    ADJUSTMENTS,
    adjustmentMin,
    createShadow,
    drawingColor,
    recolored,
    FILTER_NAMES,
    FILTERS,
    filterOf,
    groupLayers,
    MAX_SHADOW,
    MAX_SOFTEN,
    withGroup,
    type Filter,
    type Shadow,
    basePhoto,
    FONTS,
    isAdjusted,
    isOpenShape,
    matchPreset,
    MAX_FONT_SIZE,
    MIN_FONT_SIZE,
    NO_ADJUSTMENTS,
    PAGE_PRESETS,
    patchLayers,
    readableOn,
    resizePage,
    scaledType,
    textStyle,
    toggleBold,
    type Adjustments,
    type BlurLayer,
    type DrawingLayer,
    type Stroke,
    type StrokeTool,
    type FontGroup,
    type ImageLayer,
    type Layer,
    type LayerPatch,
    type PagePreset,
    type ShapeLayer,
    type Size,
    type TextLayer,
    type TextStyle,
} from '@postdot/image-model'
import type { SkImage } from '@shopify/react-native-skia'
import { Image } from 'expo-image'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import { ColorRow } from './color-row'
import { Chip, ChipRow, Slider } from './controls'
import { FacePreview } from './face-preview'
import { FilterPreview } from './filter-preview'
import { faceWeights } from './font-files'
import type { EditorHistory } from './history'
import type { EditorImages } from './images'
import { fitText, layerHeight } from './measure'

interface TrayProps {
    readonly history: EditorHistory
    readonly used: readonly string[]
}

/** Changes one layer: a step of its own, or part of the gesture under way. */
function useLayer<L extends Layer>(history: EditorHistory, layer: L) {
    return (patch: Partial<L> | ((now: L) => Partial<L>), key?: string) =>
        history.apply(
            current =>
                patchLayers(current, [layer.id], now => {
                    const change = typeof patch === 'function' ? patch(now as L) : patch
                    if (now.kind !== 'text') return change as LayerPatch
                    return fitText({ ...now, ...(change as Partial<TextLayer>) })
                }),
            key
        )
}

const gestureOf = (history: EditorHistory) => ({ onStart: history.begin, onEnd: history.commit })

function Label({ children }: { readonly children: ReactNode }) {
    const { theme, locale } = useApp()
    return (
        <Text style={{ color: theme.muted, fontFamily: fontFor(500, locale), fontSize: 13 }}>
            {children}
        </Text>
    )
}

const ADJUSTMENT_NAMES: Record<keyof Adjustments, StudioMessageKey> = {
    brightness: studioKey('image_brightness_label'),
    contrast: studioKey('image_contrast_label'),
    saturation: studioKey('image_saturation_label'),
    warmth: studioKey('image_warmth_label'),
    tint: studioKey('image_tint_label'),
    fade: studioKey('image_fade_label'),
}

export function AdjustTray({
    history,
    layer,
}: Pick<TrayProps, 'history'> & { readonly layer: ImageLayer }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    return (
        <>
            {ADJUSTMENTS.map(name => (
                <Slider
                    key={name}
                    label={say(ADJUSTMENT_NAMES[name])}
                    value={layer.adjustments[name]}
                    min={adjustmentMin(name)}
                    max={100}
                    {...gestureOf(history)}
                    onChange={value =>
                        change(now => ({ adjustments: { ...now.adjustments, [name]: value } }))
                    }
                />
            ))}
            {isAdjusted(layer.adjustments) ? (
                <ChipRow>
                    <Chip
                        icon="restart"
                        label={say('media_editor_reset')}
                        showLabel
                        onPress={() => change({ adjustments: NO_ADJUSTMENTS })}
                    />
                </ChipRow>
            ) : null}
        </>
    )
}

const FILTER_LABELS: Record<Filter, StudioMessageKey> = {
    none: studioKey('image_filter_none'),
    vivid: studioKey('image_filter_vivid_label'),
    golden: studioKey('image_filter_golden_label'),
    cool: studioKey('image_filter_cool_label'),
    soft: studioKey('image_filter_soft_label'),
    faded: studioKey('image_filter_faded_label'),
    dramatic: studioKey('image_filter_dramatic_label'),
    mono: studioKey('image_filter_mono_label'),
    noir: studioKey('image_filter_noir_label'),
}

/** The filters, each shown on the picture itself. */
export function FiltersTray({
    history,
    layer,
    picture,
}: Pick<TrayProps, 'history'> & { readonly layer: ImageLayer; readonly picture: SkImage | null }) {
    const { say, theme, locale } = useApp()
    const change = useLayer(history, layer)
    const chosen = filterOf(layer.adjustments)
    return (
        <ChipRow>
            {FILTER_NAMES.map(name => (
                <Pressable
                    key={name}
                    accessibilityRole="button"
                    accessibilityState={{ selected: name === chosen }}
                    accessibilityLabel={say(FILTER_LABELS[name])}
                    onPress={() => change({ adjustments: FILTERS[name] })}
                    style={{ alignItems: 'center', gap: 6, width: 76 }}>
                    <View
                        style={{
                            padding: 2,
                            borderWidth: 2,
                            borderRadius: RADIUS_SM + 2,
                            borderColor: name === chosen ? theme.accent : 'transparent',
                        }}>
                        <FilterPreview picture={picture} name={name} />
                    </View>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: name === chosen ? theme.ink : theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 12,
                        }}>
                        {say(FILTER_LABELS[name])}
                    </Text>
                </Pressable>
            ))}
        </ChipRow>
    )
}

type EffectPart = 'shadow' | 'soften' | 'grain'

/** The shadow, the blur and the grain of an object. */
export function EffectsTray({
    history,
    used,
    layer,
    page,
}: TrayProps & { readonly layer: Layer; readonly page: Size }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const [part, setPart] = useState<EffectPart>('shadow')
    const { shadow } = layer
    const reach = Math.min(MAX_SHADOW, Math.round(Math.max(page.width, page.height) / 12))
    const cast = (patch: Partial<Shadow>) =>
        change(now => ({ shadow: now.shadow && { ...now.shadow, ...patch } }))
    const parts: readonly [EffectPart, string][] = [
        ['shadow', say('image_shadow_label')],
        ['soften', say('image_blur_soft_label')],
        ['grain', say('image_grain_label')],
    ]
    return (
        <>
            <ChipRow>
                {parts.map(([id, name]) => (
                    <Chip
                        key={id}
                        label={name}
                        selected={id === part}
                        onPress={() => {
                            setPart(id)
                        }}
                    />
                ))}
            </ChipRow>
            {part === 'shadow' ? (
                <>
                    <ColorRow
                        value={shadow?.color.slice(0, 7) ?? null}
                        used={used}
                        none={say('common_remove')}
                        {...gestureOf(history)}
                        onChange={color =>
                            change(now => {
                                if (color === null) return { shadow: null }
                                const cast = now.shadow ?? createShadow(page)
                                // A plain color says nothing of the opacity: the shadow stays light.
                                const veil = color.length > 7 ? '' : cast.color.slice(7)
                                return { shadow: { ...cast, color: color + veil } }
                            })
                        }
                    />
                    {shadow === null ? null : (
                        <>
                            <Slider
                                label={say('image_blur_soft_label')}
                                value={shadow.blur}
                                min={0}
                                max={reach}
                                {...gestureOf(history)}
                                onChange={blur => cast({ blur })}
                            />
                            <Slider
                                label="X"
                                value={shadow.x}
                                min={-reach}
                                max={reach}
                                {...gestureOf(history)}
                                onChange={x => cast({ x })}
                            />
                            <Slider
                                label="Y"
                                value={shadow.y}
                                min={-reach}
                                max={reach}
                                {...gestureOf(history)}
                                onChange={y => cast({ y })}
                            />
                        </>
                    )}
                </>
            ) : (
                <Slider
                    key={part}
                    label={say(
                        part === 'grain'
                            ? studioKey('image_grain_label')
                            : studioKey('image_blur_strength_label')
                    )}
                    value={layer[part]}
                    min={0}
                    max={part === 'grain' ? 100 : Math.min(MAX_SOFTEN, reach)}
                    {...gestureOf(history)}
                    onChange={value => change({ [part]: value })}
                />
            )}
        </>
    )
}

const STYLES: readonly [TextStyle, StudioMessageKey][] = [
    ['plain', studioKey('image_style_plain')],
    ['title', studioKey('image_style_title_label')],
    ['outline', studioKey('image_outline_label')],
    ['label', studioKey('image_style_tag_label')],
]

/** What the text says, typed above the keyboard while the picture shows it. */
export function WordsTray({
    history,
    layer,
}: Pick<TrayProps, 'history'> & { readonly layer: TextLayer }) {
    const { say, theme, locale } = useApp()
    const change = useLayer(history, layer)
    // Typing is one step, from the first letter to the moment the keyboard leaves.
    useEffect(() => {
        history.begin()
        return () => history.commit()
        // Only the layer opened decides when it starts over.
    }, [layer.id])
    return (
        <TextInput
            accessibilityLabel={say('image_text_label')}
            value={layer.text}
            onChangeText={text => change({ text }, `words ${layer.id}`)}
            placeholder={say('image_text_placeholder')}
            placeholderTextColor={theme.muted}
            autoFocus
            multiline
            style={{
                minHeight: 52,
                maxHeight: 120,
                paddingHorizontal: 14,
                paddingVertical: 12,
                borderRadius: RADIUS_SM,
                borderCurve: 'continuous',
                backgroundColor: theme.recessed,
                color: theme.ink,
                fontFamily: fontFor(400, locale),
                fontSize: 16,
                ...contentTextStyle(layer.text || say('image_text_placeholder')),
            }}
        />
    )
}

const GROUPS: readonly [FontGroup, StudioMessageKey][] = [
    ['sans', studioKey('image_font_sans_label')],
    ['serif', studioKey('image_font_serif_label')],
    ['display', studioKey('image_font_display_label')],
    ['hand', studioKey('image_font_hand_label')],
    ['mono', studioKey('image_font_mono_label')],
    ['arabic', studioKey('image_font_arabic_label')],
]

export function FontTray({
    history,
    layer,
}: Pick<TrayProps, 'history'> & { readonly layer: TextLayer }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const [group, setGroup] = useState<FontGroup>(
        FONTS.find(font => font.id === layer.typeface)?.group ?? 'sans'
    )
    const weights = faceWeights[layer.typeface] ?? []
    const nearest = (id: string, wanted: number) =>
        (faceWeights[id] ?? [wanted]).reduce((best, weight) =>
            Math.abs(weight - wanted) < Math.abs(best - wanted) ? weight : best
        )
    return (
        <>
            <ChipRow>
                {GROUPS.map(([id, name]) => (
                    <Chip
                        key={id}
                        label={say(name)}
                        selected={id === group}
                        onPress={() => setGroup(id)}
                    />
                ))}
            </ChipRow>
            <ChipRow key={group}>
                {FONTS.filter(font => font.group === group).map(font => (
                    <FacePreview
                        key={font.id}
                        id={font.id}
                        selected={font.id === layer.typeface}
                        onPress={() =>
                            change(now => ({
                                typeface: font.id,
                                weight: nearest(font.id, now.weight),
                            }))
                        }
                    />
                ))}
            </ChipRow>
            {weights.length > 1 ? (
                <Slider
                    label={say('image_font_weight_label')}
                    value={layer.weight}
                    min={weights[0]!}
                    max={weights.at(-1)!}
                    step={100}
                    {...gestureOf(history)}
                    onChange={weight => change(now => ({ weight: nearest(now.typeface, weight) }))}
                />
            ) : null}
        </>
    )
}

const ALIGNS: readonly [TextLayer['align'], IconName, StudioMessageKey][] = [
    ['left', 'alignStart', studioKey('image_align_left_label')],
    ['center', 'alignCenter', studioKey('image_align_center_label')],
    ['right', 'alignEnd', studioKey('image_align_right_label')],
]

export function TextStyleTray({
    history,
    layer,
    ink,
}: Pick<TrayProps, 'history'> & { readonly layer: TextLayer; readonly ink: string }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    return (
        <>
            <ChipRow>
                {STYLES.map(([style, name]) => (
                    <Chip
                        key={style}
                        label={say(name)}
                        onPress={() => change(now => textStyle(style, now.fontSize, ink))}
                    />
                ))}
            </ChipRow>
            <ChipRow>
                <Chip
                    icon="bold"
                    label={say('image_bold_label')}
                    selected={layer.weight >= 600}
                    onPress={() => change(now => ({ weight: toggleBold(now) }))}
                />
                <Chip
                    icon="italic"
                    label={say('image_italic_label')}
                    selected={layer.italic}
                    onPress={() => change(now => ({ italic: !now.italic }))}
                />
                <Chip
                    label="AA"
                    selected={layer.uppercase}
                    onPress={() => change(now => ({ uppercase: !now.uppercase }))}
                />
                {ALIGNS.map(([align, icon, name]) => (
                    <Chip
                        key={align}
                        icon={icon}
                        label={say(name)}
                        selected={layer.align === align}
                        onPress={() => change({ align })}
                    />
                ))}
            </ChipRow>
            <Slider
                label={say('image_font_size')}
                // Equal steps for the finger are equal ratios for the eye.
                value={Math.log2(layer.fontSize)}
                min={Math.log2(MIN_FONT_SIZE)}
                max={Math.log2(MAX_FONT_SIZE)}
                step={0.01}
                format={value => Math.round(2 ** value)}
                {...gestureOf(history)}
                onChange={value => change(now => scaledType(now, 2 ** value / now.fontSize))}
            />
            <Slider
                label={say('image_line_height_label')}
                value={layer.lineHeight * 100}
                min={70}
                max={250}
                {...gestureOf(history)}
                onChange={value => change({ lineHeight: value / 100 })}
            />
        </>
    )
}

export function TextColorTray({ history, used, layer }: TrayProps & { readonly layer: TextLayer }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const [part, setPart] = useState<'color' | 'outline' | 'background'>('color')
    const parts = [
        ['color', say('image_text_color_label')],
        ['outline', say('image_outline_label')],
        ['background', say('image_background_label')],
    ] as const
    return (
        <>
            <ChipRow>
                {parts.map(([id, name]) => (
                    <Chip
                        key={id}
                        label={name}
                        selected={id === part}
                        onPress={() => setPart(id)}
                    />
                ))}
            </ChipRow>
            <ColorRow
                key={part}
                value={part === 'outline' ? (layer.outline?.color ?? null) : layer[part]}
                used={used}
                {...(part === 'color' ? {} : { none: say('common_remove') })}
                {...gestureOf(history)}
                onChange={color =>
                    change(now => {
                        if (part === 'background') return { background: color }
                        if (part === 'color') return color === null ? {} : { color }
                        const width =
                            now.outline?.width ?? Math.max(1, Math.round(now.fontSize / 8))
                        return { outline: color === null ? null : { color, width } }
                    })
                }
            />
            {part === 'outline' && layer.outline !== null ? (
                <Slider
                    label={say('image_thickness_label')}
                    value={(layer.outline.width / layer.fontSize) * 100}
                    min={1}
                    max={40}
                    {...gestureOf(history)}
                    onChange={value =>
                        change(now => ({
                            outline: now.outline && {
                                ...now.outline,
                                width: (now.fontSize * value) / 100,
                            },
                        }))
                    }
                />
            ) : null}
        </>
    )
}

export function ShapeTray({
    history,
    used,
    layer,
    page,
}: TrayProps & { readonly layer: ShapeLayer; readonly page: Size }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const open = isOpenShape(layer.shape)
    const [part, setPart] = useState<'fill' | 'stroke'>(open ? 'stroke' : 'fill')
    const thickest = Math.max(20, Math.round(Math.max(page.width, page.height) / 20))
    return (
        <>
            {open ? null : (
                <ChipRow>
                    <Chip
                        label={say('image_fill_label')}
                        selected={part === 'fill'}
                        onPress={() => setPart('fill')}
                    />
                    <Chip
                        label={say('image_outline_label')}
                        selected={part === 'stroke'}
                        onPress={() => setPart('stroke')}
                    />
                </ChipRow>
            )}
            <ColorRow
                key={part}
                value={layer[part]}
                used={used}
                {...(open ? {} : { none: say('common_remove') })}
                {...gestureOf(history)}
                onChange={color => change(part === 'fill' ? { fill: color } : { stroke: color })}
            />
            {layer.stroke !== null && part === 'stroke' ? (
                <Slider
                    label={say('image_thickness_label')}
                    value={layer.strokeWidth}
                    min={1}
                    max={thickest}
                    {...gestureOf(history)}
                    onChange={strokeWidth => change({ strokeWidth })}
                />
            ) : null}
            {layer.shape === 'rect' ? <RadiusSlider history={history} layer={layer} /> : null}
        </>
    )
}

const STROKE_TOOLS: readonly [StrokeTool, IconName, StudioMessageKey][] = [
    ['pencil', 'pencil', studioKey('image_pencil_label')],
    ['brush', 'brush', studioKey('image_brush_label')],
    ['eraser', 'eraser', studioKey('image_eraser_label')],
]

/** What the finger draws next. */
export function DrawTray({
    look,
    used,
    page,
    onTool,
    onColor,
    onSize,
}: {
    readonly look: Omit<Stroke, 'points'>
    readonly used: readonly string[]
    readonly page: Size
    readonly onTool: (tool: StrokeTool) => void
    readonly onColor: (color: string) => void
    readonly onSize: (size: number) => void
}) {
    const { say, theme, locale } = useApp()
    const nothing = () => undefined
    return (
        <>
            <ChipRow>
                {STROKE_TOOLS.map(([tool, icon, name]) => (
                    <Chip
                        key={tool}
                        icon={icon}
                        label={say(name)}
                        showLabel
                        selected={look.tool === tool}
                        onPress={() => onTool(tool)}
                    />
                ))}
            </ChipRow>
            {look.tool === 'eraser' ? (
                // As tall as the colors, so that the page does not move under the finger.
                <View style={{ minHeight: 36, justifyContent: 'center' }}>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            ...contentTextStyle(say('image_eraser_hint')),
                        }}>
                        {say('image_eraser_hint')}
                    </Text>
                </View>
            ) : (
                <ColorRow
                    value={look.color}
                    used={used}
                    onStart={nothing}
                    onEnd={nothing}
                    onChange={color => color !== null && onColor(color)}
                />
            )}
            <Slider
                key={look.tool}
                label={say('image_thickness_label')}
                value={look.size}
                min={1}
                max={Math.max(40, Math.round(Math.max(page.width, page.height) / 8))}
                onStart={nothing}
                onEnd={nothing}
                onChange={onSize}
            />
        </>
    )
}

export function DrawingColorTray({
    history,
    used,
    layer,
}: TrayProps & { readonly layer: DrawingLayer }) {
    const change = useLayer(history, layer)
    return (
        <ColorRow
            value={drawingColor(layer)}
            used={used}
            {...gestureOf(history)}
            onChange={color => color !== null && change(recolored(layer, color))}
        />
    )
}

export function RadiusSlider({
    history,
    layer,
}: Pick<TrayProps, 'history'> & { readonly layer: ShapeLayer | ImageLayer | BlurLayer }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const largest = Math.max(1, Math.min(layer.width, layer.height) / 2)
    return (
        <Slider
            label={say('image_corner_radius_label')}
            value={Math.min(100, (layer.radius / largest) * 100)}
            min={0}
            max={100}
            {...gestureOf(history)}
            onChange={value => change({ radius: (largest * value) / 100 })}
        />
    )
}

export function BlurTray({
    history,
    layer,
    page,
}: Pick<TrayProps, 'history'> & { readonly layer: BlurLayer; readonly page: Size }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const strongest = Math.max(40, Math.round(Math.max(page.width, page.height) / 12))
    return (
        <>
            <ChipRow>
                <Chip
                    label={say('image_blur_soft_label')}
                    selected={layer.effect === 'blur'}
                    onPress={() => change({ effect: 'blur' })}
                />
                <Chip
                    label={say('image_blur_pixels_label')}
                    selected={layer.effect === 'pixels'}
                    onPress={() => change({ effect: 'pixels' })}
                />
            </ChipRow>
            <Slider
                label={say('image_blur_strength_label')}
                value={layer.amount}
                min={4}
                max={strongest}
                {...gestureOf(history)}
                onChange={amount => change({ amount })}
            />
            <RadiusSlider history={history} layer={layer} />
        </>
    )
}

export function OpacityTray({
    history,
    layer,
    ids,
}: Pick<TrayProps, 'history'> & { readonly layer: Layer; readonly ids: readonly string[] }) {
    const { say } = useApp()
    return (
        <Slider
            label={say('image_opacity_label')}
            value={layer.opacity * 100}
            min={0}
            max={100}
            {...gestureOf(history)}
            onChange={value =>
                history.apply(now => patchLayers(now, ids, () => ({ opacity: value / 100 })))
            }
        />
    )
}

const PRESETS: readonly [PagePreset, StudioMessageKey][] = [
    ['original', studioKey('image_preset_source_label')],
    ['square', studioKey('image_preset_square_label')],
    ['portrait', studioKey('image_preset_portrait_label')],
    ['wide', studioKey('image_preset_wide_label')],
    ['story', studioKey('image_preset_story_label')],
]

/** The size of the page, and its color where no photo covers it. */
export function PageTray({
    history,
    used,
    original,
    onResized,
}: TrayProps & { readonly original: Size | null; readonly onResized: () => void }) {
    const { say } = useApp()
    const { page } = history.document
    const current = matchPreset(page, original)
    return (
        <>
            <ChipRow>
                {PRESETS.map(([preset, name]) => {
                    const size = preset === 'original' ? original : PAGE_PRESETS[preset]
                    if (size === null) return null
                    return (
                        <Chip
                            key={preset}
                            label={say(name)}
                            selected={preset === current}
                            onPress={() => {
                                history.update(now => resizePage(now, size, layerHeight))
                                onResized()
                            }}
                        />
                    )
                })}
            </ChipRow>
            {basePhoto(history.document) === null ? (
                <ColorRow
                    value={page.color}
                    used={used}
                    none={say('common_remove')}
                    {...gestureOf(history)}
                    onChange={color =>
                        history.apply(now => ({ ...now, page: { ...now.page, color } }))
                    }
                />
            ) : null}
        </>
    )
}

const KIND_ICONS: Record<Exclude<Layer['kind'], 'shape'>, IconName> = {
    text: 'text',
    image: 'gallery',
    vector: 'pen',
    drawing: 'pencil',
    blur: 'blur',
}

const SHAPE_NAMES: Record<ShapeLayer['shape'], StudioMessageKey> = {
    rect: studioKey('image_rectangle_label'),
    ellipse: studioKey('image_circle_label'),
    line: studioKey('image_line_label'),
    arrow: studioKey('image_arrow_label'),
}

const KIND_NAMES: Record<Exclude<Layer['kind'], 'text'>, StudioMessageKey> = {
    image: studioKey('image_picture_label'),
    vector: studioKey('image_drawing_label'),
    drawing: studioKey('image_drawing_label'),
    shape: studioKey('image_shapes_label'),
    blur: studioKey('image_blur_label'),
}

/** Everything on the page, the top first: what a finger cannot reach is found here. */
export function LayersTray({
    history,
    images,
    picked,
    onSelect,
}: Pick<TrayProps, 'history'> & {
    readonly images: EditorImages
    readonly picked: readonly string[]
    readonly onSelect: (id: string) => void
}) {
    const { say, theme, locale } = useApp()
    const { document } = history
    const photo = basePhoto(document)
    // A long press starts gathering layers, to make a group of them.
    const [marked, setMarked] = useState<readonly string[]>([])
    if (document.layers.length === 0) return <Label>{say('image_empty_hint')}</Label>
    const mark = (id: string) =>
        setMarked(now =>
            now.includes(id)
                ? now.filter(item => item !== id)
                : [...now, ...withGroup(document, id)]
        )
    const toggle = (layer: Layer, name: 'hidden' | 'locked') =>
        history.update(now => patchLayers(now, [layer.id], item => ({ [name]: !item[name] })))
    return (
        <>
            {marked.length > 1 ? (
                <ChipRow>
                    <Chip
                        icon="layers"
                        label={say('image_group_action')}
                        showLabel
                        onPress={() => {
                            history.update(now => groupLayers(now, marked))
                            setMarked([])
                            onSelect(marked[0]!)
                        }}
                    />
                </ChipRow>
            ) : null}
            <ScrollView style={{ maxHeight: 240, marginHorizontal: -8 }}>
                {[...document.layers].reverse().map(layer => {
                    const active =
                        marked.length > 0 ? marked.includes(layer.id) : picked.includes(layer.id)
                    const name =
                        layer === photo
                            ? say('image_photo_label')
                            : layer.kind === 'text'
                              ? layer.text.trim().replaceAll(/\s+/gu, ' ') ||
                                say('image_text_label')
                              : say(
                                    layer.kind === 'shape'
                                        ? SHAPE_NAMES[layer.shape]
                                        : KIND_NAMES[layer.kind]
                                )
                    const icon: IconName =
                        layer.kind === 'shape' ? 'square' : KIND_ICONS[layer.kind]
                    return (
                        <View
                            key={layer.id}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                minHeight: 48,
                                borderRadius: RADIUS_SM,
                                backgroundColor: active ? theme.recessed : 'transparent',
                                // Members of a group stand in from the edge, under one another.
                                marginStart: layer.group === null ? 0 : 20,
                            }}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ selected: active }}
                                onLongPress={() => {
                                    if (layer !== photo) mark(layer.id)
                                }}
                                onPress={() =>
                                    marked.length > 0 && layer !== photo
                                        ? mark(layer.id)
                                        : onSelect(layer.id)
                                }
                                style={{
                                    flex: 1,
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                    minHeight: 48,
                                    paddingStart: 8,
                                    opacity: layer.hidden ? 0.45 : 1,
                                }}>
                                {layer.kind === 'image' ? (
                                    <Image
                                        source={images.source(layer.assetId)}
                                        contentFit="cover"
                                        style={{ width: 32, height: 32, borderRadius: 4 }}
                                    />
                                ) : (
                                    <View style={{ width: 32, alignItems: 'center' }}>
                                        <SolarIcon name={icon} color={theme.muted} size={20} />
                                    </View>
                                )}
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        flex: 1,
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                    }}>
                                    {name}
                                </Text>
                            </Pressable>
                            <RowAction
                                icon={layer.hidden ? 'eyeOff' : 'eye'}
                                label={
                                    layer.hidden ? say('image_show_label') : say('image_hide_label')
                                }
                                onPress={() => toggle(layer, 'hidden')}
                            />
                            {layer === photo ? (
                                <View style={{ width: 44 }} />
                            ) : (
                                <RowAction
                                    icon={layer.locked ? 'lock' : 'unlock'}
                                    label={
                                        layer.locked
                                            ? say('image_unlock_label')
                                            : say('image_lock_label')
                                    }
                                    onPress={() => toggle(layer, 'locked')}
                                />
                            )}
                        </View>
                    )
                })}
            </ScrollView>
        </>
    )
}

function RowAction({
    icon,
    label,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 44,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.muted} size={20} />
        </Pressable>
    )
}

/** The color that reads over what the page shows. */
export const inkOf = (history: EditorHistory): string =>
    basePhoto(history.document) === null
        ? readableOn(history.document.page.color ?? '#ffffff')
        : '#ffffff'
