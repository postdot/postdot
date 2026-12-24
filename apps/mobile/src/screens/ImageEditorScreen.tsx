import {
    applyCrop,
    basePhoto,
    copyLayers,
    createBlankDocument,
    createBlur,
    createImage,
    createPhotoDocument,
    createShape,
    createText,
    documentColors,
    MAX_LAYERS,
    mirror,
    openCrop,
    parseDocument,
    refitPhoto,
    reorder,
    resetCrop,
    setRatio,
    splitAngle,
    straighten,
    toFrame,
    turnLeft,
    ungroupLayers,
    visibleSize,
    withGroup,
    type CropState,
    type ImageDocument,
    type ImageLayer,
    type Layer,
    type ShapeKind,
    type Size,
} from '@postdot/image-model'
import * as ImagePicker from 'expo-image-picker'
import { useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from 'react'
import { ActivityIndicator, BackHandler, Keyboard, Pressable, Text, View } from 'react-native'
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { IconName } from '../components/Icon'
import { SolarIcon } from '../components/Icon'
import { Chip, ChipRow, Slider, ToolButton, ToolRow } from '../components/image-editor/controls'
import { CropStage, viewOfCrop } from '../components/image-editor/crop-stage'
import { loadFacesOf, onFaces } from '../components/image-editor/fonts'
import { useHistory } from '../components/image-editor/history'
import { EditorImages, paletteOf } from '../components/image-editor/images'
import { boxOf, fitText, layerHeight } from '../components/image-editor/measure'
import { renderFile, savesAsJpeg } from '../components/image-editor/save'
import { Stage } from '../components/image-editor/stage'
import {
    EffectsTray,
    FiltersTray,
    AdjustTray,
    BlurTray,
    FontTray,
    inkOf,
    LayersTray,
    OpacityTray,
    PageTray,
    RadiusSlider,
    ShapeTray,
    TextColorTray,
    TextStyleTray,
    WordsTray,
} from '../components/image-editor/trays'
import { fitView, type View as StageView } from '../components/image-editor/view'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { ConfirmSubject, ErrorBanner } from '../components/ui'
import {
    getMedia,
    mediaContentSource,
    uploadPickedMedia,
    type MediaReference,
    type PickedMediaFile,
} from '../lib/api'
import type { EditingSource } from '../lib/image-editing'
import type { LibraryAttachment } from '../lib/media-library'
import { invalidateProjectQueries } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { fontFor, RADIUS_SM } from '../lib/theme'

interface Opened {
    readonly document: ImageDocument
    readonly images: EditorImages
    readonly fileName: string | null
    readonly mimeType: string | null
}

/** The stored document of a picture made in the editor, or null for an ordinary one. */
function storedDocument({ asset }: MediaReference): ImageDocument | null {
    if (!asset.editorState) return null
    try {
        const saved = parseDocument(JSON.parse(asset.editorState))
        // Version 1 pointed at its own flattened file this way.
        for (const layer of saved?.layers ?? []) {
            if (layer.kind === 'image' && layer.assetId === 'editor:self') layer.assetId = asset.id
        }
        return saved
    } catch {
        return null
    }
}

const sizeOf = (image: { width(): number; height(): number }): Size => ({
    width: image.width(),
    height: image.height(),
})

export function ImageEditorScreen({
    source,
    onClose,
    onSaved,
}: {
    readonly source: EditingSource
    readonly onClose: () => void
    readonly onSaved: (saved: LibraryAttachment) => void
}) {
    const { say, theme, client, connection, projectId } = useApp()
    const insets = useSafeAreaInsets()
    const [opened, setOpened] = useState<Opened | 'failed' | null>(null)

    useEffect(() => {
        if (client === null || connection === null || projectId === null) return
        let active = true
        const images = new EditorImages(assetId =>
            mediaContentSource(connection.serverUrl, connection.credentials, projectId, assetId)
        )
        const open = async (): Promise<Opened> => {
            if (source.kind === 'blank') {
                return { document: createBlankDocument(), images, fileName: null, mimeType: null }
            }
            if (source.kind === 'file') {
                const { uri, fileName, mimeType } = source
                images.addFile({ uri, fileName, mimeType: mimeType ?? 'image/jpeg' })
                const image = await images.load(uri)
                return {
                    document: createPhotoDocument(uri, sizeOf(image)),
                    images,
                    fileName,
                    mimeType,
                }
            }
            const media = await getMedia(client, projectId, source.assetId)
            const original = media.representations.find(({ kind }) => kind === 'original')
            const about = {
                images,
                fileName: media.asset.originalFilename,
                mimeType: original?.detectedContentType ?? null,
            }
            const saved = storedDocument(media)
            if (saved !== null) {
                try {
                    await Promise.all([images.loadAll(saved), loadFacesOf(saved.layers)])
                    const photo = basePhoto(saved)
                    const image = photo && images.get(photo.assetId)
                    return {
                        ...about,
                        document: image
                            ? refitPhoto(saved, visibleSize(photo, sizeOf(image)))
                            : saved,
                    }
                } catch {
                    // One of its pictures is gone: the flattened result can still be edited.
                }
            }
            const image = await images.load(media.asset.id)
            return { ...about, document: createPhotoDocument(media.asset.id, sizeOf(image)) }
        }
        open().then(
            result => active && setOpened(result),
            () => active && setOpened('failed')
        )
        return () => {
            active = false
        }
    }, [source, client, connection, projectId])

    if (opened !== null && opened !== 'failed') {
        return <Workspace opened={opened} onClose={onClose} onSaved={onSaved} />
    }
    return (
        <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
            <View style={{ flexDirection: 'row', paddingHorizontal: 4 }}>
                <HeaderButton icon="close" label={say('common_close')} onPress={onClose} />
            </View>
            <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
                {opened === 'failed' ? (
                    <ErrorBanner message={say('media_editor_unreadable')} />
                ) : (
                    <ActivityIndicator color={theme.muted} />
                )}
            </View>
        </View>
    )
}

function HeaderButton({
    icon,
    label,
    disabled = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                opacity: disabled ? 0.3 : pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} />
        </Pressable>
    )
}

type Tray =
    | 'adjust'
    | 'filters'
    | 'effects'
    | 'words'
    | 'font'
    | 'style'
    | 'color'
    | 'shape'
    | 'shapes'
    | 'radius'
    | 'blur'
    | 'opacity'
    | 'order'
    | 'page'
    | 'layers'

const NONE: readonly string[] = []

function refitTexts(document: ImageDocument): ImageDocument {
    let changed = false
    const layers = document.layers.map(layer => {
        if (layer.kind !== 'text') return layer
        const fitted = fitText(layer)
        if (Math.abs(fitted.width - layer.width) < 0.5) return layer
        changed = true
        return fitted
    })
    return changed ? { ...document, layers } : document
}

const SHAPES: readonly [ShapeKind, IconName, StudioMessageKey][] = [
    ['rect', 'square', studioKey('image_rectangle_label')],
    ['ellipse', 'circle', studioKey('image_circle_label')],
    ['line', 'line', studioKey('image_line_label')],
    ['arrow', 'arrow', studioKey('image_arrow_label')],
]

function Workspace({
    opened,
    onClose,
    onSaved,
}: {
    readonly opened: Opened
    readonly onClose: () => void
    readonly onSaved: (saved: LibraryAttachment) => void
}) {
    const { say, theme, client, connection, projectId } = useApp()
    const insets = useSafeAreaInsets()
    const keyboardOpen = useKeyboardState(state => state.isVisible)
    const { images } = opened
    const history = useHistory(opened.document)
    const { document } = history
    const [selectedId, setSelectedId] = useState<string | null>(null)
    // A second tap goes inside a group, to one of its objects.
    const [alone, setAlone] = useState(false)
    const [tray, setTray] = useState<Tray | null>(null)
    const [cropping, setCropping] = useState<string | null>(null)
    const [stage, setStage] = useState<Size | null>(null)
    // Null shows the whole page, whatever room the trays leave.
    const [moved, setMoved] = useState<StageView | null>(null)
    const [saving, setSaving] = useState(false)
    const [leaving, setLeaving] = useState(false)
    const [failed, setFailed] = useState(false)
    const [version, redraw] = useReducer((count: number) => count + 1, 0)

    useEffect(() => images.onChange(redraw), [images])
    useEffect(() => {
        const stop = onFaces(() => {
            // Boxes measured in another face take the width of the right one.
            history.preview(refitTexts)
            redraw()
        })
        void loadFacesOf(document.layers).catch(() => undefined)
        return stop
    }, [document.layers])

    const selected = document.layers.find(layer => layer.id === selectedId) ?? null
    const picksOf = (id: string) => (alone ? [id] : withGroup(document, id))
    const picked = selected === null ? NONE : picksOf(selected.id)
    const many = picked.length > 1
    const photo = basePhoto(document)
    const photoPixels = photo && images.get(photo.assetId)
    const original = photo && photoPixels ? visibleSize(photo, sizeOf(photoPixels)) : null
    const palette = useMemo(() => (photoPixels ? paletteOf(photoPixels) : []), [photoPixels])
    const used = useMemo(
        () => [...new Set([...documentColors(document), ...palette])].slice(0, 14),
        [document, palette]
    )
    const fitted = useMemo(
        () => (stage === null ? null : fitView(stage, { x: 0, y: 0, ...document.page })),
        [stage, document.page]
    )
    const view = moved ?? fitted
    const cropped = document.layers.find(
        (layer): layer is ImageLayer => layer.id === cropping && layer.kind === 'image'
    )
    const picture = selected?.kind === 'image' ? selected : selected === null ? photo : null

    function select(id: string | null) {
        if (id === selectedId) {
            // A tap beside everything brings a page lost from sight back whole.
            if (id === null) setMoved(null)
            return
        }
        leaveWords()
        // Beside the object it was in, a tap leaves the group.
        const inside =
            selected?.group != null &&
            selected.group === document.layers.find(layer => layer.id === id)?.group
        if (!inside) setAlone(false)
        setSelectedId(id)
        setTray(null)
    }

    /** A text left empty is no text. */
    function leaveWords() {
        if (tray !== 'words') return
        Keyboard.dismiss()
        const layer = history.read().layers.find(item => item.id === selectedId)
        if (layer?.kind === 'text' && layer.text.trim() === '') remove([layer.id])
    }

    function show(next: Tray | null) {
        leaveWords()
        setTray(tray === next ? null : next)
    }

    function remove(ids: readonly string[]) {
        history.update(now => ({
            ...now,
            layers: now.layers.filter(layer => !ids.includes(layer.id)),
        }))
        setSelectedId(null)
        setTray(null)
    }

    function add(layer: Layer, next: Tray | null) {
        if (history.read().layers.length >= MAX_LAYERS) return
        leaveWords()
        history.update(now => ({ ...now, layers: [...now.layers, layer] }))
        setSelectedId(layer.id)
        setTray(next)
    }

    /** In the middle of what is on the screen, which is where the eyes are. */
    function centered<L extends Layer>(layer: L): L {
        const { width, height } = document.page
        const at =
            view === null || stage === null
                ? { x: width / 2, y: height / 2 }
                : {
                      x: Math.min(width, Math.max(0, (stage.width / 2 - view.x) / view.scale)),
                      y: Math.min(height, Math.max(0, (stage.height / 2 - view.y) / view.scale)),
                  }
        const box = boxOf(layer)
        return {
            ...layer,
            x: Math.round(at.x - box.width / 2),
            y: Math.round(at.y - box.height / 2),
        }
    }

    const { page } = document
    const shortSide = Math.min(page.width, page.height)
    const ink = inkOf(history)

    function addText() {
        add(
            centered(
                fitText(
                    createText({
                        color: ink,
                        fontSize: Math.max(12, Math.round(shortSide / 10)),
                        align: 'center',
                    })
                )
            ),
            'words'
        )
    }

    function addShape(shape: ShapeKind) {
        const side = Math.round(shortSide / 3)
        const open = shape === 'line' || shape === 'arrow'
        add(
            centered(
                createShape(shape, used.find(color => color !== '#ffffff') ?? ink, {
                    width: side,
                    height: open ? 0 : side,
                    strokeWidth: Math.max(2, Math.round(shortSide / 90)),
                })
            ),
            'shape'
        )
    }

    async function addPicture() {
        const picked = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.92,
        }).catch(() => null)
        const file = picked?.assets?.[0]
        if (file === undefined) return
        try {
            const assetId = images.addFile({
                uri: file.uri,
                fileName: file.fileName ?? 'image.jpg',
                mimeType: file.mimeType ?? 'image/jpeg',
            })
            const image = sizeOf(await images.load(assetId))
            // On an empty page a picture fills the space it can; over a photo it is an insert.
            const empty = history.read().layers.length === 0
            const share = empty ? 1 : 0.5
            const scale = Math.min(
                (page.width * share) / image.width,
                (page.height * share) / image.height,
                empty ? Infinity : 1
            )
            add(
                centered(
                    createImage(assetId, {
                        width: Math.round(image.width * scale),
                        height: Math.round(image.height * scale),
                    })
                ),
                null
            )
        } catch {
            setFailed(true)
        }
    }

    function duplicate() {
        const shift = Math.round(shortSide / 25)
        const originals = history.read().layers.filter(layer => picked.includes(layer.id))
        if (history.read().layers.length + originals.length > MAX_LAYERS) return
        const copies = copyLayers(originals, layer => ({
            locked: false,
            x: layer.x + shift,
            y: layer.y + shift,
        }))
        leaveWords()
        history.update(now => ({ ...now, layers: [...now.layers, ...copies] }))
        setSelectedId(copies[0]?.id ?? null)
        setTray(null)
    }

    async function upload(file: PickedMediaFile): Promise<string> {
        if (client === null || connection === null || projectId === null) {
            throw new Error('The session ended')
        }
        const { serverUrl, credentials } = connection
        return uploadPickedMedia(serverUrl, client, credentials, projectId, file)
    }

    async function save() {
        if (saving) return
        leaveWords()
        setSelectedId(null)
        setTray(null)
        setFailed(false)
        setSaving(true)
        try {
            const final = history.read()
            const file = await renderFile(
                final,
                images,
                opened.fileName,
                savesAsJpeg(final, opened.mimeType)
            )
            const stored = await images.persist(final, picture =>
                upload({ ...picture, mediaType: 'image' })
            )
            const assetId = await upload({ ...file, editorState: JSON.stringify(stored) })
            if (projectId !== null) invalidateProjectQueries(projectId)
            onSaved({ assetId, fileName: file.fileName })
        } catch {
            setFailed(true)
            setSaving(false)
        }
    }

    function requestClose() {
        if (saving) return
        if (history.dirty) setLeaving(true)
        else onClose()
    }

    /** One step back: the question, the tray, the selection, then the editor. */
    useEffect(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (leaving) setLeaving(false)
            else if (cropping !== null) setCropping(null)
            else if (tray !== null) show(null)
            else if (selectedId !== null) setSelectedId(null)
            else requestClose()
            return true
        })
        return () => subscription.remove()
    })

    if (cropped !== undefined) {
        return (
            <CropWorkspace
                document={document}
                layer={cropped}
                images={images}
                onCancel={() => setCropping(null)}
                onDone={(state, natural) => {
                    history.update(now => applyCrop(now, cropped.id, state, natural, layerHeight))
                    setCropping(null)
                    setMoved(null)
                }}
            />
        )
    }

    function trayContent(): ReactNode {
        const shared = { history, used }
        if (tray === 'layers') {
            return (
                <LayersTray
                    history={history}
                    images={images}
                    picked={picked}
                    onSelect={id => {
                        setAlone(false)
                        setSelectedId(id === photo?.id ? null : id)
                    }}
                />
            )
        }
        if (tray === 'page') {
            return <PageTray {...shared} original={original} onResized={() => setMoved(null)} />
        }
        if (tray === 'shapes') {
            return (
                <ChipRow>
                    {SHAPES.map(([shape, icon, name]) => (
                        <Chip
                            key={shape}
                            icon={icon}
                            label={say(name)}
                            showLabel
                            onPress={() => addShape(shape)}
                        />
                    ))}
                </ChipRow>
            )
        }
        if (tray === 'adjust' && picture !== null) {
            return <AdjustTray history={history} layer={picture} />
        }
        if (tray === 'filters' && picture !== null) {
            return (
                <FiltersTray
                    history={history}
                    layer={picture}
                    picture={images.get(picture.assetId)}
                />
            )
        }
        const finished = selected ?? photo
        if (tray === 'effects' && finished !== null)
            return <EffectsTray {...shared} layer={finished} page={page} />
        if (selected === null) return null
        if (tray === 'opacity')
            return <OpacityTray history={history} layer={selected} ids={picked} />
        if (tray === 'order') {
            const moves = [
                ['front', 'image_layer_front_label'],
                ['forward', 'image_layer_forward_label'],
                ['backward', 'image_layer_backward_label'],
                ['back', 'image_layer_back_label'],
            ] as const
            const names: Record<string, StudioMessageKey> = {
                image_layer_front_label: studioKey('image_layer_front_label'),
                image_layer_forward_label: studioKey('image_layer_forward_label'),
                image_layer_backward_label: studioKey('image_layer_backward_label'),
                image_layer_back_label: studioKey('image_layer_back_label'),
            }
            return (
                <ChipRow>
                    {moves.map(([move, name]) => (
                        <Chip
                            key={move}
                            label={say(names[name]!)}
                            onPress={() =>
                                history.update(now => reorder(now, new Set(picked), move))
                            }
                        />
                    ))}
                </ChipRow>
            )
        }
        if (selected.kind === 'text') {
            if (tray === 'words') return <WordsTray history={history} layer={selected} />
            if (tray === 'font') return <FontTray history={history} layer={selected} />
            if (tray === 'style')
                return <TextStyleTray history={history} layer={selected} ink={ink} />
            if (tray === 'color') return <TextColorTray {...shared} layer={selected} />
        }
        if (selected.kind === 'shape' && tray === 'shape') {
            return <ShapeTray {...shared} layer={selected} page={page} />
        }
        if (selected.kind === 'blur' && tray === 'blur') {
            return <BlurTray history={history} layer={selected} page={page} />
        }
        if (selected.kind === 'image' && tray === 'radius') {
            return <RadiusSlider history={history} layer={selected} />
        }
        return null
    }

    const tool = (id: Tray, icon: IconName, name: StudioMessageKey) => (
        <ToolButton
            key={id}
            icon={icon}
            label={say(name)}
            selected={tray === id}
            onPress={() => show(id)}
        />
    )
    const cropTool = (layer: ImageLayer) => (
        <ToolButton
            key="crop"
            icon="crop"
            label={say('image_crop_label')}
            onPress={() => {
                leaveWords()
                setTray(null)
                setCropping(layer.id)
            }}
        />
    )
    const tools =
        selected === null ? (
            <>
                {photo === null ? null : cropTool(photo)}
                {photo === null
                    ? null
                    : tool('filters', 'palette', studioKey('image_filters_label'))}
                {photo === null ? null : tool('adjust', 'sliders', studioKey('image_adjust_label'))}
                {photo === null ? null : tool('effects', 'blur', studioKey('image_effects_label'))}
                <ToolButton icon="text" label={say('image_text_label')} onPress={addText} />
                <ToolButton
                    icon="galleryAdd"
                    label={say('image_picture_label')}
                    onPress={() => void addPicture()}
                />
                {tool('shapes', 'square', studioKey('image_shapes_label'))}
                <ToolButton
                    icon="blur"
                    label={say('image_blur_soft_label')}
                    onPress={() => {
                        const blur = createBlur(page)
                        const width = Math.round(shortSide / 2)
                        add(centered({ ...blur, width, height: Math.round(width / 3) }), 'blur')
                    }}
                />
                {tool('page', 'widget', studioKey('image_page_label'))}
                {tool('layers', 'layers', studioKey('image_layers_label'))}
            </>
        ) : (
            <>
                {!many && selected.kind === 'text' ? (
                    <>
                        {tool('words', 'pen', studioKey('image_text_label'))}
                        {tool('font', 'text', studioKey('image_font_label'))}
                        {tool('style', 'bold', studioKey('image_text_style_label'))}
                        {tool('color', 'palette', studioKey('image_color_label'))}
                    </>
                ) : null}
                {!many && selected.kind === 'shape'
                    ? tool('shape', 'palette', studioKey('image_color_label'))
                    : null}
                {!many && selected.kind === 'blur'
                    ? tool('blur', 'blur', studioKey('image_blur_strength_label'))
                    : null}
                {!many && selected.kind === 'image' ? (
                    <>
                        {cropTool(selected)}
                        {tool('filters', 'palette', studioKey('image_filters_label'))}
                        {tool('adjust', 'sliders', studioKey('image_adjust_label'))}
                        {tool('radius', 'square', studioKey('image_corner_radius_label'))}
                    </>
                ) : null}
                {many || selected.kind === 'blur'
                    ? null
                    : tool('effects', 'blur', studioKey('image_effects_label'))}
                {!many && selected.kind === 'blur'
                    ? null
                    : tool('opacity', 'opacity', studioKey('image_opacity_label'))}
                {tool('order', 'layers', studioKey('image_position_label'))}
                {many ? (
                    <ToolButton
                        icon="layers"
                        label={say('image_ungroup_action')}
                        onPress={() => {
                            history.update(now => ungroupLayers(now, picked))
                            setTray(null)
                        }}
                    />
                ) : null}
                <ToolButton icon="copy" label={say('queue_duplicate_draft')} onPress={duplicate} />
                <ToolButton
                    icon="trash"
                    label={say('common_delete')}
                    onPress={() => remove(picked)}
                />
            </>
        )
    const content = tray === null ? null : trayContent()

    return (
        <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
                <HeaderButton icon="close" label={say('common_close')} onPress={requestClose} />
                <View style={{ flex: 1 }} />
                <HeaderButton
                    icon="undoLeft"
                    label={say('common_undo')}
                    disabled={!history.canUndo || saving}
                    onPress={history.undo}
                />
                <HeaderButton
                    icon="undoRight"
                    label={say('image_redo_label')}
                    disabled={!history.canRedo || saving}
                    onPress={history.redo}
                />
                <ActionButton
                    label={say('common_save')}
                    loading={saving}
                    disabled={saving || (!history.dirty && document.layers.length <= 1)}
                    onPress={() => void save()}
                    fontSize={14}
                    style={{ minHeight: 44, paddingHorizontal: 16, paddingVertical: 6, margin: 4 }}
                />
            </View>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View
                    style={{ flex: 1, overflow: 'hidden' }}
                    onLayout={({ nativeEvent }) => {
                        const { width, height } = nativeEvent.layout
                        setStage({ width, height })
                    }}>
                    {stage !== null && view !== null ? (
                        <Stage
                            size={stage}
                            view={view}
                            onView={setMoved}
                            history={history}
                            images={images}
                            version={version}
                            picked={saving ? NONE : picked}
                            picksOf={picksOf}
                            writing={tray === 'words'}
                            accent={theme.accent}
                            onSelect={select}
                            onOpen={layer => {
                                if (many) {
                                    setAlone(true)
                                    setSelectedId(layer.id)
                                    setTray(null)
                                    return
                                }
                                if (layer.kind === 'text') show(tray === 'words' ? null : 'words')
                                else if (layer.kind === 'image') setCropping(layer.id)
                            }}
                        />
                    ) : null}
                    {document.layers.length === 0 ? (
                        <Text
                            pointerEvents="none"
                            style={{
                                position: 'absolute',
                                start: 32,
                                end: 32,
                                top: '46%',
                                textAlign: 'center',
                                color: ink,
                                opacity: 0.6,
                                fontFamily: fontFor(500, 'en'),
                                fontSize: 15,
                            }}>
                            {say('image_empty_hint')}
                        </Text>
                    ) : null}
                </View>
                {failed ? (
                    <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                        <ErrorBanner message={say('media_editor_failed')} />
                    </View>
                ) : null}
                <View
                    pointerEvents={saving ? 'none' : 'auto'}
                    style={{ backgroundColor: theme.surface, opacity: saving ? 0.5 : 1 }}>
                    {content === null ? null : (
                        <View style={{ padding: 16, paddingBottom: 8, gap: 14 }}>{content}</View>
                    )}
                    {keyboardOpen ? (
                        <View style={{ height: 8 }} />
                    ) : (
                        <View style={{ paddingTop: 6, paddingBottom: 6 + insets.bottom }}>
                            <ToolRow key={many ? 'group' : (selected?.kind ?? 'page')}>
                                {tools}
                            </ToolRow>
                        </View>
                    )}
                </View>
            </KeyboardAvoidingView>
            <BottomSheet visible={leaving} onClose={() => setLeaving(false)}>
                <ConfirmSubject
                    title={say('image_discard_title')}
                    detail={say('image_discard_description')}
                />
                <View style={{ gap: 10 }}>
                    <ActionButton
                        label={say('image_keep_editing_button')}
                        variant="secondary"
                        onPress={() => setLeaving(false)}
                    />
                    <ActionButton
                        label={say('editor_discard_changes')}
                        variant="destructive"
                        onPress={onClose}
                    />
                </View>
            </BottomSheet>
        </View>
    )
}

const RATIOS: readonly (readonly [string, number])[] = [
    ['1:1', 1],
    ['4:5', 4 / 5],
    ['3:4', 3 / 4],
    ['9:16', 9 / 16],
    ['16:9', 16 / 9],
    ['1.91:1', 1.91],
]

/** The part of a page that a box shows, when the page cuts it. */
function windowOf(layer: ImageLayer, document: ImageDocument) {
    const box = boxOf(layer)
    if (basePhoto(document)?.id !== layer.id) return box
    return { x: 0, y: 0, width: document.page.width, height: document.page.height, rotation: 0 }
}

function CropWorkspace({
    document,
    layer,
    images,
    onCancel,
    onDone,
}: {
    readonly document: ImageDocument
    readonly layer: ImageLayer
    readonly images: EditorImages
    readonly onCancel: () => void
    readonly onDone: (state: CropState, natural: Size) => void
}) {
    const { say, theme } = useApp()
    const insets = useSafeAreaInsets()
    const image = images.get(layer.assetId)
    const natural = useMemo(() => (image === null ? layer : sizeOf(image)), [image, layer])
    const box = boxOf(layer)
    const shown = windowOf(layer, document)
    const same = shown.width === box.width && shown.height === box.height && shown.x === box.x
    const history = useHistory<CropState>(openCrop(box, layer.crop, natural, same ? box : shown))
    const state = history.document
    const [stage, setStage] = useState<Size | null>(null)
    // The view stands still under the fingers, and shows the frame whole once they leave.
    const [view, setView] = useState<StageView | null>(null)
    const settle = useRef(() => undefined as void)
    settle.current = () => {
        if (stage !== null) setView(viewOfCrop(stage, history.read()))
    }
    useEffect(() => settle.current(), [stage])

    const change = (next: (now: CropState) => CropState) => {
        history.update(next)
        settle.current()
    }
    const frame = toFrame(null, natural)
    const { fine } = splitAngle(state.frame.angle)
    const isRatio = (ratio: number | null) =>
        ratio === null ? state.ratio === null : Math.abs((state.ratio ?? 0) - ratio) < 0.001

    return (
        <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
                <HeaderButton icon="close" label={say('common_cancel')} onPress={onCancel} />
                <View style={{ flex: 1 }} />
                <HeaderButton
                    icon="undoLeft"
                    label={say('common_undo')}
                    disabled={!history.canUndo}
                    onPress={() => {
                        history.undo()
                        settle.current()
                    }}
                />
                <ActionButton
                    label={say('common_apply')}
                    onPress={() => onDone(state, natural)}
                    fontSize={14}
                    style={{ minHeight: 44, paddingHorizontal: 16, paddingVertical: 6, margin: 4 }}
                />
            </View>
            <View
                style={{ flex: 1, overflow: 'hidden' }}
                onLayout={({ nativeEvent }) => {
                    const { width, height } = nativeEvent.layout
                    setStage({ width, height })
                }}>
                {stage !== null && view !== null ? (
                    <CropStage
                        size={stage}
                        view={view}
                        document={document}
                        layer={layer}
                        natural={natural}
                        history={history}
                        images={images}
                        onSettle={() => settle.current()}
                    />
                ) : null}
            </View>
            <View
                style={{
                    backgroundColor: theme.surface,
                    padding: 16,
                    paddingBottom: 12 + insets.bottom,
                    gap: 12,
                }}>
                <Slider
                    label={say('media_editor_straighten')}
                    value={fine}
                    min={-45}
                    max={45}
                    step={0.5}
                    format={value => `${Math.round(value * 10) / 10}°`}
                    onStart={history.begin}
                    onChange={angle => history.apply(now => straighten(now, natural, angle))}
                    onEnd={history.commit}
                />
                <ChipRow>
                    <Chip
                        icon="rotateLeft"
                        label={say('media_editor_rotate_left')}
                        onPress={() => change(turnLeft)}
                    />
                    <Chip
                        icon="flip"
                        label={say('media_editor_flip')}
                        onPress={() => change(mirror)}
                    />
                    <Chip
                        label={say('media_editor_aspect_free')}
                        selected={isRatio(null)}
                        onPress={() => change(now => setRatio(now, natural, null))}
                    />
                    <Chip
                        label={say('media_editor_aspect_source')}
                        selected={isRatio(frame.width / frame.height)}
                        onPress={() =>
                            change(now => setRatio(now, natural, frame.width / frame.height))
                        }
                    />
                    {RATIOS.map(([name, ratio]) => (
                        <Chip
                            key={name}
                            label={name}
                            selected={isRatio(ratio)}
                            onPress={() => change(now => setRatio(now, natural, ratio))}
                        />
                    ))}
                    <Chip
                        icon="restart"
                        label={say('media_editor_reset')}
                        onPress={() => change(now => resetCrop(now, natural))}
                    />
                </ChipRow>
            </View>
        </View>
    )
}
