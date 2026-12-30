import {
    ADJUSTMENTS,
    alignLayers,
    groupsAround,
    MAX_NAME,
    renameLayers,
    reorder,
    stackRows,
    type LayerMove,
    type StackRow,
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
    type StrokeTool,
    type FontGroup,
    type ImageLayer,
    type Layer,
    type LayerPatch,
    type PagePreset,
    type PathCap,
    type PathJoin,
    type PathLayer,
    type Pen,
    type ShapeLayer,
    type Size,
    type TextLayer,
    type TextStyle,
    jointOf,
    pagePath,
} from '@postdot/image-model'
import type { SkImage } from '@shopify/react-native-skia'
import { Image } from 'expo-image'
import { useEffect, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native'

import { askName } from '../../lib/ask'
import { formatLocaleNumber } from '../../lib/dates'
import { isRtlLocale, type MobileLocale } from '../../lib/i18n'
import { useApp } from '../../lib/state'
import { studioKey, type StudioMessageKey } from '../../lib/studio-messages'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'
import { CheckMark } from '../queue/CheckMark'
import { ColorRow } from './color-row'
import { Chip, ChipRow, DoneButton, Slider, TrayHeader } from './controls'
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
                            borderRadius: RADIUS,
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
                borderRadius: RADIUS,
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
}: TrayProps & { readonly layer: ShapeLayer | PathLayer; readonly page: Size }) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    const open = layer.kind === 'shape' && isOpenShape(layer.shape)
    const [part, setPart] = useState<'fill' | 'stroke'>(
        open || layer.fill === null ? 'stroke' : 'fill'
    )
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
            {layer.kind === 'shape' && layer.shape === 'rect' ? (
                <RadiusSlider history={history} layer={layer} />
            ) : null}
        </>
    )
}

const ENDS: readonly [PathCap, StudioMessageKey][] = [
    ['round', studioKey('image_path_round_label')],
    ['butt', studioKey('image_path_flat_label')],
    ['square', studioKey('image_path_square_label')],
]

const TURNS: readonly [PathJoin, StudioMessageKey][] = [
    ['round', studioKey('image_path_round_label')],
    ['miter', studioKey('image_path_sharp_label')],
]

/** How the line of a path ends and turns. */
export function LineTray({
    history,
    layer,
}: {
    readonly history: EditorHistory
    readonly layer: PathLayer
}) {
    const { say } = useApp()
    const change = useLayer(history, layer)
    return (
        <>
            {layer.closed ? null : (
                <>
                    <Label>{say('image_path_ends_label')}</Label>
                    <ChipRow>
                        {ENDS.map(([cap, name]) => (
                            <Chip
                                key={cap}
                                label={say(name)}
                                selected={layer.cap === cap}
                                onPress={() => change({ cap })}
                            />
                        ))}
                    </ChipRow>
                </>
            )}
            <Label>{say('image_path_corners_label')}</Label>
            <ChipRow>
                {TURNS.map(([join, name]) => (
                    <Chip
                        key={join}
                        label={say(name)}
                        selected={layer.join === join}
                        onPress={() => change({ join })}
                    />
                ))}
            </ChipRow>
        </>
    )
}

/** A place typed by hand, with the comma of many languages. Null for what is not a number. */
function typedNumber(typed: string): number | null {
    const text = typed.trim().replace(',', '.')
    const value = Number(text)
    return text !== '' && Number.isFinite(value) && Math.abs(value) < 100_000 ? value : null
}

const shownNumber = (locale: MobileLocale, value: number) =>
    formatLocaleNumber(locale, Math.round(value))

/** The points of the path that is open, also for who does not touch them one by one. */
export function PointsTray({
    pen,
    several,
    onSeveral,
    apart,
    onApart,
    onDone,
}: {
    readonly pen: Pen
    readonly several: boolean
    readonly onSeveral: (several: boolean) => void
    /** The next pull of a handle leaves the one that faces it. */
    readonly apart: boolean
    readonly onApart: (apart: boolean) => void
    readonly onDone: () => void
}) {
    const { say, t, theme, rtl, locale } = useApp()
    const { picked, shaped } = pen
    if (shaped === null) return null
    const count = shaped.points.length
    const index = picked.length === 1 ? picked[0]! : null
    const point = index === null ? null : pagePath(shaped)[index]!
    const joint = apart ? 'apart' : jointOf(pen)
    const step = (by: 1 | -1) =>
        pen.pick([index === null ? (by === 1 ? 0 : count - 1) : (index + by + count) % count])
    const place = (axis: 'x' | 'y') => {
        if (point === null || index === null) return
        const label = `${say('image_position_label')} ${axis.toUpperCase()}`
        askName(
            {
                title: label,
                value: String(Math.round(point[axis] * 10) / 10),
                keyboardType: 'number',
                maxLength: 8,
                yes: say('common_save'),
                no: say('common_cancel'),
                validate: typed => (typedNumber(typed) === null ? label : null),
            },
            typed => {
                const to = typedNumber(typed)
                if (to !== null) pen.place(index, { [axis]: to }, `point ${axis} ${index}`)
            }
        )
    }
    const key = (icon: IconName, label: string, onPress: () => void) => (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 44,
                height: 44,
                alignItems: 'center',
                justifyContent: 'center',
                opacity: pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={20} />
        </Pressable>
    )
    return (
        <>
            <TrayHeader
                title={
                    index !== null
                        ? say('image_path_point_label', { number: index + 1, count })
                        : picked.length > 0
                          ? `${formatLocaleNumber(locale, picked.length)} / ${formatLocaleNumber(locale, count)}`
                          : say('image_path_points_label')
                }
                onDone={onDone}>
                {key(rtl ? 'chevronRight' : 'chevronLeft', say('image_path_previous_label'), () =>
                    step(-1)
                )}
                {key(rtl ? 'chevronLeft' : 'chevronRight', say('image_path_next_label'), () =>
                    step(1)
                )}
                {picked.length === 0 ? null : key('trash', say('common_delete'), pen.removePicked)}
            </TrayHeader>
            {/* One height with and without a picked point: the page stays under the finger. */}
            <View style={{ minHeight: 44, justifyContent: 'center' }}>
                <ChipRow>
                    <Chip
                        icon="checklist"
                        label={t('image_points_several')}
                        selected={several}
                        onPress={() => onSeveral(!several)}
                    />
                    {picked.length === 0 ? (
                        <View style={{ justifyContent: 'center' }}>
                            <Label>
                                {t(several ? 'image_points_several_hint' : 'image_points_hint')}
                            </Label>
                        </View>
                    ) : (
                        <>
                            <Chip
                                label={say('image_path_corner_label')}
                                selected={joint === 'corner'}
                                onPress={() => {
                                    onApart(false)
                                    pen.join(picked, false)
                                }}
                            />
                            <Chip
                                label={say('image_path_smooth_label')}
                                selected={joint === 'smooth'}
                                onPress={() => {
                                    onApart(false)
                                    if (pen.smooth() !== true) pen.join(picked, true)
                                }}
                            />
                            <Chip
                                label={t('image_points_apart')}
                                selected={joint === 'apart'}
                                onPress={() => {
                                    // A corner has no handle to pull until it is bent.
                                    if (joint === 'corner') pen.join(picked, true)
                                    onApart(true)
                                }}
                            />
                            {point === null ? null : (
                                <>
                                    <Chip
                                        label={`X ${shownNumber(locale, point.x)}`}
                                        onPress={() => place('x')}
                                    />
                                    <Chip
                                        label={`Y ${shownNumber(locale, point.y)}`}
                                        onPress={() => place('y')}
                                    />
                                </>
                            )}
                        </>
                    )}
                </ChipRow>
            </View>
        </>
    )
}

/** What a finger draws with: strokes, or the points of a path. */
export type DrawTool = StrokeTool | 'pen'

const DRAW_TOOLS: readonly [DrawTool, IconName, StudioMessageKey][] = [
    ['pen', 'penTool', studioKey('image_pen_label')],
    ['pencil', 'pencil', studioKey('image_pencil_label')],
    ['brush', 'brush', studioKey('image_brush_label')],
    ['eraser', 'eraser', studioKey('image_eraser_label')],
]

export type StrokePart = 'color' | 'size'

/**
 * What the finger draws next, on one line: the page is what matters now. The color and the
 * width open over it, and leave as soon as something is drawn.
 */
export function DrawTray({
    look,
    used,
    page,
    part,
    nothingToErase,
    onPart,
    onTool,
    onColor,
    onSize,
    onDone,
}: {
    readonly look: { readonly tool: DrawTool; readonly color: string; readonly size: number }
    readonly used: readonly string[]
    readonly page: Size
    readonly part: StrokePart | null
    readonly nothingToErase: boolean
    readonly onPart: (part: StrokePart | null) => void
    readonly onTool: (tool: DrawTool) => void
    readonly onColor: (color: string) => void
    readonly onSize: (size: number) => void
    readonly onDone: () => void
}) {
    const { say, t, theme, locale } = useApp()
    const nothing = () => undefined
    const largest = Math.max(40, Math.round(Math.max(page.width, page.height) / 8))
    const toggle = (next: StrokePart) => onPart(part === next ? null : next)
    const erasing = look.tool === 'eraser'
    const square = (selected: boolean) => ({
        width: 44,
        height: 44,
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
        borderRadius: RADIUS,
        backgroundColor: selected ? theme.selected : 'transparent',
    })
    return (
        <>
            {part === 'color' && !erasing ? (
                <ColorRow
                    value={look.color}
                    used={used}
                    onStart={nothing}
                    onEnd={nothing}
                    onChange={color => color !== null && onColor(color)}
                />
            ) : null}
            {part === 'size' ? (
                <Slider
                    key={look.tool}
                    label={say('image_thickness_label')}
                    value={look.size}
                    min={1}
                    max={largest}
                    onStart={nothing}
                    onEnd={nothing}
                    onChange={onSize}
                />
            ) : null}
            {erasing && nothingToErase ? <Label>{say('image_eraser_hint')}</Label> : null}
            {look.tool === 'pen' && part === null ? <Label>{t('image_pen_hint')}</Label> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                {DRAW_TOOLS.map(([tool, icon, name]) => (
                    <Chip
                        key={tool}
                        icon={icon}
                        label={say(name)}
                        selected={look.tool === tool}
                        onPress={() => {
                            onPart(null)
                            onTool(tool)
                        }}
                    />
                ))}
                <View style={{ flex: 1 }} />
                {erasing ? null : (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('image_color_label')}
                        accessibilityState={{ expanded: part === 'color' }}
                        onPress={() => toggle('color')}
                        style={square(part === 'color')}>
                        <View
                            style={{
                                width: 24,
                                height: 24,
                                borderRadius: circle(24),
                                borderWidth: 2,
                                borderColor: theme.muted,
                                backgroundColor: look.color,
                            }}
                        />
                    </Pressable>
                )}
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={say('image_thickness_label')}
                    accessibilityState={{ expanded: part === 'size' }}
                    onPress={() => toggle('size')}
                    style={square(part === 'size')}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 14,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {formatLocaleNumber(locale, Math.round(look.size))}
                    </Text>
                </Pressable>
                <DoneButton onPress={onDone} />
            </View>
        </>
    )
}

const PLACES: readonly ['x' | 'y', number, IconName, StudioMessageKey][] = [
    ['x', 0, 'objectLeft', studioKey('image_align_left_label')],
    ['x', 0.5, 'objectCenter', studioKey('image_align_center_label')],
    ['x', 1, 'objectRight', studioKey('image_align_right_label')],
    ['y', 0, 'objectTop', studioKey('image_align_top_label')],
    ['y', 0.5, 'objectMiddle', studioKey('image_align_middle_label')],
    ['y', 1, 'objectBottom', studioKey('image_align_bottom_label')],
]

const MOVES: readonly [LayerMove, StudioMessageKey][] = [
    ['front', studioKey('image_layer_front_label')],
    ['forward', studioKey('image_layer_forward_label')],
    ['backward', studioKey('image_layer_backward_label')],
    ['back', studioKey('image_layer_back_label')],
]

/** Where the object stands on the page, and over or under what. */
export function PositionTray({
    history,
    ids,
}: Pick<TrayProps, 'history'> & { readonly ids: readonly string[] }) {
    const { say, theme } = useApp()
    return (
        <>
            {/* The page has a left and a right, whatever the language. */}
            <View style={{ flexDirection: 'row', gap: 6, direction: 'ltr' }}>
                {PLACES.map(([axis, share, icon, name]) => (
                    <Pressable
                        key={name}
                        accessibilityRole="button"
                        accessibilityLabel={say(name)}
                        onPress={() =>
                            history.update(now => alignLayers(now, ids, axis, share, layerHeight))
                        }
                        style={({ pressed }) => ({
                            flex: 1,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            borderRadius: RADIUS,
                            backgroundColor: theme.recessed,
                            opacity: pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name={icon} color={theme.ink} size={22} />
                    </Pressable>
                ))}
            </View>
            <ChipRow>
                {MOVES.map(([move, name]) => (
                    <Chip
                        key={move}
                        label={say(name)}
                        onPress={() => history.update(now => reorder(now, new Set(ids), move))}
                    />
                ))}
            </ChipRow>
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
    path: 'pen',
    blur: 'blur',
}

const SHAPE_ICONS: Record<ShapeLayer['shape'], IconName> = {
    rect: 'square',
    ellipse: 'circle',
    line: 'line',
    arrow: 'arrow',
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
    path: studioKey('image_path_label'),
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
    /** Picks a layer, or the group it is in at that depth. */
    readonly onSelect: (id: string, depth: number) => void
}) {
    const { say, theme, locale } = useApp()
    const { document } = history
    const photo = basePhoto(document)
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
    // Layers being ticked, to make a group of them. A long press begins it too.
    const [marked, setMarked] = useState<readonly string[] | null>(null)
    if (document.layers.length === 0) return <Label>{say('image_empty_hint')}</Label>
    const nameOf = ({ group, layers }: StackRow): string => {
        const layer = layers[0]!
        if (group !== null) return group.name ?? say('image_group_label')
        if (layer.name !== null) return layer.name
        if (layer === photo) return say('image_photo_label')
        if (layer.kind === 'text')
            return layer.text.trim().replaceAll(/\s+/gu, ' ') || say('image_text_label')
        return say(layer.kind === 'shape' ? SHAPE_NAMES[layer.shape] : KIND_NAMES[layer.kind])
    }
    const rows = stackRows(document, closed)
    const idsOf = (row: StackRow) => row.layers.map(({ id }) => id)
    const gathering = marked !== null
    const chosen = marked ?? picked
    const loose = rows.filter(({ path, layers }) => path.length === 0 && layers[0] !== photo)
    const single = rows.find(row => {
        const ids = idsOf(row)
        return ids.length === chosen.length && ids.every(id => chosen.includes(id))
    })
    const mark = (row: StackRow) => {
        const ids = idsOf(row)
        setMarked(now => {
            const held = now ?? []
            return ids.every(id => held.includes(id))
                ? held.filter(id => !ids.includes(id))
                : [...new Set([...held, ...ids])]
        })
    }
    const toggle = (row: StackRow, name: 'hidden' | 'locked', value: boolean) =>
        history.update(now => patchLayers(now, idsOf(row), () => ({ [name]: value })))
    return (
        <>
            <ChipRow>
                {loose.length < 2 && !gathering ? null : (
                    <Chip
                        icon="layers"
                        label={say('image_group_action')}
                        showLabel
                        selected={gathering && marked.length > 1 && single === undefined}
                        onPress={() => {
                            if (marked === null) return setMarked([])
                            if (marked.length < 2 || single !== undefined) return setMarked(null)
                            const depth = groupsAround(document, marked).length
                            history.update(now => groupLayers(now, marked))
                            setMarked(null)
                            onSelect(marked[0]!, depth)
                        }}
                    />
                )}
                {gathering ? (
                    <Chip label={say('common_cancel')} onPress={() => setMarked(null)} />
                ) : single === undefined ? null : (
                    <Chip
                        icon="pen"
                        label={say('channel_rename')}
                        showLabel
                        onPress={() =>
                            askName(
                                {
                                    title: say('channel_rename'),
                                    value: nameOf(single),
                                    maxLength: MAX_NAME,
                                    yes: say('common_save'),
                                    no: say('common_cancel'),
                                },
                                typed => {
                                    if (typed !== nameOf(single))
                                        history.update(now =>
                                            renameLayers(now, idsOf(single), typed)
                                        )
                                }
                            )
                        }
                    />
                )}
            </ChipRow>
            <ScrollView style={{ maxHeight: 240, marginHorizontal: -8 }}>
                {rows.map(row => {
                    const layer = row.layers[0]!
                    const { group } = row
                    const ids = idsOf(row)
                    const active = ids.every(id => chosen.includes(id))
                    const hidden = row.layers.every(item => item.hidden)
                    const locked = row.layers.every(item => item.locked)
                    const shut = group !== null && closed.has(group.id)
                    const icon: IconName =
                        layer.kind === 'shape' ? SHAPE_ICONS[layer.shape] : KIND_ICONS[layer.kind]
                    return (
                        <View
                            key={row.key}
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                minHeight: 48,
                                borderRadius: RADIUS,
                                backgroundColor: active ? theme.recessed : 'transparent',
                                // What is in a group stands in from the edge, under its row.
                                paddingStart: Math.min(row.path.length, 5) * 18,
                            }}>
                            {group === null ? null : (
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityLabel={nameOf(row)}
                                    accessibilityState={{ expanded: !shut }}
                                    onPress={() => {
                                        const next = new Set(closed)
                                        if (!next.delete(group.id)) next.add(group.id)
                                        setClosed(next)
                                    }}
                                    style={{
                                        width: 40,
                                        height: 48,
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}>
                                    <SolarIcon
                                        name={
                                            shut
                                                ? isRtlLocale(locale)
                                                    ? 'chevronLeft'
                                                    : 'chevronRight'
                                                : 'chevronDown'
                                        }
                                        color={theme.muted}
                                        size={18}
                                    />
                                </Pressable>
                            )}
                            <Pressable
                                accessibilityRole="button"
                                accessibilityState={{ selected: active }}
                                onLongPress={() => {
                                    if (layer !== photo) mark(row)
                                }}
                                onPress={() => {
                                    if (gathering && layer !== photo) mark(row)
                                    else onSelect(layer.id, row.path.length)
                                }}
                                style={{
                                    flex: 1,
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                    minHeight: 48,
                                    paddingStart: group === null ? 8 : 0,
                                    opacity: hidden ? 0.45 : 1,
                                }}>
                                {gathering && layer !== photo ? (
                                    <CheckMark state={active ? 'all' : 'none'} />
                                ) : null}
                                {group !== null ? null : layer.kind === 'image' ? (
                                    <Image
                                        source={images.source(layer.assetId)}
                                        contentFit="cover"
                                        style={{ width: 32, height: 32, borderRadius: RADIUS }}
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
                                    {nameOf(row)}
                                </Text>
                            </Pressable>
                            <RowAction
                                icon={hidden ? 'eyeOff' : 'eye'}
                                label={hidden ? say('image_show_label') : say('image_hide_label')}
                                onPress={() => toggle(row, 'hidden', !hidden)}
                            />
                            {layer === photo ? (
                                <View style={{ width: 44 }} />
                            ) : (
                                <RowAction
                                    icon={locked ? 'lock' : 'unlock'}
                                    label={
                                        locked ? say('image_unlock_label') : say('image_lock_label')
                                    }
                                    onPress={() => toggle(row, 'locked', !locked)}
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
