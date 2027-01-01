import {
    applyCrop,
    basePhoto,
    createImage,
    createText,
    createVector,
    type CropState,
    documentColors,
    mergeDocuments,
    drawingColor,
    isStrokeTool,
    recolored,
    STROKE_COLOR,
    strokeSize,
    type StrokeTool,
    type ImageDocument,
    type ImageLayer,
    type Layer,
    type LayerMove,
    MAX_LAYERS,
    readableOn,
    reorder,
    type Size,
    toggleBold,
    visibleSize,
    patchLayers,
    copyLayers,
    canSplit,
    canUngroup,
    splitVector,
    groupLayers,
    ungroupLayers,
    wholeGroup,
    type LayerPatch,
} from '@postdot/image-model'
import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { ButtonGroup } from '@postdot/ui/components/button-group'
import { ContextMenu, ContextMenuTrigger } from '@postdot/ui/components/context-menu'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuShortcut,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { toast } from '@postdot/ui/components/toast'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { FullScreenIcon } from '@solar-icons/react/linear/full-screen'
import { LayersMinimalisticIcon } from '@solar-icons/react/linear/layers-minimalistic'
import { useQueryClient } from '@tanstack/react-query'
import { useBlocker } from '@tanstack/react-router'
import { useEffect, useMemo, useRef, useState } from 'react'

import type { MediaReference } from '@/lib/api'
import { formatApiError } from '@/lib/api'
import { ApiError } from '@/lib/api-transport'
import {
    downloadImageDesign,
    imageDesignsKey,
    saveImageDesign,
    saveToDevice,
    useImageDesigns,
    type ImageDesign,
} from '@/lib/image-designs'
import * as m from '@/paraglide/messages.js'

import { ImageCanvas, type ImageCanvasHandle, type Tool } from './canvas/image-canvas'
import { imagePalette } from './canvas/image-palette'
import { useLayerImages, type LayerImages } from './canvas/layer-images'
import { useCanvasView } from './canvas/use-canvas-view'
import { CropWorkspace } from './crop-workspace'
import {
    EditorAssistant,
    EditorAssistantButton,
    useDesignChanges,
    useEditorAssistant,
} from './editor-assistant'
import { EditorHeader, UndoButtons } from './editor-header'
import { fitText, forgetLayouts, layerHeight } from './model/text-layout'
import { useHistory } from './model/use-history'
import { usePen } from './model/use-pen'
import { PickFromImage } from './panels/color-picker'
import { DesignStarts } from './panels/design-starts'
import { DrawPanel } from './panels/draw-panel'
import { Inspector } from './panels/inspector'
import { LayerMenu, type LayerActions } from './panels/layer-menu'
import { LayersPanel } from './panels/layers-panel'
import { PenSection } from './panels/path-panel'
import { Toolbar, TOOL_KEYS } from './panels/toolbar'
import { isPicture, readPicture } from './read-picture'
import { defaultFormat, renderFile, renderPreview, type SaveFormat } from './save-image'
import { useEditorKeys } from './use-editor-keys'

export interface ImageEditorProps {
    /** The image to edit, or null for a blank page. */
    readonly asset: MediaReference | null
    readonly projectId: string
    readonly onClose: () => void
    /** A design to continue, or to begin a new one from. */
    readonly start?: { readonly designId: string; readonly asCopy: boolean } | null
    /** Whether a picture is wanted for something, such as a post, rather than kept to go on. */
    readonly forPost: boolean
    readonly onDesignCreated?: (() => void) | undefined
    /** Takes the exported picture. The editor closes, unless `stay` says otherwise. */
    readonly onSave: (file: File, editorState: string, stay: boolean) => Promise<void>
    readonly onUploadImage: (file: File) => Promise<MediaReference>
}

const arrowStep = ({ key, shiftKey }: KeyboardEvent) => {
    const by = shiftKey ? 10 : 1
    return {
        x: key === 'ArrowLeft' ? -by : key === 'ArrowRight' ? by : 0,
        y: key === 'ArrowUp' ? -by : key === 'ArrowDown' ? by : 0,
    }
}

/** The page, its tools and its panels. */
export function EditorWorkspace({
    asset,
    projectId,
    images,
    opened,
    openedDesign,
    openedName,
    readDesign,
    forPost,
    onDesignCreated,
    requestClose,
    onClose,
    onSave,
    onUploadImage,
}: ImageEditorProps & {
    readonly images: LayerImages
    readonly opened: ImageDocument
    readonly openedDesign: ImageDesign | null
    readonly openedName: string
    readonly readDesign: (
        design: ImageDesign
    ) => Promise<{ design: ImageDesign; document: ImageDocument }>
    readonly requestClose: { current: () => void }
}) {
    const history = useHistory(opened)
    const { document: doc } = history
    const pen = usePen(history)
    const [selection, setSelection] = useState<string[]>([])
    const [tool, setTool] = useState<Tool>('select')
    const [strokeColor, setStrokeColor] = useState<string | null>(null)
    const [strokeSizes, setStrokeSizes] = useState<Partial<Record<StrokeTool, number>>>({})
    const [editing, setEditing] = useState<{ id: string; before?: ImageDocument } | null>(null)
    const [cropping, setCropping] = useState<string | null>(null)
    const [picking, setPicking] = useState<{ use: (color: string) => void } | null>(null)
    const [panning, setPanning] = useState(false)
    const [layersOpen, setLayersOpen] = useState(false)
    const [renaming, setRenaming] = useState(false)
    const [saving, setSaving] = useState(false)
    const [wantsAssistant, setAssistantOpen] = useState(false)
    const assistantOpen = useEditorAssistant() !== null && wantsAssistant
    const [design, setDesign] = useState(openedDesign)
    const [name, setName] = useState(openedName)
    /** The document as the server has it, in the revision of `design`. */
    const stored = useRef(opened)
    const [outdated, setOutdated] = useState(false)
    const queryClient = useQueryClient()
    /** Whoever opened a picture wants a picture; a design or an empty page is kept to go on. */
    const keeps = design !== null || (asset === null && !forPost)
    const dirty = history.dirty || (design !== null && name.trim() !== design.name)
    const empty = asset === null && design === null && history.document.layers.length === 0
    const { data: designs = [] } = useImageDesigns(projectId, empty)
    const [leaving, setLeaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [fonts, setFonts] = useState(0)
    const canvas = useRef<ImageCanvasHandle>(null)
    const clipboard = useRef<Layer[]>([])
    const unmarked = useRef(false)
    const done = useRef(false)
    const pixels = useLayerImages(images, doc)
    const canvasView = useCanvasView({
        x: 0,
        y: 0,
        width: doc.page.width,
        height: doc.page.height,
    })

    const selected = doc.layers.filter(layer => selection.includes(layer.id))
    const photo = basePhoto(doc)
    const photoPixels = photo && images.get(photo.assetId)
    const original = photo && photoPixels ? visibleSize(photo, photoPixels) : null
    const croppedLayer = doc.layers.find(
        (layer): layer is ImageLayer => layer.id === cropping && layer.kind === 'image'
    )
    const mainFormat = defaultFormat(asset, doc)
    const source =
        design === null && asset !== null
            ? { picture: asset.asset.originalFilename }
            : { design: name.trim() || 'image' }
    const palette = useMemo(() => (photoPixels ? imagePalette(photoPixels) : []), [photoPixels])
    const used = useMemo(
        () => [...new Set([...documentColors(doc), ...palette])].slice(0, 16),
        [doc, palette]
    )
    const ink = photo ? '#ffffff' : readableOn(doc.page.color ?? '#ffffff')
    const cropTarget =
        selected.length === 1 && selected[0]!.kind === 'image'
            ? selected[0]!
            : selected.length === 0
              ? photo
              : null

    const blocker = useBlocker({
        shouldBlockFn: () => dirty && !done.current,
        enableBeforeUnload: () => dirty && !done.current,
        withResolver: true,
    })

    useEffect(() => {
        const redraw = () => {
            forgetLayouts()
            setFonts(count => count + 1)
        }
        document.fonts.addEventListener('loadingdone', redraw)
        return () => document.fonts.removeEventListener('loadingdone', redraw)
    }, [])

    useEffect(() => {
        requestClose.current = () => {
            if (saving) return
            if (dirty) setLeaving(true)
            else onClose()
        }
    })

    function select(ids: string[]) {
        if (editing && ids[0] !== editing.id) finishText()
        const alone = ids.length === 1 ? ids[0] : null
        if (pen.draft && alone !== pen.draft.id) chooseTool('select')
        if (pen.shaped && alone !== pen.shaped.id) pen.leave()
        setSelection(ids)
    }

    /** Leaves what was being typed, drawn or shaped as it is. */
    function chooseTool(next: Tool) {
        finishText()
        pen.finish()
        pen.leave()
        setPicking(null)
        setTool(next)
    }

    function editPoints(id: string) {
        chooseTool('select')
        setSelection([id])
        pen.shape(id)
    }

    /** The shapes of a drawing, picked together. */
    function split(id: string) {
        const apart = splitVector(history.read(), id)
        if (apart === null) return
        finishText()
        history.update(() => ({
            ...apart.document,
            layers: apart.document.layers.map(layer =>
                layer.kind === 'text' && apart.ids.includes(layer.id) ? fitText(layer) : layer
            ),
        }))
        setSelection([...apart.ids])
    }

    function editText(id: string, before?: ImageDocument) {
        setSelection([id])
        setEditing({ id, before })
    }

    function finishText() {
        if (editing === null) return
        setEditing(null)
        const layer = history.read().layers.find(item => item.id === editing.id)
        if (layer?.kind !== 'text' || layer.text.trim() !== '') return
        // A text left empty is no text: it leaves no trace when it was just added.
        if (editing.before) history.rewind(editing.before)
        else remove([editing.id])
        setSelection([])
    }

    function remove(ids: readonly string[]) {
        const gone = new Set(ids)
        history.update(current => {
            const layers = current.layers.filter(layer => layer.locked || !gone.has(layer.id))
            return layers.length === current.layers.length ? current : { ...current, layers }
        })
        setSelection([])
    }

    function add(layers: Layer[]) {
        const room = MAX_LAYERS - history.read().layers.length
        const added = layers.slice(0, Math.max(0, room))
        if (added.length === 0) return
        history.update(current => ({ ...current, layers: [...current.layers, ...added] }))
        select(added.map(layer => layer.id))
        setTool('select')
    }

    function duplicate(layers: readonly Layer[], shift: number) {
        add(
            copyLayers(layers, layer => ({
                locked: false,
                x: layer.x + shift,
                y: layer.y + shift,
            }))
        )
    }
    const nudgeStep = Math.round(doc.page.width / 50)

    async function pictureLayer(assetId: string): Promise<{ layer: Layer & Size; grows: boolean }> {
        const image = await images.load(assetId)
        const { width, height } = image
        return { layer: createImage(assetId, { width, height }), grows: false }
    }

    /** One picture stands in the middle; several stand side by side, each as large as the others. */
    function arrange(found: readonly { layer: Layer & Size; grows: boolean }[]) {
        const { page, layers } = history.read()
        const columns = found.length <= 4 ? found.length : Math.ceil(Math.sqrt(found.length))
        const rows = Math.ceil(found.length / columns)
        // On an empty page an image fills the space it can; over a photo it is an insert.
        const alone = layers.length === 0 && found.length === 1
        const cell = {
            width: found.length > 1 ? (page.width * 0.9) / columns : page.width,
            height: found.length > 1 ? (page.height * 0.9) / rows : page.height,
        }
        const share = alone ? 1 : found.length > 1 ? 0.8 : 0.5
        const top = (page.height - cell.height * rows) / 2
        const left = (page.width - cell.width * columns) / 2
        add(
            found.map(({ layer, grows }, index) => {
                const scale = Math.min(
                    (cell.width * share) / layer.width,
                    (cell.height * share) / layer.height,
                    alone || grows ? Infinity : 1
                )
                const width = Math.round(layer.width * scale)
                const height = Math.round(layer.height * scale)
                return {
                    ...layer,
                    width,
                    height,
                    x: Math.round(left + cell.width * ((index % columns) + 0.5) - width / 2),
                    y: Math.round(
                        top + cell.height * (Math.floor(index / columns) + 0.5) - height / 2
                    ),
                }
            })
        )
    }

    async function addAsset(assetId: string) {
        setError(null)
        try {
            arrange([await pictureLayer(assetId)])
        } catch {
            setError(m.media_editor_unreadable())
        }
    }

    async function addFiles(files: File[]) {
        setError(null)
        const read = await Promise.allSettled(
            files.filter(isPicture).map(async file => {
                const picture = await readPicture(file)
                return picture instanceof File
                    ? pictureLayer(images.addFile(picture))
                    : { layer: createVector(picture.svg, picture), grows: true }
            })
        )
        const found = read.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []))
        if (found.length > 0) arrange(found)
        if (found.length < read.length) setError(m.media_editor_unreadable())
    }

    function addEmoji(emoji: string) {
        const { page } = history.read()
        const fontSize = Math.round(Math.min(page.width, page.height) / 5)
        const layer = fitText(
            createText({ text: emoji, fontSize, typeface: 'system', weight: 400 })
        )
        add([
            {
                ...layer,
                x: Math.round((page.width - layer.width) / 2),
                y: Math.round((page.height - fontSize) / 2),
            },
        ])
    }

    function finishCrop(state: CropState) {
        const natural = croppedLayer && images.get(croppedLayer.assetId)
        setCropping(null)
        if (!croppedLayer || !natural) return
        history.update(current => applyCrop(current, croppedLayer.id, state, natural, layerHeight))
    }

    /** Keeps the design. Someone else's newer one is never written over. */
    async function keep(asCopy = false, quiet = false, over = design): Promise<ImageDesign | null> {
        if (saving) return null
        finishText()
        pen.finish()
        setError(null)
        setOutdated(false)
        setSaving(true)
        const shown = history.read()
        try {
            await images.loadAll(shown)
            const sent = await images.persist(
                shown,
                async source => (await onUploadImage(source)).asset.id
            )
            const saved = await saveImageDesign(
                projectId,
                {
                    name: name.trim() || m.image_design_untitled(),
                    document: JSON.stringify(sent),
                    preview: await renderPreview(shown, images),
                },
                asCopy ? null : over
            )
            setDesign(saved)
            setName(current => (current === name ? saved.name : current))
            stored.current = shown
            history.markSaved(shown)
            if (design === null) onDesignCreated?.()
            if (!quiet) toast.add({ type: 'success', title: m.image_design_saved_message() })
            void queryClient.invalidateQueries({ queryKey: imageDesignsKey(projectId) })
            return saved
        } catch (caught) {
            if (caught instanceof ApiError && caught.code === 'image_design_changed') {
                // The Assistant works on this page too: what it changed is no one else's.
                const newer = assistantOpen && over === design ? await catchUp() : null
                if (newer !== null && newer !== design) return await keep(false, quiet, newer)
                setOutdated(true)
            } else setError(m.image_design_save_error())
            return null
        } finally {
            setSaving(false)
        }
    }

    async function begin(from: ImageDesign) {
        setError(null)
        try {
            const read = await readDesign(from)
            history.update(() => read.document)
            setName(from.name)
            if (from.isTemplate) return
            setDesign(read.design)
            stored.current = history.read()
            history.markSaved(history.read())
        } catch {
            setError(m.media_editor_unreadable())
        }
    }

    /**
     * Brings in what was saved meanwhile, beside what was changed here and is not saved yet.
     * Null when it has to wait: a drag or a save ends before the page changes under it.
     */
    async function catchUp(): Promise<ImageDesign | null> {
        if (design === null) return null
        try {
            const read = await readDesign(design)
            if (history.busy() || saving) return null
            if (read.design.revision === design.revision) return design
            const untouched = history.read() === stored.current
            const merged = mergeDocuments(stored.current, history.read(), read.document)
            history.update(() => ({
                ...merged,
                layers: merged.layers.map(layer =>
                    layer.kind === 'text' ? fitText(layer) : layer
                ),
            }))
            stored.current = untouched ? history.read() : read.document
            if (untouched) history.markSaved(history.read())
            setName(current => (current === design.name ? read.design.name : current))
            setDesign(read.design)
            setOutdated(false)
            return read.design
        } catch {
            setError(m.media_editor_unreadable())
            return design
        }
    }

    const changes = useDesignChanges(design?.id)
    const seen = useRef(changes)
    const latest = useRef(catchUp)
    latest.current = catchUp
    useEffect(() => {
        if (changes === '' || changes === seen.current) return
        seen.current = changes
        let retry: ReturnType<typeof setTimeout> | undefined
        let active = true
        const attempt = async () => {
            if ((await latest.current()) === null && active)
                retry = setTimeout(() => void attempt(), 300)
        }
        void attempt()
        return () => {
            active = false
            clearTimeout(retry)
        }
    }, [changes])

    const openDesign = {
        id: design?.id ?? null,
        keep: async () =>
            design !== null && !dirty ? design.id : ((await keep(false, true))?.id ?? null),
    }

    async function save(format: SaveFormat) {
        if (saving) return
        finishText()
        setError(null)
        setSaving(true)
        try {
            const file = await renderFile(doc, images, source, format)
            const stored = await images.persist(
                doc,
                async source => (await onUploadImage(source)).asset.id
            )
            // A design stays open after an export: there may be another size to export.
            const stay = keeps && !forPost
            done.current = !stay
            await onSave(file, JSON.stringify(stored), stay)
            if (!stay) return
            setSaving(false)
            toast.add({ type: 'success', title: m.image_design_exported_message() })
        } catch {
            done.current = false
            setError(m.media_editor_failed())
            setSaving(false)
        }
    }

    async function download() {
        setError(null)
        try {
            saveToDevice(await renderFile(doc, images, source, mainFormat))
        } catch {
            setError(m.media_editor_failed())
        }
    }

    /** The server draws and packs what it holds, so what is shown is saved first. */
    async function downloadDesign(kind: 'svg' | 'postdot') {
        const kept = design === null || dirty ? await keep() : design
        if (kept === null) return
        try {
            saveToDevice(await downloadImageDesign(kept, kind))
        } catch (caught) {
            setError(formatApiError(caught))
        }
    }

    const move = (to: LayerMove) =>
        history.update(current => reorder(current, new Set(selection), to))

    /** One step back: the drag, the typing, the tool, then the selection. */
    function escape() {
        if (canvas.current?.cancelGesture()) return
        if (picking !== null) return setPicking(null)
        if (editing !== null) finishText()
        else if (pen.shaped !== null)
            if (pen.picked.length > 0) pen.pick([])
            else pen.leave()
        else if (tool !== 'select') chooseTool('select')
        else setSelection([])
    }

    function copy(cutting: boolean): boolean {
        if (selected.length === 0) return false
        clipboard.current = selected
        unmarked.current = true
        if (cutting) remove(selection)
        return true
    }

    const group = () => history.update(current => groupLayers(current, selection))
    const canRename =
        selected.length === 1 || (selected.length > 1 && wholeGroup(doc, selection) !== null)
    function rename() {
        if (!canRename) return
        // The list has a place of its own on a wide screen.
        if (!matchMedia('(min-width: 64rem)').matches) setLayersOpen(true)
        setRenaming(true)
    }

    function toggle(what: 'hidden' | 'locked') {
        const patch: LayerPatch = { [what]: !selected.every(layer => layer[what]) }
        history.update(current => patchLayers(current, selection, () => patch))
    }

    /** The color of the picked object, or of an empty page, taken from the image. */
    function pickMainColor(): boolean {
        const layer = selected[0]
        const patch = (color: string): LayerPatch | null => {
            if (layer?.kind === 'text') return { color }
            if (layer?.kind === 'drawing') return recolored(layer, color)
            if (layer?.kind !== 'shape' && layer?.kind !== 'path') return null
            return layer.fill === null ? { stroke: color } : { fill: color }
        }
        if (layer ? patch('#000000') === null : photo !== null) return false
        setPicking({
            use: color =>
                history.update(current =>
                    layer
                        ? patchLayers(current, [layer.id], () => patch(color) ?? {})
                        : { ...current, page: { ...current.page, color } }
                ),
        })
        return true
    }

    /** Ctrl B and Ctrl I, while typing too. */
    function styleText(key: string): boolean {
        const layer = selected[0]
        if (selected.length !== 1 || layer?.kind !== 'text') return false
        if (key !== 'b' && key !== 'i') return false
        history.update(current =>
            patchLayers(current, [layer.id], now =>
                now.kind !== 'text'
                    ? now
                    : fitText(
                          key === 'i'
                              ? { ...now, italic: !now.italic }
                              : { ...now, weight: toggleBold(now) }
                      )
            )
        )
        return true
    }

    /** Keys that mean something else while a path is drawn or its points are moved. */
    function pathShortcut(event: KeyboardEvent, key: string): boolean {
        const removes = key === 'delete' || key === 'backspace'
        const modified = event.ctrlKey || event.metaKey || event.altKey
        if (pen.draft !== null && tool === 'pen' && !modified) {
            if (key === 'enter') chooseTool('select')
            else if (removes) pen.shorten()
            else return false
            return true
        }
        if (pen.shaped === null) return false
        if ((event.ctrlKey || event.metaKey) && key === 'a') {
            pen.pick(pen.shaped.points.map((_, index) => index))
            return true
        }
        if (modified) return false
        if (key === 'enter') pen.leave()
        else if (removes) pen.removePicked()
        else if (key.startsWith('arrow') && pen.picked.length > 0)
            pen.move(arrowStep(event), 'point')
        else return false
        return true
    }

    function shortcut(event: KeyboardEvent): boolean {
        const key = event.key.toLowerCase()
        if (pathShortcut(event, key)) return true
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && 'ghl'.includes(key)) {
            if (selected.length === 0) return true
            if (key === 'g') history.update(current => ungroupLayers(current, selection))
            else toggle(key === 'h' ? 'hidden' : 'locked')
            return true
        }
        if (event.ctrlKey || event.metaKey) {
            if (key === 'g') group()
            else if (key === 'z') (event.shiftKey ? history.redo : history.undo)()
            else if (key === 'y') history.redo()
            else if (key === 'd') duplicate(selected, nudgeStep)
            else if (key === 'a')
                setSelection(
                    doc.layers.filter(layer => !layer.locked && !layer.hidden).map(({ id }) => id)
                )
            else if (key === 's') void (keeps ? keep() : save(mainFormat))
            else if (key === ']') move('forward')
            else if (key === '[') move('backward')
            else if (key === '=' || key === '+') canvasView.zoomTo(canvasView.view.scale * 1.25)
            else if (key === '-') canvasView.zoomTo(canvasView.view.scale / 1.25)
            else if (key === '0') canvasView.zoomTo(1)
            else return false
            return true
        }
        if (event.altKey) return false
        if (key === 'f2') rename()
        else if (key === 'delete' || key === 'backspace') remove(selection)
        else if (key === ']') move('front')
        else if (key === '[') move('back')
        else if (event.code === 'Digit1' && event.shiftKey) canvasView.fit()
        else if (key === 'enter' && selected.length === 1 && selected[0]!.kind === 'text')
            editText(selected[0]!.id)
        else if (key === 'enter' && selected.length === 1 && selected[0]!.kind === 'path')
            editPoints(selected[0]!.id)
        else if (key === 'p' && event.shiftKey) chooseTool('pencil')
        else if (key === 'i' && pickMainColor()) return true
        else if (key === 'f') canvas.current?.pickPage()
        else if (key === 'c' && cropTarget) setCropping(cropTarget.id)
        else if (TOOL_KEYS[key] && !event.shiftKey) chooseTool(TOOL_KEYS[key])
        else if (key.startsWith('arrow') && selected.length > 0) {
            const { x: dx, y: dy } = arrowStep(event)
            history.update(
                current =>
                    patchLayers(
                        current,
                        selected.filter(layer => !layer.locked).map(layer => layer.id),
                        layer => ({ x: layer.x + dx, y: layer.y + dy })
                    ),
                `nudge ${selection.join()}`
            )
        } else return false
        return true
    }

    function paste() {
        duplicate(clipboard.current, nudgeStep)
        clipboard.current = clipboard.current.map(layer => ({
            ...layer,
            x: layer.x + nudgeStep,
            y: layer.y + nudgeStep,
        }))
    }

    useEditorKeys({
        enabled: !saving && !leaving && cropping === null,
        escape,
        shortcut,
        styleText,
        setPanning,
        copy,
        paste,
        unmarked,
        addFiles: files => void addFiles(files),
    })

    const takeFromImage = (use: (color: string) => void) => setPicking({ use })
    const zoom = Math.round(canvasView.view.scale * 100)
    const primary = '#2563eb'
    const strokeTool = isStrokeTool(tool) ? tool : null
    const strokeLook = {
        color:
            strokeColor ??
            (selected.length === 1 && selected[0]!.kind === 'drawing'
                ? drawingColor(selected[0]!)
                : STROKE_COLOR),
        size: strokeTool ? (strokeSizes[strokeTool] ?? strokeSize(strokeTool, doc.page)) : 1,
    }
    const actions: LayerActions = {
        picked: selected.length > 0,
        canPaste: clipboard.current.length > 0,
        canGroup:
            selected.filter(layer => layer !== photo).length > 1 &&
            wholeGroup(doc, selection) === null,
        canUngroup: canUngroup(doc, selection),
        canRename,
        pathPicked: selected.length === 1 && selected[0]!.kind === 'path',
        editPoints:
            selected.length === 1 &&
            !selected[0]!.locked &&
            (selected[0]!.kind === 'path' || selected[0]!.kind === 'shape')
                ? () => editPoints(selected[0]!.id)
                : null,
        split:
            selected.length === 1 && !selected[0]!.locked && canSplit(doc, selected[0]!)
                ? () => split(selected[0]!.id)
                : null,
        hidden: selected.every(layer => layer.hidden),
        locked: selected.every(layer => layer.locked),
        copy,
        paste,
        duplicate: () => duplicate(selected, nudgeStep),
        rename,
        group,
        ungroup: () => history.update(current => ungroupLayers(current, selection)),
        toggle,
        move,
        remove: () => remove(selection),
    }
    const layersPanel = (
        <LayersPanel
            history={history}
            images={images}
            selection={selection}
            menu={<LayerMenu actions={actions} />}
            renaming={renaming}
            onRename={setRenaming}
            onSelect={select}
        />
    )

    const leave = (
        <Dialog
            open={leaving || blocker.status === 'blocked'}
            onOpenChange={open => {
                if (open) return
                setLeaving(false)
                blocker.reset?.()
            }}>
            <DialogContent size="confirm" showCloseButton={false} dimParent>
                <DialogHeader>
                    <DialogTitle>{m.image_discard_title()}</DialogTitle>
                    <DialogDescription>{m.image_discard_description()}</DialogDescription>
                </DialogHeader>
                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => {
                            setLeaving(false)
                            blocker.reset?.()
                        }}>
                        {m.image_keep_editing_button()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        onClick={() => {
                            done.current = true
                            if (blocker.status === 'blocked') blocker.proceed()
                            else onClose()
                        }}>
                        {m.editor_discard_changes()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )

    const cropped = croppedLayer && images.get(croppedLayer.assetId)
    if (croppedLayer && cropped) {
        return (
            <>
                <CropWorkspace
                    key={croppedLayer.id}
                    asset={asset}
                    document={doc}
                    layer={croppedLayer}
                    natural={cropped}
                    images={images}
                    enabled={!leaving}
                    layers={layersPanel}
                    onClose={() => requestClose.current()}
                    onApply={finishCrop}
                    onCancel={() => setCropping(null)}
                />
                {leave}
            </>
        )
    }

    return (
        <PickFromImage value={takeFromImage}>
            <EditorHeader
                asset={design === null ? asset : null}
                {...(keeps ? { name, onRename: setName } : {})}
                onClose={() => requestClose.current()}>
                <UndoButtons history={history} disabled={saving} />
                <div className="ms-auto flex max-w-full flex-wrap items-center justify-end gap-1">
                    <EditorAssistantButton
                        open={assistantOpen}
                        onToggle={() => setAssistantOpen(open => !open)}
                    />
                    <IconButton
                        type="button"
                        variant="ghost"
                        label={m.image_layers_label()}
                        aria-pressed={layersOpen}
                        className="lg:hidden aria-pressed:bg-surface-selected"
                        onClick={() => setLayersOpen(open => !open)}>
                        <LayersMinimalisticIcon aria-hidden="true" />
                    </IconButton>
                    <IconButton
                        type="button"
                        variant="ghost"
                        label={m.image_zoom_fit_label()}
                        shortcut="Shift 1"
                        disabled={canvasView.fitted}
                        data-image-action="fit"
                        onClick={canvasView.fit}>
                        <FullScreenIcon aria-hidden="true" />
                    </IconButton>
                    <DropdownMenu>
                        <DropdownMenuTrigger
                            render={
                                <Button
                                    type="button"
                                    variant="ghost"
                                    className="gap-1 px-2 tabular-nums max-md:hidden"
                                    aria-label={`${m.image_zoom_label()}, ${zoom}%`}
                                />
                            }>
                            {zoom}%
                            <AltArrowDownIcon aria-hidden="true" className="size-3" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="min-w-48">
                            <DropdownMenuItem
                                onClick={() => canvasView.zoomTo(canvasView.view.scale * 1.25)}>
                                {m.image_zoom_in()}
                                <DropdownMenuShortcut>Ctrl +</DropdownMenuShortcut>
                            </DropdownMenuItem>
                            <DropdownMenuItem
                                onClick={() => canvasView.zoomTo(canvasView.view.scale / 1.25)}>
                                {m.image_zoom_out()}
                                <DropdownMenuShortcut>Ctrl −</DropdownMenuShortcut>
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={canvasView.fit}>
                                {m.image_zoom_fit_label()}
                                <DropdownMenuShortcut>Shift 1</DropdownMenuShortcut>
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => canvasView.zoomTo(1)}>
                                100%
                                <DropdownMenuShortcut>Ctrl 0</DropdownMenuShortcut>
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                    {keeps ? (
                        <Button
                            type="button"
                            disabled={saving || (design !== null && !dirty)}
                            data-image-action="save"
                            className="shadow-none"
                            onClick={() => void keep()}>
                            {saving ? m.media_editor_saving() : m.common_save()}
                        </Button>
                    ) : null}
                    <ButtonGroup>
                        <Button
                            type="button"
                            variant={keeps ? 'secondary' : 'default'}
                            disabled={saving}
                            data-image-action="export"
                            className="shadow-none max-md:px-2"
                            onClick={() => void save(mainFormat)}>
                            {saving && !keeps ? m.media_editor_saving() : m.image_export_label()}
                        </Button>
                        <DropdownMenu>
                            <DropdownMenuTrigger
                                render={
                                    <Button
                                        type="button"
                                        size="icon"
                                        variant={keeps ? 'secondary' : 'default'}
                                        disabled={saving}
                                        aria-label={m.image_format()}
                                        className={cn(
                                            'shadow-none pointer-coarse:h-11 pointer-coarse:w-9',
                                            !keeps && 'border-s-action-foreground/25'
                                        )}
                                    />
                                }>
                                <AltArrowDownIcon aria-hidden="true" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-48">
                                <DropdownMenuItem onClick={() => void save('image/png')}>
                                    PNG
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void save('image/jpeg')}>
                                    JPEG
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void download()}>
                                    {m.media_download_action()}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem onClick={() => void downloadDesign('svg')}>
                                    {m.image_design_svg_label()}
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => void downloadDesign('postdot')}>
                                    {m.image_design_file_label()}
                                </DropdownMenuItem>
                                {keeps ? null : (
                                    <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => void keep()}>
                                            {m.image_design_keep_label()}
                                        </DropdownMenuItem>
                                    </>
                                )}
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </ButtonGroup>
                </div>
            </EditorHeader>
            <div className="flex min-h-0 flex-1 max-md:flex-col">
                <div
                    inert={saving}
                    className="flex min-h-0 min-w-0 flex-1 bg-surface-canvas max-md:flex-col"
                    onDragOver={event => event.preventDefault()}
                    onDrop={event => {
                        event.preventDefault()
                        event.stopPropagation()
                        void addFiles([...event.dataTransfer.files])
                    }}>
                    <aside
                        aria-label={m.image_layers_label()}
                        className="w-56 shrink-0 overflow-y-auto bg-surface-raised p-2 max-lg:hidden">
                        <h3 className="flex h-8 items-center px-2 text-xs font-medium">
                            {m.image_layers_label()}
                        </h3>
                        {layersPanel}
                    </aside>
                    <div className="relative min-h-0 min-w-0 flex-1">
                        <ContextMenu>
                            <ContextMenuTrigger
                                render={<div className="absolute inset-0" />}
                                onContextMenu={event => {
                                    if (selection.length > 0 || clipboard.current.length > 0) return
                                    event.preventDefault()
                                    event.preventBaseUIHandler()
                                }}>
                                <ImageCanvas
                                    ref={canvas}
                                    history={history}
                                    images={images}
                                    version={pixels + fonts}
                                    canvasView={canvasView}
                                    tool={tool}
                                    panning={panning}
                                    selection={selection}
                                    editingId={editing?.id ?? null}
                                    ink={ink}
                                    accent={primary}
                                    strokeLook={strokeLook}
                                    pen={pen}
                                    onSelect={select}
                                    onToolDone={() => chooseTool('select')}
                                    onEditText={editText}
                                    onTextChange={(id, text) =>
                                        history.update(
                                            current =>
                                                patchLayers(current, [id], layer =>
                                                    layer.kind === 'text'
                                                        ? fitText({ ...layer, text })
                                                        : layer
                                                ),
                                            `text ${id}`
                                        )
                                    }
                                    onFinishText={finishText}
                                    onCrop={setCropping}
                                    onEditPoints={editPoints}
                                    onPickColor={
                                        picking &&
                                        (color => {
                                            setPicking(null)
                                            picking.use(color)
                                        })
                                    }
                                />
                            </ContextMenuTrigger>
                            <LayerMenu actions={actions} />
                        </ContextMenu>
                        <Toolbar
                            tool={tool}
                            projectId={projectId}
                            canCrop={cropTarget !== null}
                            onTool={chooseTool}
                            onCrop={() => cropTarget && setCropping(cropTarget.id)}
                            onAddFiles={files => void addFiles(files)}
                            onAddAsset={assetId => void addAsset(assetId)}
                            onAddEmoji={addEmoji}
                        />
                        {outdated ? (
                            <Alert
                                variant="destructive"
                                className="absolute inset-x-0 top-3 z-20 mx-auto w-max max-w-[calc(100%-1.5rem)]">
                                <AlertDescription className="flex flex-wrap items-center gap-3">
                                    {m.image_design_changed_error()}
                                    <Button type="button" size="sm" onClick={() => void keep(true)}>
                                        {m.image_design_copy_label()}
                                    </Button>
                                </AlertDescription>
                            </Alert>
                        ) : null}
                        {error ? (
                            <Alert
                                variant="destructive"
                                className="absolute inset-x-0 top-3 z-20 mx-auto w-max max-w-[calc(100%-1.5rem)]">
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        ) : null}
                    </div>
                    <aside
                        aria-label={m.image_properties_label()}
                        data-image-inspector="true"
                        className={cn(
                            'grid shrink-0 content-start gap-4 overflow-y-auto bg-surface-raised p-4 md:w-68',
                            'max-md:max-h-[38dvh] max-md:pb-[max(1rem,env(safe-area-inset-bottom))]',
                            // On a phone the page keeps the room until something is selected.
                            selected.length === 0 &&
                                strokeTool === null &&
                                tool !== 'pen' &&
                                !layersOpen &&
                                !(empty && designs.length > 0) &&
                                'max-md:hidden',
                            // The conversation takes its place where both do not fit.
                            assistantOpen && 'max-xl:hidden'
                        )}>
                        {layersOpen ? <div className="-mx-2 lg:hidden">{layersPanel}</div> : null}
                        {empty && strokeTool === null && tool !== 'pen' ? (
                            <DesignStarts designs={designs} onStart={from => void begin(from)} />
                        ) : null}
                        {tool === 'pen' ? (
                            <PenSection pen={pen} onDone={() => chooseTool('select')} />
                        ) : null}
                        {strokeTool ? (
                            <DrawPanel
                                tool={strokeTool}
                                look={strokeLook}
                                used={used}
                                onTool={setTool}
                                onColor={setStrokeColor}
                                onSize={size =>
                                    setStrokeSizes(sizes => ({ ...sizes, [strokeTool]: size }))
                                }
                            />
                        ) : (
                            <Inspector
                                history={history}
                                images={images}
                                selected={selected}
                                original={original}
                                used={used}
                                ink={ink}
                                pen={pen}
                                onCrop={setCropping}
                                onEditPoints={editPoints}
                                onSplit={split}
                            />
                        )}
                    </aside>
                </div>
                {assistantOpen ? (
                    <EditorAssistant
                        projectId={projectId}
                        onClose={() => setAssistantOpen(false)}
                        openDesign={openDesign}
                    />
                ) : null}
            </div>
            {leave}
        </PickFromImage>
    )
}
