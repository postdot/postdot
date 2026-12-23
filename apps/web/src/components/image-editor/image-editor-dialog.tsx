import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { ButtonGroup } from '@postdot/ui/components/button-group'
import {
    ContextMenu,
    ContextMenuContent,
    ContextMenuTrigger,
} from '@postdot/ui/components/context-menu'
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
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { LayersMinimalisticIcon } from '@solar-icons/react/linear/layers-minimalistic'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { UndoRightIcon } from '@solar-icons/react/linear/undo-right'
import { useBlocker } from '@tanstack/react-router'
import type { CropValue } from '@zriz/core'
import { useEffect, useMemo, useRef, useState } from 'react'

import { api, type MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { imagePalette } from './color'
import { CropView } from './crop-view'
import { ImageCanvas, patchLayers, type ImageCanvasHandle, type Tool } from './image-canvas'
import {
    basePhoto,
    clampPage,
    createBlankDocument,
    createImage,
    createPhotoDocument,
    createText,
    cropImage,
    documentColors,
    MAX_LAYERS,
    parseDocument,
    refitPhoto,
    reorder,
    type ImageDocument,
    type Layer,
    type LayerMove,
    type Size,
} from './image-document'
import { Inspector } from './inspector'
import { LayersPanel } from './layers-panel'
import { paintDocument } from './paint'
import { fitText } from './text-layout'
import { Toolbar, TOOL_KEYS } from './toolbar'
import { useCanvasView } from './use-canvas-view'
import { useDocumentHistory } from './use-document-history'
import { LayerImages, useLayerImages } from './use-layer-images'

export interface ImageEditorDialogProps {
    /** The image to edit, or null for a blank page. */
    readonly asset: MediaReference | null
    readonly projectId: string
    readonly onClose: () => void
    readonly onSave: (file: File, editorState: string) => Promise<void>
    readonly onUploadImage: (file: File) => Promise<MediaReference>
}

interface Opened {
    document: ImageDocument
    /** Size of the photo as it was opened, for the "original size" of the page. */
    original: Size | null
}

function savedDocument(asset: MediaReference): ImageDocument | null {
    if (!asset.asset.editorState) return null
    try {
        const saved = parseDocument(JSON.parse(asset.asset.editorState))
        // Version 1 pointed at its own flattened file this way.
        for (const layer of saved?.layers ?? [])
            if (layer.kind === 'image' && layer.assetId === 'editor:self')
                layer.assetId = asset.asset.id
        return saved
    } catch {
        return null
    }
}

async function openAsset(asset: MediaReference | null, images: LayerImages): Promise<Opened> {
    if (asset === null) return { document: createBlankDocument(), original: null }
    const saved = savedDocument(asset)
    if (saved !== null) {
        try {
            await images.loadAll(saved)
            const photo = basePhoto(saved)
            const image = photo && images.get(photo)
            const original = image && clampPage(image)
            return { document: original ? refitPhoto(saved, original) : saved, original }
        } catch {
            // One of its images is gone: the flattened result can still be edited.
        }
    }
    const image = await images.load(asset.asset.id, null)
    const document = createPhotoDocument(asset.asset.id, image)
    return { document, original: clampPage(image) }
}

/** Edits an image, or composes one from scratch, and saves the result as new media. */
export function ImageEditorDialog(props: ImageEditorDialogProps) {
    useLanguage()
    const { asset, projectId, onClose } = props
    const [images] = useState(
        () => new LayerImages(assetId => api.mediaContentUrl(projectId, assetId))
    )
    const [opened, setOpened] = useState<Opened | 'failed' | null>(null)
    const requestClose = useRef(onClose)

    useEffect(() => {
        let active = true
        openAsset(asset, images).then(
            result => active && setOpened(result),
            () => active && setOpened('failed')
        )
        return () => {
            active = false
        }
    }, [asset, images])

    return (
        <Dialog
            open
            onOpenChange={(open, details) => {
                // Escape steps back inside the editor and never leaves it.
                if (open || details.reason === 'escape-key') return
                requestClose.current()
            }}>
            <DialogContent
                size="editor"
                padding="none"
                showCloseButton={false}
                data-image-editor="true"
                className="flex h-dvh max-h-none w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 sm:max-w-none">
                <DialogDescription className="sr-only">
                    {m.image_editor_description()}
                </DialogDescription>
                {opened === null || opened === 'failed' ? (
                    <>
                        <div className="flex h-12 shrink-0 items-center gap-2 bg-surface-raised px-2">
                            <CloseButton onClick={onClose} />
                            <Title asset={asset} />
                        </div>
                        <div className="flex flex-1 items-center justify-center bg-surface-canvas p-6 text-muted-foreground">
                            {opened === 'failed' ? (
                                <Alert variant="destructive" className="w-max max-w-full">
                                    <AlertDescription>
                                        {m.media_editor_unreadable()}
                                    </AlertDescription>
                                </Alert>
                            ) : (
                                m.common_loading()
                            )}
                        </div>
                    </>
                ) : (
                    <Workspace
                        {...props}
                        images={images}
                        opened={opened}
                        requestClose={requestClose}
                    />
                )}
            </DialogContent>
        </Dialog>
    )
}

function CloseButton({ onClick }: { readonly onClick: () => void }) {
    return (
        <IconButton
            type="button"
            variant="ghost"
            size="icon"
            tooltip={false}
            label={m.common_close()}
            data-image-action="close"
            onClick={onClick}>
            <CloseIcon aria-hidden="true" />
        </IconButton>
    )
}

function Title({ asset }: { readonly asset: MediaReference | null }) {
    return (
        <DialogTitle className="min-w-0 truncate text-sm max-md:max-w-24">
            {asset?.asset.originalFilename ?? m.image_editor_title()}
        </DialogTitle>
    )
}

type SaveFormat = 'image/png' | 'image/jpeg'

/** Photos stay JPEG unless something in them needs transparency. */
function defaultFormat(asset: MediaReference | null): SaveFormat {
    const type = asset?.representations.find(entry => entry.family === 'image')
    return (type?.detectedContentType ?? type?.declaredContentType) === 'image/jpeg'
        ? 'image/jpeg'
        : 'image/png'
}

const POPUP =
    '[data-slot="popover-content"][data-open], [data-slot="dropdown-menu-content"][data-open], [data-slot="context-menu-content"][data-open], [data-slot="select-content"][data-open]'

function Workspace({
    asset,
    projectId,
    images,
    opened,
    requestClose,
    onClose,
    onSave,
    onUploadImage,
}: ImageEditorDialogProps & {
    readonly images: LayerImages
    readonly opened: Opened
    readonly requestClose: { current: () => void }
}) {
    const history = useDocumentHistory(opened.document)
    const { document: doc } = history
    const [original, setOriginal] = useState(opened.original)
    const [selection, setSelection] = useState<string[]>([])
    const [tool, setTool] = useState<Tool>('select')
    const [editing, setEditing] = useState<{ id: string; before?: ImageDocument } | null>(null)
    const [cropping, setCropping] = useState<string | null>(null)
    const [panning, setPanning] = useState(false)
    const [layersOpen, setLayersOpen] = useState(false)
    const [saving, setSaving] = useState(false)
    const [leaving, setLeaving] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [fonts, setFonts] = useState(0)
    const canvas = useRef<ImageCanvasHandle>(null)
    const clipboard = useRef<Layer[]>([])
    const done = useRef(false)
    const pixels = useLayerImages(images, doc)
    const canvasView = useCanvasView(doc.page)

    const selected = doc.layers.filter(layer => selection.includes(layer.id))
    const photo = basePhoto(doc)
    const photoPixels = photo && images.get(photo)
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
        shouldBlockFn: () => history.dirty && !done.current,
        enableBeforeUnload: () => history.dirty && !done.current,
        withResolver: true,
    })

    useEffect(() => {
        const redraw = () => setFonts(count => count + 1)
        document.fonts.addEventListener('loadingdone', redraw)
        return () => document.fonts.removeEventListener('loadingdone', redraw)
    }, [])

    useEffect(() => {
        requestClose.current = () => {
            if (saving) return
            if (history.dirty) setLeaving(true)
            else onClose()
        }
    })

    function select(ids: string[]) {
        if (editing && ids[0] !== editing.id) finishText()
        setSelection(ids)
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
            layers.map(layer => ({
                ...layer,
                id: crypto.randomUUID(),
                locked: false,
                x: layer.x + shift,
                y: layer.y + shift,
            }))
        )
    }
    const nudgeStep = Math.round(doc.page.width / 50)

    async function addAsset(assetId: string) {
        setError(null)
        try {
            const image = await images.load(assetId, null)
            const { page, layers } = history.read()
            // On an empty page an image fills the space it can; over a photo it is an insert.
            const share = layers.length === 0 ? 1 : 0.5
            const scale = Math.min(
                (page.width * share) / image.width,
                (page.height * share) / image.height,
                layers.length === 0 ? Infinity : 1
            )
            const size = {
                width: Math.round(image.width * scale),
                height: Math.round(image.height * scale),
            }
            add([
                createImage(assetId, size, {
                    x: Math.round((page.width - size.width) / 2),
                    y: Math.round((page.height - size.height) / 2),
                }),
            ])
        } catch {
            setError(m.media_editor_unreadable())
        }
    }

    async function addFiles(files: File[]) {
        for (const file of files)
            if (file.type.startsWith('image/')) await addAsset(images.addFile(file))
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

    function applyCrop(crop: CropValue, size: Size) {
        if (cropping === null) return
        if (photo?.id === cropping) setOriginal(clampPage(size))
        history.update(current => cropImage(current, cropping, crop, size))
        setCropping(null)
    }

    async function render(format: SaveFormat): Promise<File> {
        await Promise.all([images.loadAll(doc), document.fonts.ready])
        const output = document.createElement('canvas')
        output.width = doc.page.width
        output.height = doc.page.height
        const ctx = output.getContext('2d')!
        if (format === 'image/jpeg') {
            ctx.fillStyle = '#ffffff'
            ctx.fillRect(0, 0, output.width, output.height)
        }
        paintDocument(ctx, doc, layer => images.get(layer))
        const blob = await new Promise<Blob | null>(resolve => {
            output.toBlob(resolve, format, 0.92)
        })
        if (blob === null) throw new Error('The canvas could not be exported')
        const name = (asset?.asset.originalFilename ?? 'image')
            .replace(/\.[^.]+$/u, '')
            .replace(/(?:-edited)+$/u, '')
        const extension = format === 'image/jpeg' ? 'jpg' : 'png'
        return new File([blob], `${name || 'image'}-edited.${extension}`, { type: format })
    }

    async function save(format: SaveFormat) {
        if (saving) return
        finishText()
        setError(null)
        setSaving(true)
        try {
            const file = await render(format)
            const stored = await images.persist(
                doc,
                async source => (await onUploadImage(source)).asset.id
            )
            done.current = true
            await onSave(file, JSON.stringify(stored))
        } catch {
            done.current = false
            setError(m.media_editor_failed())
            setSaving(false)
        }
    }

    async function download() {
        setError(null)
        try {
            const file = await render(defaultFormat(asset))
            const link = document.createElement('a')
            link.href = URL.createObjectURL(file)
            link.download = file.name
            link.click()
            setTimeout(() => URL.revokeObjectURL(link.href), 10_000)
        } catch {
            setError(m.media_editor_failed())
        }
    }

    const move = (to: LayerMove) =>
        history.update(current => reorder(current, new Set(selection), to))

    /** One step back: the drag, the typing, the tool, then the selection. */
    function escape() {
        if (canvas.current?.cancelGesture()) return
        if (cropping !== null) setCropping(null)
        else if (editing !== null) finishText()
        else if (tool !== 'select') setTool('select')
        else setSelection([])
    }

    function shortcut(event: KeyboardEvent): boolean {
        const key = event.key.toLowerCase()
        if (event.ctrlKey || event.metaKey) {
            if (key === 'z') (event.shiftKey ? history.redo : history.undo)()
            else if (key === 'y') history.redo()
            else if (key === 'd') duplicate(selected, nudgeStep)
            else if (key === 'a')
                setSelection(
                    doc.layers.filter(layer => !layer.locked && !layer.hidden).map(({ id }) => id)
                )
            else if (key === 's') void save(defaultFormat(asset))
            else if (key === ']') move('forward')
            else if (key === '[') move('backward')
            else if (key === '=' || key === '+') canvasView.zoomTo(canvasView.view.scale * 1.25)
            else if (key === '-') canvasView.zoomTo(canvasView.view.scale / 1.25)
            else if (key === '0') canvasView.zoomTo(1)
            else return false
            return true
        }
        if (event.altKey) return false
        if (key === 'delete' || key === 'backspace') remove(selection)
        else if (key === ']') move('front')
        else if (key === '[') move('back')
        else if (event.code === 'Digit1' && event.shiftKey) canvasView.fit()
        else if (key === 'enter' && selected.length === 1 && selected[0]!.kind === 'text')
            editText(selected[0]!.id)
        else if (key === 'c' && cropTarget) setCropping(cropTarget.id)
        else if (TOOL_KEYS[key] && !event.shiftKey) setTool(TOOL_KEYS[key])
        else if (key.startsWith('arrow') && selected.length > 0) {
            const by = event.shiftKey ? 10 : 1
            const dx = event.key === 'ArrowLeft' ? -by : event.key === 'ArrowRight' ? by : 0
            const dy = event.key === 'ArrowUp' ? -by : event.key === 'ArrowDown' ? by : 0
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

    const handlers = { shortcut, escape, busy: saving || leaving, cropping, selected, addFiles }
    const live = useRef(handlers)
    live.current = handlers

    useEffect(() => {
        const inField = (target: EventTarget | null) =>
            target instanceof Element && target.closest('input, textarea, [contenteditable]')
        const onKeyDown = (event: KeyboardEvent) => {
            const now = live.current
            if (now.busy || event.defaultPrevented || document.querySelector(POPUP)) return
            // Handled first and kept here: Studio has single-key shortcuts of its own.
            const take = () => {
                event.preventDefault()
                event.stopPropagation()
            }
            if (event.key === 'Escape') {
                // A field first drops what was typed in it.
                if (event.target instanceof HTMLInputElement) return
                take()
                now.escape()
                return
            }
            if (inField(event.target) || now.cropping !== null) return
            if (event.key === ' ') {
                if (event.target instanceof Element && event.target.closest('button')) return
                take()
                setPanning(true)
                return
            }
            // Enter and arrows belong to the control that has the focus.
            if (
                event.target instanceof Element &&
                event.target.closest('button, [role="slider"]') &&
                /^(?:Enter|Arrow)/u.test(event.key)
            )
                return
            if (now.shortcut(event)) take()
        }
        const onKeyUp = (event: KeyboardEvent) => {
            if (event.key === ' ') setPanning(false)
        }
        const onCopy = (event: ClipboardEvent) => {
            const now = live.current
            if (now.busy || inField(event.target) || now.selected.length === 0) return
            event.preventDefault()
            clipboard.current = now.selected
            // Leaves a mark so that a later paste can tell our copy from a newer one.
            event.clipboardData?.setData('text/plain', LAYERS_MARK)
            if (event.type === 'cut') remove(now.selected.map(layer => layer.id))
        }
        const onPaste = (event: ClipboardEvent) => {
            const now = live.current
            if (now.busy || now.cropping !== null || inField(event.target)) return
            const files = [...(event.clipboardData?.files ?? [])]
            const text = event.clipboardData?.getData('text/plain') ?? ''
            if (files.some(file => file.type.startsWith('image/'))) void now.addFiles(files)
            else if (text === LAYERS_MARK) pasteRef.current()
            else return
            event.preventDefault()
        }
        window.addEventListener('keydown', onKeyDown, { capture: true })
        window.addEventListener('keyup', onKeyUp)
        window.addEventListener('copy', onCopy)
        window.addEventListener('cut', onCopy)
        window.addEventListener('paste', onPaste)
        return () => {
            window.removeEventListener('keydown', onKeyDown, { capture: true })
            window.removeEventListener('keyup', onKeyUp)
            window.removeEventListener('copy', onCopy)
            window.removeEventListener('cut', onCopy)
            window.removeEventListener('paste', onPaste)
        }
        // Everything that changes is read through refs.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    function paste() {
        duplicate(clipboard.current, nudgeStep)
        clipboard.current = clipboard.current.map(layer => ({
            ...layer,
            x: layer.x + nudgeStep,
            y: layer.y + nudgeStep,
        }))
    }
    const pasteRef = useRef(paste)
    pasteRef.current = paste

    const croppedLayer = doc.layers.find(layer => layer.id === cropping)
    const mainFormat = defaultFormat(asset)
    const zoom = Math.round(canvasView.view.scale * 100)
    const primary = '#2563eb'
    const layersPanel = (
        <LayersPanel history={history} images={images} selection={selection} onSelect={select} />
    )

    return (
        <>
            <header className="flex h-12 shrink-0 items-center gap-1 bg-surface-raised px-2 max-md:gap-0">
                <CloseButton onClick={() => requestClose.current()} />
                <Title asset={asset} />
                {cropping === null ? (
                    <>
                        <div className="flex items-center md:ms-3">
                            <IconButton
                                type="button"
                                variant="ghost"
                                label={m.common_undo()}
                                shortcut="Ctrl Z"
                                disabled={saving || !history.canUndo}
                                data-image-action="undo"
                                onClick={history.undo}>
                                <UndoLeftIcon aria-hidden="true" />
                            </IconButton>
                            <IconButton
                                type="button"
                                variant="ghost"
                                label={m.image_redo_label()}
                                shortcut="Ctrl Shift Z"
                                disabled={saving || !history.canRedo}
                                data-image-action="redo"
                                onClick={history.redo}>
                                <UndoRightIcon aria-hidden="true" />
                            </IconButton>
                        </div>
                        <div className="ms-auto flex items-center gap-1">
                            <IconButton
                                type="button"
                                variant="ghost"
                                label={m.image_layers_label()}
                                aria-pressed={layersOpen}
                                className="lg:hidden aria-pressed:bg-surface-selected"
                                onClick={() => setLayersOpen(open => !open)}>
                                <LayersMinimalisticIcon aria-hidden="true" />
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
                                        onClick={() =>
                                            canvasView.zoomTo(canvasView.view.scale * 1.25)
                                        }>
                                        {m.image_zoom_in()}
                                        <DropdownMenuShortcut>Ctrl +</DropdownMenuShortcut>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                        onClick={() =>
                                            canvasView.zoomTo(canvasView.view.scale / 1.25)
                                        }>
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
                            <ButtonGroup>
                                <Button
                                    type="button"
                                    disabled={saving}
                                    aria-label={saving ? undefined : m.media_editor_save()}
                                    data-image-action="save"
                                    className="shadow-none"
                                    onClick={() => void save(mainFormat)}>
                                    {saving ? m.media_editor_saving() : m.common_save()}
                                </Button>
                                <DropdownMenu>
                                    <DropdownMenuTrigger
                                        render={
                                            <Button
                                                type="button"
                                                size="icon"
                                                disabled={saving}
                                                aria-label={m.image_format()}
                                                className="border-s-action-foreground/25 shadow-none pointer-coarse:h-11 pointer-coarse:w-9"
                                            />
                                        }>
                                        <AltArrowDownIcon aria-hidden="true" />
                                    </DropdownMenuTrigger>
                                    <DropdownMenuContent align="end" className="min-w-48">
                                        <DropdownMenuItem onClick={() => void save('image/png')}>
                                            {m.image_save_png_label()}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => void save('image/jpeg')}>
                                            {m.image_save_jpeg_label()}
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => void download()}>
                                            {m.media_download_action()}
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </ButtonGroup>
                        </div>
                    </>
                ) : null}
            </header>
            {croppedLayer?.kind === 'image' ? (
                <CropView
                    key={croppedLayer.id}
                    src={images.urlFor(croppedLayer.assetId)}
                    crop={croppedLayer.crop}
                    onApply={applyCrop}
                    onCancel={() => setCropping(null)}
                />
            ) : (
                <div
                    inert={saving}
                    className="flex min-h-0 flex-1 bg-surface-canvas max-md:flex-col"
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
                                    onSelect={select}
                                    onToolDone={() => setTool('select')}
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
                                />
                            </ContextMenuTrigger>
                            <ContextMenuContent>
                                {selected.length > 0 ? (
                                    <>
                                        <DropdownMenuItem
                                            onClick={() => {
                                                clipboard.current = selected
                                            }}>
                                            {m.common_copy()}
                                            <DropdownMenuShortcut>Ctrl C</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                            onClick={() => duplicate(selected, nudgeStep)}>
                                            {m.queue_duplicate_draft()}
                                            <DropdownMenuShortcut>Ctrl D</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                    </>
                                ) : null}
                                {clipboard.current.length > 0 ? (
                                    <DropdownMenuItem onClick={paste}>
                                        {m.image_paste_label()}
                                        <DropdownMenuShortcut>Ctrl V</DropdownMenuShortcut>
                                    </DropdownMenuItem>
                                ) : null}
                                {selected.length > 0 ? (
                                    <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem onClick={() => move('front')}>
                                            {m.image_layer_front_label()}
                                            <DropdownMenuShortcut>]</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => move('forward')}>
                                            {m.image_layer_forward_label()}
                                            <DropdownMenuShortcut>Ctrl ]</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => move('backward')}>
                                            {m.image_layer_backward_label()}
                                            <DropdownMenuShortcut>Ctrl [</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                        <DropdownMenuItem onClick={() => move('back')}>
                                            {m.image_layer_back_label()}
                                            <DropdownMenuShortcut>[</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem
                                            variant="destructive"
                                            onClick={() => remove(selection)}>
                                            {m.common_delete()}
                                            <DropdownMenuShortcut>Del</DropdownMenuShortcut>
                                        </DropdownMenuItem>
                                    </>
                                ) : null}
                            </ContextMenuContent>
                        </ContextMenu>
                        <Toolbar
                            tool={tool}
                            projectId={projectId}
                            canCrop={cropTarget !== null}
                            onTool={next => {
                                finishText()
                                setTool(next)
                            }}
                            onCrop={() => cropTarget && setCropping(cropTarget.id)}
                            onAddFiles={files => void addFiles(files)}
                            onAddAsset={assetId => void addAsset(assetId)}
                            onAddEmoji={addEmoji}
                        />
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
                            selected.length === 0 && !layersOpen && 'max-md:hidden'
                        )}>
                        {layersOpen ? <div className="-mx-2 lg:hidden">{layersPanel}</div> : null}
                        <Inspector
                            history={history}
                            selected={selected}
                            original={original}
                            used={used}
                            ink={ink}
                            onCrop={setCropping}
                        />
                    </aside>
                </div>
            )}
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
        </>
    )
}

const LAYERS_MARK = 'postdot:layers'

function readableOn(background: string): string {
    const [r = 0, g = 0, b = 0] = [1, 3, 5].map(index =>
        Number.parseInt(background.slice(index, index + 2), 16)
    )
    return r * 0.299 + g * 0.587 + b * 0.114 > 150 ? '#111111' : '#ffffff'
}
