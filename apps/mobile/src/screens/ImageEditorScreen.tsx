import { imageDesignNameMaxLength } from '@postdot/core'
import {
    applyCrop,
    canSplit,
    basePhoto,
    copyLayers,
    createBlankDocument,
    createBlur,
    createImage,
    createPhotoDocument,
    createShape,
    createText,
    depthBeside,
    groupsAround,
    pickBeside,
    pieceAt,
    documentColors,
    drawingColor,
    mergeDocuments,
    patchLayers,
    penSize,
    STROKE_COLOR,
    strokeSize,
    MAX_LAYERS,
    mirror,
    openCrop,
    parseDocument,
    refitPhoto,
    resetCrop,
    setRatio,
    splitAngle,
    splitVector,
    straighten,
    toFrame,
    turnLeft,
    ungroupLayers,
    visibleSize,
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
import {
    Chip,
    ChipRow,
    Slider,
    ToolButton,
    ToolGrid,
    ToolRow,
    TrayHeader,
} from '../components/image-editor/controls'
import { CropStage, viewOfCrop } from '../components/image-editor/crop-stage'
import { DesignRow, designFileItems, useDesigns } from '../components/image-editor/designs'
import { loadFacesOf, onFaces } from '../components/image-editor/fonts'
import { useHistory } from '../components/image-editor/history'
import { EditorImages, paletteOf } from '../components/image-editor/images'
import { boxOf, fitText, layerHeight } from '../components/image-editor/measure'
import { usePen } from '../components/image-editor/pen'
import { renderFile, renderPreview, savesAsJpeg } from '../components/image-editor/save'
import { Stage } from '../components/image-editor/stage'
import {
    EffectsTray,
    FiltersTray,
    AdjustTray,
    BlurTray,
    DrawTray,
    DrawingColorTray,
    FontTray,
    inkOf,
    LayersTray,
    LineTray,
    OpacityTray,
    PageTray,
    PointsTray,
    PositionTray,
    RadiusSlider,
    ShapeTray,
    TextColorTray,
    TextStyleTray,
    WordsTray,
    type DrawTool,
    type StrokePart,
} from '../components/image-editor/trays'
import { fitView, type View as StageView } from '../components/image-editor/view'
import { ActionButton } from '../components/primitives/ActionButton'
import { Menu } from '../components/primitives/Menu'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import {
    getMedia,
    mediaContentSource,
    isAuthenticationError,
    MobileApiError,
    uploadPickedMedia,
    type MediaReference,
    type PickedMediaFile,
} from '../lib/api'
import { askBefore, askName } from '../lib/ask'
import { readChatStatus } from '../lib/assistant-chat'
import { saveDesignFile, type DesignFileKind } from '../lib/design-files'
import { openDesign, saveDesign, type ImageDesign } from '../lib/image-designs'
import type { DesignTalk, EditingSource, OpenDesign } from '../lib/image-editing'
import type { LibraryAttachment } from '../lib/media-library'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { canShareOut, shareFile } from '../lib/share'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { AssistantChatScreen } from './AssistantChatScreen'

interface Opened {
    readonly document: ImageDocument
    readonly images: EditorImages
    readonly fileName: string | null
    readonly mimeType: string | null
    readonly design: ImageDesign | null
    readonly name: string
    /** A design or an empty page is kept to go on; a picture is exported for whoever asked. */
    readonly keeps: boolean
    /** The conversation it was opened from. */
    readonly conversationId: string | null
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
        const none = { design: null, name: '', keeps: false, conversationId: null }
        const open = async (): Promise<Opened> => {
            if (source.kind === 'blank') {
                return {
                    ...none,
                    document: createBlankDocument(),
                    images,
                    fileName: null,
                    mimeType: null,
                    keeps: true,
                }
            }
            if (source.kind === 'design') {
                const read = await openDesign(client, projectId, source.designId)
                const document = parseDocument(JSON.parse(read.document))
                if (document === null) throw new Error('The design could not be read')
                await Promise.all([images.loadAll(document), loadFacesOf(document.layers)])
                return {
                    document,
                    images,
                    fileName: null,
                    mimeType: null,
                    design: source.asCopy ? null : read.design,
                    name: read.design.name,
                    keeps: true,
                    conversationId: source.conversationId ?? null,
                }
            }
            if (source.kind === 'file') {
                const { uri, fileName, mimeType } = source
                images.addFile({ uri, fileName, mimeType: mimeType ?? 'image/jpeg' })
                const image = await images.load(uri)
                return {
                    ...none,
                    document: createPhotoDocument(uri, sizeOf(image)),
                    images,
                    fileName,
                    mimeType,
                }
            }
            const media = await getMedia(client, projectId, source.assetId)
            const original = media.representations.find(({ kind }) => kind === 'original')
            const about = {
                ...none,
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
    expanded,
    busy = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly disabled?: boolean
    readonly expanded?: boolean
    /** Something goes on behind it. */
    readonly busy?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }), busy }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 44,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS,
                backgroundColor: expanded ? theme.selected : 'transparent',
                opacity: disabled ? 0.3 : pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} />
            {busy ? (
                <View
                    style={{
                        position: 'absolute',
                        top: 9,
                        end: 8,
                        width: 7,
                        height: 7,
                        borderRadius: circle(7),
                        backgroundColor: theme.accent,
                    }}
                />
            ) : null}
        </Pressable>
    )
}

type Tray =
    | 'draw'
    | 'adjust'
    | 'filters'
    | 'effects'
    | 'words'
    | 'font'
    | 'style'
    | 'color'
    | 'shape'
    | 'shapes'
    | 'line'
    | 'points'
    | 'radius'
    | 'blur'
    | 'opacity'
    | 'position'
    | 'more'
    | 'page'
    | 'layers'

const NONE: readonly string[] = []
/** Under this width a name is one letter and three dots: the menu has it. */
const NAME_ROOM = 56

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
    const { say, theme, locale, client, connection, projectId, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const keyboardOpen = useKeyboardState(state => state.isVisible)
    const { images } = opened
    const history = useHistory(opened.document)
    const { document } = history
    const [selectedId, setSelectedId] = useState<string | null>(null)
    // How many groups the selection is in: each second tap goes one deeper.
    const [depth, setDepth] = useState(0)
    const pen = usePen(history)
    const [several, setSeveral] = useState(false)
    /** The points whose handles are pulled apart: picking others goes back to pulling both. */
    const pointsHeld = `${pen.shaped?.id} ${pen.picked.join()}`
    const [apartOn, setApartOn] = useState<string | null>(null)
    const apart = apartOn === pointsHeld
    const [openTray, setTray] = useState<Tray | null>(null)
    // Undoing can take away the path whose points are open.
    const tray = openTray === 'points' && pen.shaped === null ? null : openTray
    const [cropping, setCropping] = useState<string | null>(null)
    const [stage, setStage] = useState<Size | null>(null)
    // Null shows the whole page, whatever room the trays leave.
    const [moved, setMoved] = useState<StageView | null>(null)
    const [saving, setSaving] = useState(false)
    const [nameRoom, setNameRoom] = useState(true)
    const [design, setDesign] = useState(opened.design)
    const [name, setName] = useState(opened.name)
    const [strokeTool, setStrokeTool] = useState<DrawTool>('pencil')
    const [strokeColor, setStrokeColor] = useState<string | null>(null)
    const [strokeSizes, setStrokeSizes] = useState<Partial<Record<DrawTool, number>>>({})
    const [outdated, setOutdated] = useState(false)
    /** The document as the server has it, in the revision of `design`. */
    const onServer = useRef(opened.document)
    const [talking, setTalking] = useState(false)
    const [met, setMet] = useState(false)
    const [talk, setTalk] = useState<DesignTalk>({
        conversationId: opened.conversationId,
        changes: '',
        working: false,
    })
    // An API key has no conversations of its own.
    const ownAccount = connection?.credentials.kind === 'cookie'
    const chat = useCachedQuery(
        ownAccount ? queryKeys.chatStatus() : null,
        () => readChatStatus(connection!),
        { ttlMs: 60_000 }
    )
    const canTalk = ownAccount && chat.data?.enabled === true
    const keeps = opened.keeps || design !== null
    const empty = design === null && document.layers.length === 0
    const starts = useDesigns(empty)
    // What the library already holds, so that a second press does not add it again.
    const [exported, setExported] = useState<ImageDocument | null>(null)
    const [strokePart, setStrokePart] = useState<StrokePart | null>(null)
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
    const picked = selected === null ? NONE : pieceAt(document, selected.id, depth)
    const picksOf = (id: string) => pickBeside(document, picked, id)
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
            if (id !== null) return
            // A tap beside everything closes what is open, then brings a page lost from
            // sight back whole.
            if (tray === null) setMoved(null)
            else show(null)
            return
        }
        leaveWords()
        setDepth(id === null ? 0 : depthBeside(document, picked, id))
        setSelectedId(id)
        setTray(null)
    }

    /** Leaves what is typed, drawn or shaped as it is. A text left empty is no text. */
    function leaveWords() {
        pen.finish()
        pen.leave()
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
        setDepth(0)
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
    const drawLook = {
        color:
            strokeColor ?? (selected?.kind === 'drawing' ? drawingColor(selected) : STROKE_COLOR),
        size:
            strokeSizes[strokeTool] ??
            (strokeTool === 'pen' ? penSize(page.width) : strokeSize(strokeTool, page)),
    }
    // The path being drawn shows what is chosen, and takes what is chosen next.
    const draft = strokeTool === 'pen' ? pen.draft : null
    const shownLook = {
        tool: strokeTool,
        color: draft?.stroke ?? drawLook.color,
        size: draft?.strokeWidth ?? drawLook.size,
    }
    const drawing = tray === 'draw' && !saving
    const redraft = (look: { stroke: string } | { strokeWidth: number }) => {
        if (draft !== null)
            history.update(
                now => patchLayers(now, [draft.id], () => look),
                `pen ${Object.keys(look)[0]}`
            )
    }

    function editPoints(id: string) {
        leaveWords()
        setDepth(0)
        setSelectedId(id)
        setSeveral(false)
        pen.shape(id)
        setTray('points')
    }

    function goOnDrawing() {
        setStrokePart(null)
        setStrokeTool('pen')
        show('draw')
    }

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
            null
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
                keeps ? { design: name || 'image' } : { picture: opened.fileName },
                savesAsJpeg(final, opened.mimeType)
            )
            const stored = await images.persist(final, picture =>
                upload({ ...picture, mediaType: 'image' })
            )
            const assetId = await upload({ ...file, editorState: JSON.stringify(stored) })
            if (projectId !== null) invalidateProjectQueries(projectId)
            if (!opened.keeps) return onSaved({ assetId, fileName: file.fileName })
            // A design stays open after an export: there may be another size to export.
            setExported(final)
            showToast(say('image_design_exported_message'))
            setSaving(false)
        } catch {
            setFailed(true)
            setSaving(false)
        }
    }

    async function share() {
        if (saving) return
        leaveWords()
        setFailed(false)
        setSaving(true)
        try {
            const final = history.read()
            await shareFile(
                await renderFile(
                    final,
                    images,
                    keeps ? { design: name || 'image' } : { picture: opened.fileName },
                    savesAsJpeg(final, opened.mimeType)
                )
            )
        } catch {
            setFailed(true)
        } finally {
            setSaving(false)
        }
    }

    /** Keeps the design. Someone else's newer one is never written over. */
    async function keep(
        called: string,
        { asCopy = false, quiet = false, over = design } = {}
    ): Promise<ImageDesign | null> {
        if (saving || client === null || projectId === null) return null
        leaveWords()
        setOutdated(false)
        setFailed(false)
        setSaving(true)
        const shown = history.read()
        try {
            await Promise.all([images.loadAll(shown), loadFacesOf(shown.layers)])
            const stored = await images.persist(shown, picture =>
                upload({ ...picture, mediaType: 'image' })
            )
            const saved = await saveDesign(
                client,
                projectId,
                {
                    name: called.trim() || say('image_design_untitled'),
                    document: JSON.stringify(stored),
                    preview: renderPreview(shown, images),
                },
                asCopy ? null : over
            )
            setDesign(saved)
            setName(saved.name)
            onServer.current = shown
            history.markSaved(shown)
            if (!quiet) showToast(say('image_design_saved_message'))
            invalidateProjectQueries(projectId)
            return saved
        } catch (caught) {
            if (caught instanceof MobileApiError && caught.code === 'image_design_changed') {
                // The Assistant works on this page too: what it changed is no one else's.
                const newer =
                    talk.conversationId !== null && over === design ? await catchUp(true) : null
                if (newer !== null && newer !== design)
                    return await keep(called, { quiet, over: newer })
                setOutdated(true)
            } else setFailed(true)
            return null
        } finally {
            setSaving(false)
        }
    }

    const askToKeep = (then?: (kept: ImageDesign) => void) =>
        askName(
            {
                title: say('image_design_keep_label'),
                value: name,
                placeholder: say('image_design_untitled'),
                maxLength: imageDesignNameMaxLength,
                yes: say('common_save'),
                no: say('common_cancel'),
            },
            called =>
                void keep(called).then(kept => {
                    if (kept !== null) then?.(kept)
                })
        )

    async function saveToPhone(kept: ImageDesign, kind: DesignFileKind) {
        if (connection === null) return
        setSaving(true)
        try {
            if (await saveDesignFile(connection, kept, kind)) showToast(say('editor_saved'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(say(refusalWord(caught)))
        } finally {
            setSaving(false)
        }
    }

    /** The server draws and packs what it holds, so what is shown is kept first. */
    async function saveAs(kind: DesignFileKind) {
        if (saving) return
        leaveWords()
        if (design === null && name === '') return askToKeep(kept => void saveToPhone(kept, kind))
        const kept = design === null || history.dirty ? await keep(name) : design
        if (kept !== null) await saveToPhone(kept, kind)
    }

    async function begin(from: ImageDesign) {
        if (client === null || projectId === null) return
        setFailed(false)
        try {
            const read = await openDesign(client, projectId, from.id)
            const start = parseDocument(JSON.parse(read.document))
            if (start === null) throw new Error('The design could not be read')
            await Promise.all([images.loadAll(start), loadFacesOf(start.layers)])
            history.update(() => start)
            setName(read.design.name)
            if (from.isTemplate) return
            setDesign(read.design)
            onServer.current = history.read()
            history.markSaved(history.read())
        } catch {
            setFailed(true)
        }
    }

    /**
     * Brings in what was saved meanwhile, beside what was changed here and is not saved yet.
     * Null when it has to wait: a drag or a save ends before the page changes under it.
     */
    async function catchUp(whileSaving = false): Promise<ImageDesign | null> {
        if (design === null || client === null || projectId === null) return design
        try {
            const read = await openDesign(client, projectId, design.id)
            const theirs = parseDocument(JSON.parse(read.document))
            if (theirs === null) throw new Error('The design could not be read')
            await Promise.all([images.loadAll(theirs), loadFacesOf(theirs.layers)])
            if (history.busy() || (savingNow.current && !whileSaving)) return null
            if (read.design.revision === design.revision) return design
            const untouched = history.read() === onServer.current
            const merged = mergeDocuments(onServer.current, history.read(), theirs)
            history.update(() => refitTexts(merged))
            onServer.current = untouched ? history.read() : theirs
            if (untouched) history.markSaved(history.read())
            if (name === design.name) setName(read.design.name)
            setDesign(read.design)
            setOutdated(false)
            return read.design
        } catch {
            setFailed(true)
            return design
        }
    }
    const savingNow = useRef(saving)
    savingNow.current = saving
    const latestCatchUp = useRef(catchUp)
    latestCatchUp.current = catchUp
    const seen = useRef(talk.changes)
    useEffect(() => {
        if (talk.changes === '' || talk.changes === seen.current) return
        seen.current = talk.changes
        let retry: ReturnType<typeof setTimeout> | undefined
        let active = true
        const attempt = async () => {
            if ((await latestCatchUp.current()) === null && active)
                retry = setTimeout(() => void attempt(), 300)
        }
        void attempt()
        return () => {
            active = false
            clearTimeout(retry)
        }
    }, [talk.changes])

    // A picture becomes a design called as its file.
    const pictureName = (opened.fileName ?? '')
        .replace(/\.[^.]+$/u, '')
        .slice(0, imageDesignNameMaxLength)
    const beside: OpenDesign = {
        id: design?.id ?? null,
        keep: async () =>
            design !== null && !history.dirty
                ? design.id
                : ((await keep(name || pictureName, { quiet: true }))?.id ?? null),
        onTalk: setTalk,
    }

    function toggleAssistant() {
        Keyboard.dismiss()
        if (tray !== null) show(null)
        setTalking(tray !== null || !talking)
        setMet(true)
    }

    function requestClose() {
        if (saving) return
        if (history.dirty)
            askBefore(
                {
                    title: say('image_discard_title'),
                    detail: say('image_discard_description'),
                    yes: say('editor_discard_changes'),
                    no: say('image_keep_editing_button'),
                },
                onClose
            )
        else onClose()
    }

    /** One step back: the tray, the selection, then the editor. */
    useEffect(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (cropping !== null) setCropping(null)
            else if (tray !== null) show(null)
            else if (talking) toggleAssistant()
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
                    onSelect={(id, inside) => {
                        setDepth(inside)
                        setSelectedId(id === photo?.id ? null : id)
                    }}
                />
            )
        }
        if (tray === 'points') {
            return (
                <PointsTray
                    pen={pen}
                    several={several}
                    onSeveral={setSeveral}
                    apart={apart}
                    onApart={on => setApartOn(on ? pointsHeld : null)}
                    onDone={() => show(null)}
                />
            )
        }
        if (tray === 'draw') {
            return (
                <DrawTray
                    look={shownLook}
                    used={used}
                    page={page}
                    part={strokePart}
                    nothingToErase={!document.layers.some(({ kind }) => kind === 'drawing')}
                    onPart={setStrokePart}
                    onDone={() => show(null)}
                    onTool={next => {
                        pen.finish()
                        setStrokeTool(next)
                    }}
                    onColor={color => {
                        setStrokeColor(color)
                        redraft({ stroke: color })
                    }}
                    onSize={size => {
                        setStrokeSizes(sizes => ({ ...sizes, [strokeTool]: size }))
                        redraft({ strokeWidth: size })
                    }}
                />
            )
        }
        if (tray === 'page') {
            return <PageTray {...shared} original={original} onResized={() => setMoved(null)} />
        }
        if (tray === 'shapes') return <ToolGrid>{addTools}</ToolGrid>
        if (tray === 'more') return <ToolGrid>{moreTools}</ToolGrid>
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
        if (tray === 'position') return <PositionTray history={history} ids={picked} />
        if (selected.kind === 'text') {
            if (tray === 'words') return <WordsTray history={history} layer={selected} />
            if (tray === 'font') return <FontTray history={history} layer={selected} />
            if (tray === 'style')
                return <TextStyleTray history={history} layer={selected} ink={ink} />
            if (tray === 'color') return <TextColorTray {...shared} layer={selected} />
        }
        if ((selected.kind === 'shape' || selected.kind === 'path') && tray === 'shape') {
            return <ShapeTray {...shared} layer={selected} page={page} />
        }
        if (selected.kind === 'path' && tray === 'line') {
            return <LineTray history={history} layer={selected} />
        }
        if (selected.kind === 'drawing' && tray === 'color') {
            return <DrawingColorTray {...shared} layer={selected} />
        }
        if (selected.kind === 'blur' && tray === 'blur') {
            return <BlurTray history={history} layer={selected} page={page} />
        }
        if (selected.kind === 'image' && tray === 'radius') {
            return <RadiusSlider history={history} layer={selected} />
        }
        return null
    }

    const button = (icon: IconName, label: string, onPress: () => void, disabled = false) => (
        <ToolButton key={label} icon={icon} label={label} disabled={disabled} onPress={onPress} />
    )
    const tool = (id: Tray, icon: IconName, name: StudioMessageKey) =>
        button(icon, say(name), () => {
            setStrokePart(null)
            show(id)
        })
    const cropTool = (layer: ImageLayer) =>
        button('crop', say('image_crop_label'), () => {
            leaveWords()
            setTray(null)
            setCropping(layer.id)
        })

    const full = document.layers.length >= MAX_LAYERS
    const addTools = [
        button('text', say('image_text_label'), addText, full),
        button('galleryAdd', say('image_picture_label'), () => void addPicture(), full),
        ...SHAPES.map(([shape, icon, name]) =>
            button(icon, say(name), () => addShape(shape), full)
        ),
        button(
            'blur',
            say('image_blur_label'),
            () => {
                const blur = createBlur(page)
                const width = Math.round(shortSide / 2)
                add(centered({ ...blur, width, height: Math.round(width / 3) }), null)
            },
            full
        ),
    ]
    const adding = tool('shapes', 'plus', studioKey('common_add'))
    const draw = tool('draw', 'pencil', studioKey('image_draw_label'))
    const pages = tool('page', 'widget', studioKey('image_page_label'))
    const stack = tool('layers', 'layers', studioKey('image_layers_label'))
    const filters = tool('filters', 'palette', studioKey('image_filters_label'))
    const adjust = tool('adjust', 'sliders', studioKey('image_adjust_label'))
    const effects = tool('effects', 'blur', studioKey('image_effects_label'))
    const opacity = tool('opacity', 'opacity', studioKey('image_opacity_label'))
    const position = tool('position', 'objectCenter', studioKey('image_position_label'))
    const copy = button('copy', say('queue_duplicate_draft'), duplicate)
    const bin = button('trash', say('common_delete'), () => remove(picked))
    const ungroup = button('layers', say('image_ungroup_action'), () => {
        history.update(now => ungroupLayers(now, picked))
        setTray(null)
    })

    const split = (id: string) =>
        button('layers', say('image_vector_split_label'), () => {
            const apart = splitVector(document, id)
            if (apart === null) return
            history.update(() => refitTexts(apart.document))
            setDepth(0)
            setSelectedId(apart.ids[0]!)
            setTray(null)
        })

    const pointsOf = (layer: Layer) =>
        layer.locked
            ? []
            : [button('penTool', say('image_path_points_label'), () => editPoints(layer.id))]

    /** The tools of what is selected: the usual ones in the bar, the others under "More". */
    function toolsOf(): readonly [bar: ReactNode[], more: ReactNode[]] {
        if (selected === null) {
            if (photo === null) return [[adding, draw, pages, stack], []]
            const keep = keeps
                ? []
                : [button('folder', say('image_design_keep_label'), () => askToKeep())]
            return [
                [adding, cropTool(photo), filters, adjust, draw],
                [effects, pages, stack, ...keep],
            ]
        }
        if (many) return [[position, opacity, copy, ungroup, bin], []]
        switch (selected.kind) {
            case 'text':
                return [
                    [
                        tool('words', 'pen', studioKey('image_text_label')),
                        tool('font', 'text', studioKey('image_font_label')),
                        tool('style', 'bold', studioKey('image_text_style_label')),
                        tool('color', 'palette', studioKey('image_color_label')),
                        position,
                    ],
                    [effects, opacity, copy, bin],
                ]
            case 'image':
                return [
                    [cropTool(selected), filters, adjust, position, bin],
                    [
                        tool('radius', 'square', studioKey('image_corner_radius_label')),
                        effects,
                        opacity,
                        copy,
                    ],
                ]
            case 'shape':
                return [
                    [tool('shape', 'palette', studioKey('image_color_label')), position, copy, bin],
                    [effects, opacity, ...pointsOf(selected)],
                ]
            case 'path':
                return [
                    [
                        tool('shape', 'palette', studioKey('image_color_label')),
                        ...pointsOf(selected),
                        position,
                        bin,
                    ],
                    [
                        ...(selected.closed || selected.locked
                            ? []
                            : [button('pencil', say('image_draw_label'), goOnDrawing)]),
                        tool('line', 'line', studioKey('image_line_label')),
                        effects,
                        opacity,
                        copy,
                    ],
                ]
            case 'drawing':
                return [
                    [draw, tool('color', 'palette', studioKey('image_color_label')), position, bin],
                    [effects, opacity, copy],
                ]
            case 'blur':
                return [
                    [
                        tool('blur', 'blur', studioKey('image_blur_strength_label')),
                        position,
                        copy,
                        bin,
                    ],
                    [],
                ]
            case 'vector':
                return selected.locked || !canSplit(document, selected)
                    ? [[position, opacity, effects, copy, bin], []]
                    : [
                          [split(selected.id), position, copy, bin],
                          [effects, opacity],
                      ]
        }
    }
    const [bar, moreTools] = toolsOf()
    const TITLES: Record<Exclude<Tray, 'draw' | 'points'>, StudioMessageKey> = {
        shapes: studioKey('common_add'),
        line: studioKey('image_line_label'),
        more: studioKey('image_more_label'),
        filters: studioKey('image_filters_label'),
        adjust: studioKey('image_adjust_label'),
        effects: studioKey('image_effects_label'),
        words: studioKey('image_text_label'),
        font: studioKey('image_font_label'),
        style: studioKey('image_text_style_label'),
        color: studioKey('image_color_label'),
        shape: studioKey('image_color_label'),
        radius: studioKey('image_corner_radius_label'),
        blur: studioKey('image_blur_label'),
        opacity: studioKey('image_opacity_label'),
        position: studioKey('image_position_label'),
        page: studioKey('image_page_label'),
        layers: studioKey('image_layers_label'),
    }
    const content = tray === null ? null : trayContent()
    const shownTalk = talking && canTalk && tray === null

    return (
        <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
                <HeaderButton icon="close" label={say('common_close')} onPress={requestClose} />
                {keeps ? (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${say('image_design_name_label')}, ${name || say('image_design_untitled')}`}
                        disabled={saving}
                        onPress={() => askToKeep()}
                        onLayout={({ nativeEvent }) =>
                            setNameRoom(nativeEvent.layout.width >= NAME_ROOM)
                        }
                        style={{
                            flex: 1,
                            minHeight: 44,
                            justifyContent: 'center',
                            opacity: nameRoom ? 1 : 0,
                        }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 15,
                                ...contentTextStyle(name || say('image_design_untitled')),
                            }}>
                            {name || say('image_design_untitled')}
                        </Text>
                    </Pressable>
                ) : (
                    <View style={{ flex: 1 }} />
                )}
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
                {canTalk ? (
                    <HeaderButton
                        icon="bot"
                        label={shownTalk ? say('assistant_collapse') : say('assistant_open')}
                        expanded={shownTalk}
                        busy={talk.working && !shownTalk}
                        onPress={toggleAssistant}
                    />
                ) : null}
                {keeps ? (
                    <Menu
                        label={say('image_more_label')}
                        disabled={saving || document.layers.length === 0}
                        style={{
                            width: 44,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: saving || document.layers.length === 0 ? 0.35 : 1,
                        }}
                        groups={[
                            [
                                opened.keeps
                                    ? {
                                          id: 'library',
                                          icon: 'gallery' as const,
                                          label:
                                              exported === document
                                                  ? say('image_in_library_label')
                                                  : say('image_to_library_label'),
                                          disabled: exported === document,
                                          onPress: () => void save(),
                                      }
                                    : {
                                          id: 'keep',
                                          icon: 'folder' as const,
                                          label: say('image_design_keep_label'),
                                          disabled: !history.dirty,
                                          onPress: () => void keep(name),
                                      },
                                {
                                    id: 'name',
                                    icon: 'pen',
                                    label: say('image_design_name_label'),
                                    onPress: () => askToKeep(),
                                },
                                ...(canShareOut()
                                    ? [
                                          {
                                              id: 'share',
                                              icon: 'share' as const,
                                              label: say('image_share_label'),
                                              onPress: () => void share(),
                                          },
                                      ]
                                    : []),
                            ],
                            designFileItems(say, kind => void saveAs(kind)),
                        ]}>
                        <SolarIcon name="dots" color={theme.ink} size={22} />
                    </Menu>
                ) : null}
                <ActionButton
                    // Whoever opened a picture waits for one, also once it is kept as a design.
                    label={opened.keeps ? say('common_save') : say('image_export_label')}
                    loading={saving}
                    disabled={
                        saving ||
                        (opened.keeps
                            ? !history.dirty
                            : document === opened.document && document.layers.length <= 1)
                    }
                    onPress={() => {
                        if (!opened.keeps) void save()
                        // The first time, it is asked for a name.
                        else if (design === null && name === '') askToKeep()
                        else void keep(name)
                    }}
                    fontSize={14}
                    style={{ minHeight: 44, paddingHorizontal: 16, paddingVertical: 6, margin: 4 }}
                />
            </View>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <View
                    style={{ flex: 4, overflow: 'hidden' }}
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
                            stroke={
                                drawing && strokeTool !== 'pen'
                                    ? { tool: strokeTool, ...drawLook }
                                    : null
                            }
                            pen={pen}
                            penWork={
                                tray === 'points'
                                    ? { kind: 'shape', several, apart }
                                    : drawing && strokeTool === 'pen'
                                      ? { kind: 'draw', ...drawLook }
                                      : null
                            }
                            onPathClosed={() => show(null)}
                            onDrawn={id => {
                                setSelectedId(id)
                                setStrokePart(null)
                            }}
                            onMoved={() => {
                                // The hand is back on the page: it gets its room back too.
                                if (tray !== null && !['draw', 'words', 'layers'].includes(tray))
                                    setTray(null)
                            }}
                            accent={theme.accent}
                            onSelect={select}
                            onOpen={layer => {
                                if (many) {
                                    setDepth(groupsAround(document, picked).length + 1)
                                    setSelectedId(layer.id)
                                    setTray(null)
                                    return
                                }
                                if (layer.kind === 'text') show(tray === 'words' ? null : 'words')
                                else if (layer.kind === 'image') setCropping(layer.id)
                                else if (layer.kind === 'path') editPoints(layer.id)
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
                {empty && starts.length > 0 ? (
                    <View style={{ paddingBottom: 12, gap: 14 }}>
                        <DesignRow
                            title={say('image_templates_label')}
                            designs={starts.filter(({ isTemplate }) => isTemplate)}
                            onPress={from => void begin(from)}
                        />
                    </View>
                ) : null}
                {outdated ? (
                    <View style={{ paddingHorizontal: 16, paddingBottom: 8, gap: 8 }}>
                        <ErrorBanner message={say('image_design_changed_error')} />
                        <ActionButton
                            variant="secondary"
                            label={say('image_design_copy_label')}
                            onPress={() => void keep(name, { asCopy: true })}
                        />
                    </View>
                ) : null}
                {failed ? (
                    <View style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
                        <ErrorBanner message={say('media_editor_failed')} />
                    </View>
                ) : null}
                {/* Hidden, it goes on: the answer under way, and the words not sent yet. */}
                {met && canTalk ? (
                    <View
                        style={{
                            flex: 5,
                            paddingBottom: keyboardOpen ? 0 : insets.bottom,
                            backgroundColor: theme.background,
                            ...(shownTalk ? {} : { display: 'none' }),
                        }}>
                        <AssistantChatScreen
                            onClose={toggleAssistant}
                            initialConversationId={talk.conversationId}
                            openDesign={beside}
                        />
                    </View>
                ) : null}
                <View
                    pointerEvents={saving ? 'none' : 'auto'}
                    style={{
                        backgroundColor: theme.surface,
                        opacity: saving ? 0.5 : 1,
                        ...(shownTalk ? { display: 'none' } : {}),
                    }}>
                    {content === null ? (
                        <View style={{ paddingTop: 4, paddingBottom: 4 + insets.bottom }}>
                            <ToolRow>
                                {bar}
                                {moreTools.length === 0
                                    ? null
                                    : tool('more', 'dots', studioKey('image_more_label'))}
                            </ToolRow>
                        </View>
                    ) : (
                        <View
                            style={{
                                paddingHorizontal: 16,
                                paddingTop: 8,
                                paddingBottom: 8 + (keyboardOpen ? 0 : insets.bottom),
                                gap: 10,
                            }}>
                            {tray === null || tray === 'draw' || tray === 'points' ? null : (
                                <TrayHeader title={say(TITLES[tray])} onDone={() => show(null)} />
                            )}
                            {content}
                        </View>
                    )}
                </View>
            </KeyboardAvoidingView>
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
