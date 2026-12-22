import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import {
    Select,
    SelectContent,
    SelectGroup,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Separator } from '@postdot/ui/components/separator'
import {
    Slider,
    SliderControl,
    SliderIndicator,
    SliderThumb,
    SliderTrack,
} from '@postdot/ui/components/slider'
import { ToggleGroup, ToggleGroupItem } from '@postdot/ui/components/toggle-group'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { CropMinimalisticIcon } from '@solar-icons/react/linear/crop-minimalistic'
import { GalleryIcon } from '@solar-icons/react/linear/gallery'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { GalleryEditIcon } from '@solar-icons/react/linear/gallery-edit'
import { LayersArrowDownIcon } from '@solar-icons/react/linear/layers-arrow-down'
import { LayersArrowUpIcon } from '@solar-icons/react/linear/layers-arrow-up'
import { LayersMinimalisticIcon } from '@solar-icons/react/linear/layers-minimalistic'
import { MagnifierZoomInIcon } from '@solar-icons/react/linear/magnifier-zoom-in'
import { MagnifierZoomOutIcon } from '@solar-icons/react/linear/magnifier-zoom-out'
import { RefreshIcon } from '@solar-icons/react/linear/refresh'
import { SmileCircleIcon } from '@solar-icons/react/linear/smile-circle'
import { TextAlignCenterIcon } from '@solar-icons/react/linear/text-align-center'
import { TextAlignLeftIcon } from '@solar-icons/react/linear/text-align-left'
import { TextAlignRightIcon } from '@solar-icons/react/linear/text-align-right'
import { TextFieldIcon } from '@solar-icons/react/linear/text-field'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic'
import { exportCrop } from '@zriz/core/dom'
import type { Cropper as CropperApi } from '@zriz/react'
import type Konva from 'konva'
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import {
    Cropper,
    CropperAngle,
    CropperAspect,
    CropperAspectItem,
    CropperDial,
    CropperFlip,
    CropperReset,
    CropperRotate,
    CropperViewport,
} from '@/components/media-cropper'
import PublicationEmojiPicker from '@/components/publication-emoji-picker'
import { api, type MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { MemeCanvas, memeTextHeight, resolveMemeFontStacks } from './meme-canvas'
import { rotatePlacedBox } from './meme-canvas-transform'
import {
    createMemeShapeLayer,
    createMemeTextLayer,
    fitScale,
    memeExportSize,
    memeTextPreset,
    parseMemeDocument,
    serializeMemeDocument,
    type MemeCanvasPreset,
    type MemeDocument,
    type MemeFontFamily,
    type MemeImageLayer,
    type MemeLayer,
    type MemeShapeKind,
    type MemeShapeLayer,
    type MemeTextLayer,
    type MemeTextStylePreset,
} from './meme-model'

export interface MemeEditorDialogProps {
    readonly asset: MediaReference | null
    readonly blank: boolean
    readonly initialMode?: 'canvas' | 'crop'
    readonly open: boolean
    readonly saving: boolean
    readonly projectId: string
    readonly onOpenChange: (open: boolean) => void
    readonly onSave: (file: File, editorState: string) => Promise<void>
    readonly onSaveCropOnly?: (file: File) => Promise<void>
    readonly onUploadImage: (file: File) => Promise<MediaReference>
}

type LoadState = 'loading' | 'ready' | 'failed'

function presetForSize(width: number, height: number): MemeCanvasPreset {
    if (width === 1080 && height === 1080) return 'square'
    if (width === 1080 && height === 1350) return 'portrait'
    if (width === 1920 && height === 1080) return 'wide'
    if (width === 1080 && height === 1920) return 'story'
    return 'source'
}

function presetLabel(value: string | null): string {
    switch (value) {
        case 'square':
            return m.meme_preset_square_label()
        case 'portrait':
            return m.meme_preset_portrait_label()
        case 'wide':
            return m.meme_preset_wide_label()
        case 'story':
            return m.meme_preset_story_label()
        default:
            return m.meme_preset_source_label()
    }
}

function faceLabel(value: string | null): string {
    switch (value) {
        case 'display':
            return m.meme_font_display()
        case 'body':
            return m.meme_font_body()
        case 'arabic':
            return m.meme_font_arabic_label()
        case 'persian':
            return m.meme_font_persian_label()
        default:
            return m.meme_font_meme_label()
    }
}

function loadImageSize(url: string): Promise<{ width: number; height: number }> {
    return new Promise((resolve, reject) => {
        const image = new Image()
        image.crossOrigin = 'anonymous'
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight })
        image.onerror = () => reject(new Error('image load failed'))
        image.src = url
    })
}

export function MemeEditorDialog(props: MemeEditorDialogProps) {
    const {
        asset,
        blank,
        initialMode = 'canvas',
        open,
        saving,
        projectId,
        onOpenChange,
        onSave,
        onSaveCropOnly,
        onUploadImage,
    } = props
    useLanguage()
    const containerRef = useRef<HTMLDivElement>(null)
    const stageRef = useRef<Konva.Stage | null>(null)
    const cropperRef = useRef<CropperApi>(null)
    const imageInputRef = useRef<HTMLInputElement>(null)
    const measureContextRef = useRef<CanvasRenderingContext2D | null>(null)
    const nudgeRunRef = useRef<string | null>(null)
    const resizedForSourceRef = useRef(false)
    const editCancelledRef = useRef(false)

    const savedDocument = (() => {
        if (blank || asset === null || !asset.asset.editorState) return null
        try {
            const saved = parseMemeDocument(JSON.parse(asset.asset.editorState))
            if (saved?.background.kind === 'asset' && saved.background.assetId === 'editor:self') {
                saved.background = { kind: 'asset', assetId: asset.asset.id }
            }
            return saved
        } catch {
            return null
        }
    })()
    const startsFromSaved = savedDocument !== null

    const [doc, setDoc] = useState<MemeDocument>(
        () =>
            savedDocument ??
            (blank
                ? {
                      version: 1,
                      canvas: { width: 1080, height: 1080 },
                      background: { kind: 'color', color: '#111827' },
                      layers: [],
                  }
                : {
                      version: 1,
                      canvas: { width: 1080, height: 1080 },
                      background: { kind: 'asset' as const, assetId: asset?.asset.id ?? '' },
                      layers: [],
                  })
    )
    const [preset, setPreset] = useState<MemeCanvasPreset>(() =>
        startsFromSaved
            ? presetForSize(savedDocument.canvas.width, savedDocument.canvas.height)
            : blank
              ? 'square'
              : 'source'
    )
    const [past, setPast] = useState<MemeDocument[]>([])
    const [future, setFuture] = useState<MemeDocument[]>([])
    const [selectedId, setSelectedId] = useState<string | null>(null)
    const [editingId, setEditingId] = useState<string | null>(null)
    const [draftText, setDraftText] = useState('')
    const [zoom, setZoom] = useState(1)
    const [pan, setPan] = useState({ x: 0, y: 0 })
    const [viewport, setViewport] = useState({ width: 0, height: 0 })
    const [format, setFormat] = useState<'image/png' | 'image/jpeg'>('image/png')
    const [sourceSize, setSourceSize] = useState<{ width: number; height: number } | null>(null)
    const [exporting, setExporting] = useState(false)
    const [addingImage, setAddingImage] = useState(false)
    const [mode, setMode] = useState<'canvas' | 'crop'>(() =>
        !blank && !startsFromSaved && asset !== null ? initialMode : 'canvas'
    )
    const [layersOpen, setLayersOpen] = useState(false)
    const [draggingFile, setDraggingFile] = useState(false)
    const [libraryOpen, setLibraryOpen] = useState(false)
    const [libraryAssets, setLibraryAssets] = useState<MediaReference[] | null>(null)
    const [libraryLoading, setLibraryLoading] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [accentColor, setAccentColor] = useState('#2563eb')
    const [loadState, setLoadState] = useState<LoadState>(() =>
        blank || startsFromSaved ? 'ready' : 'loading'
    )
    // Radix mounts the dialog content after this component first renders, so the
    // measured node arrives through a callback ref rather than an effect read.
    const [containerNode, setContainerNode] = useState<HTMLDivElement | null>(null)
    const busy = saving || exporting || addingImage
    const sliderStartRef = useRef<MemeDocument | null>(null)

    useEffect(() => {
        if (containerNode === null) return
        const observer = new ResizeObserver(entries => {
            const rect = entries[0]?.contentRect
            if (rect) setViewport({ width: rect.width, height: rect.height })
        })
        observer.observe(containerNode)
        return () => observer.disconnect()
    }, [containerNode])

    useEffect(() => {
        if (!libraryOpen || libraryAssets !== null) return
        let cancelled = false
        setLibraryLoading(true)
        void api
            .listMedia(projectId, { limit: 60 })
            .then(result => {
                if (cancelled) return
                const images = result.media.filter(item =>
                    item.representations.some(rep => rep.family === 'image')
                )
                setLibraryAssets(images)
            })
            .catch(() => {
                if (!cancelled) setLibraryAssets([])
            })
            .finally(() => {
                if (!cancelled) setLibraryLoading(false)
            })
        return () => {
            cancelled = true
        }
    }, [libraryOpen, libraryAssets, projectId])

    useEffect(() => {
        if (!open) return
        const value = getComputedStyle(document.documentElement)
            .getPropertyValue('--primary')
            .trim()
        if (value) setAccentColor(value)
    }, [open])

    const measureText = useCallback((text: string, fontCss: string) => {
        if (measureContextRef.current === null) {
            measureContextRef.current = document.createElement('canvas').getContext('2d')
        }
        const context = measureContextRef.current
        if (context === null) return text.length * 10
        context.font = fontCss
        return context.measureText(text).width
    }, [])

    // Keep source files local across undo/redo. Only persist sources still referenced
    // by the document when the user explicitly saves an editable copy.
    const sources = useRef(new Map<string, { file: File; uploadedId?: string }>())
    useEffect(() => {
        const files = sources.current
        return () => {
            for (const url of files.keys()) URL.revokeObjectURL(url)
            files.clear()
        }
    }, [])

    function stageSource(file: File) {
        const url = URL.createObjectURL(file)
        sources.current.set(url, { file })
        return url
    }

    async function persistSource(id: string) {
        const source = sources.current.get(id)
        if (!source) return id
        source.uploadedId ??= (await onUploadImage(source.file)).asset.id
        return source.uploadedId
    }

    async function serializeSavedDocument() {
        // With no overlays, the output itself is the entire cropped background.
        // Its server id is only known when the saved image is opened again.
        if (
            doc.layers.length === 0 &&
            doc.background.kind === 'asset' &&
            sources.current.has(doc.background.assetId)
        ) {
            return serializeMemeDocument({
                ...doc,
                background: { kind: 'asset', assetId: 'editor:self' },
            })
        }
        const background =
            doc.background.kind === 'asset'
                ? { ...doc.background, assetId: await persistSource(doc.background.assetId) }
                : doc.background
        const layers: MemeLayer[] = []
        for (const layer of doc.layers) {
            layers.push(
                layer.kind === 'image'
                    ? { ...layer, assetId: await persistSource(layer.assetId) }
                    : layer
            )
        }
        return serializeMemeDocument({ ...doc, background, layers })
    }

    const imageUrlFor = useCallback(
        (assetId: string) =>
            sources.current.has(assetId) ? assetId : api.mediaContentUrl(projectId, assetId),
        [projectId]
    )

    const handleSourceSize = useCallback(
        (size: { width: number; height: number }) => {
            setSourceSize(previous =>
                previous?.width === size.width && previous?.height === size.height ? previous : size
            )
            if (blank || startsFromSaved || resizedForSourceRef.current) return
            resizedForSourceRef.current = true
            setLoadState('ready')
            setDoc(current => ({
                ...current,
                canvas: memeExportSize('source', size),
            }))
        },
        [blank, startsFromSaved]
    )

    useEffect(() => {
        if (blank || asset === null || startsFromSaved) return
        let cancelled = false
        setLoadState('loading')
        loadImageSize(api.mediaContentUrl(projectId, asset.asset.id))
            .then(size => {
                if (cancelled) return
                handleSourceSize(size)
            })
            .catch(() => {
                if (!cancelled) setLoadState('failed')
            })
        return () => {
            cancelled = true
        }
    }, [asset, blank, projectId, startsFromSaved, handleSourceSize])

    const fit = fitScale(
        Math.max(1, viewport.width - 24),
        Math.max(1, viewport.height - 24),
        doc.canvas.width,
        doc.canvas.height
    )
    const scale = fit * zoom
    const offset = {
        x: (viewport.width - doc.canvas.width * scale) / 2 + pan.x,
        y: (viewport.height - doc.canvas.height * scale) / 2 + pan.y,
    }

    const selectedLayer = doc.layers.find(layer => layer.id === selectedId) ?? null
    const editingLayer =
        editingId === null
            ? null
            : ((doc.layers.find(layer => layer.id === editingId && layer.kind === 'text') as
                  | MemeTextLayer
                  | undefined) ?? null)

    // Stable across keystrokes: an inline ref callback re-runs on every render
    // and would re-select the draft after each character.
    const editTextRef = useCallback(
        (node: HTMLTextAreaElement | null) => {
            if (node === null || editingLayer === null) return
            node.select()
            node.style.fontFamily = liveTextFontFamily(editingLayer.face)
        },
        [editingLayer?.id, editingLayer?.face]
    )

    function pushHistory(before: MemeDocument) {
        setPast(previous => [...previous.slice(-49), before])
        setFuture([])
    }

    function commit(next: MemeDocument) {
        pushHistory(doc)
        nudgeRunRef.current = null
        setDoc(next)
    }

    function commitLayer(
        layerId: string,
        patch: Partial<MemeTextLayer> | Partial<MemeImageLayer> | Partial<MemeShapeLayer>,
        before: MemeDocument
    ) {
        pushHistory(before)
        nudgeRunRef.current = null
        setDoc(current => ({
            ...current,
            layers: current.layers.map(layer =>
                layer.id === layerId ? ({ ...layer, ...patch } as MemeLayer) : layer
            ),
        }))
    }

    function updateLayer(
        layerId: string,
        patch: Partial<MemeTextLayer> | Partial<MemeImageLayer> | Partial<MemeShapeLayer>
    ) {
        commit({
            ...doc,
            layers: doc.layers.map(layer =>
                layer.id === layerId ? ({ ...layer, ...patch } as MemeLayer) : layer
            ),
        })
    }

    function restoreDocument(value: MemeDocument) {
        if (value.canvas !== doc.canvas) {
            setPreset(presetForSize(value.canvas.width, value.canvas.height))
            setZoom(1)
            setPan({ x: 0, y: 0 })
        }
        setDoc(value)
    }

    function undo() {
        const previous = past[past.length - 1]
        if (previous === undefined) return
        setPast(past.slice(0, -1))
        setFuture([...future, doc])
        nudgeRunRef.current = null
        restoreDocument(previous)
        setEditingId(null)
    }

    function redo() {
        const next = future[future.length - 1]
        if (next === undefined) return
        setFuture(future.slice(0, -1))
        setPast([...past, doc])
        nudgeRunRef.current = null
        restoreDocument(next)
        setEditingId(null)
    }

    function addTextLayer(stylePreset: MemeTextStylePreset) {
        const width = Math.round(doc.canvas.width * 0.8)
        const fontSize = Math.max(24, Math.round(doc.canvas.width / 14))
        const existingText = doc.layers.filter(layer => layer.kind === 'text').length
        const y =
            existingText === 0
                ? Math.round(doc.canvas.height * 0.08)
                : Math.round(
                      doc.canvas.height -
                          fontSize * 1.6 -
                          doc.canvas.height * 0.06 -
                          (existingText - 1) * fontSize * 1.5
                  )
        const base = createMemeTextLayer({
            x: Math.round((doc.canvas.width - width) / 2),
            y,
            width,
            fontSize,
            text: '',
        })
        const layer = memeTextPreset(base, stylePreset)
        commit({ ...doc, layers: [...doc.layers, layer] })
        setSelectedId(layer.id)
        editCancelledRef.current = false
        setDraftText('')
        setEditingId(layer.id)
    }

    function addEmojiLayer(emoji: string) {
        const fontSize = Math.max(48, Math.round(doc.canvas.width / 8))
        const plain = memeTextPreset(
            createMemeTextLayer({
                x: Math.round(doc.canvas.width * 0.42),
                y: Math.round(doc.canvas.height * 0.42),
                width: fontSize * 2,
                fontSize,
                text: emoji,
            }),
            'plain'
        )
        const layer: MemeTextLayer = { ...plain, stroke: null, fill: '#ffffff' }
        commit({ ...doc, layers: [...doc.layers, layer] })
        setSelectedId(layer.id)
    }

    function addShapeLayer(shape: MemeShapeKind) {
        const width =
            shape === 'line'
                ? Math.round(doc.canvas.width * 0.45)
                : Math.round(doc.canvas.width * 0.28)
        const height = shape === 'line' ? 12 : Math.round(width * (shape === 'circle' ? 1 : 0.72))
        const layer = createMemeShapeLayer(shape, {
            x: Math.round((doc.canvas.width - width) / 2),
            y: Math.round((doc.canvas.height - height) / 2),
            width,
            height,
        })
        commit({ ...doc, layers: [...doc.layers, layer] })
        setSelectedId(layer.id)
        setEditingId(null)
    }

    async function addImageAssetLayer(assetId: string) {
        setAddingImage(true)
        setError(null)
        try {
            const size = await loadImageSize(imageUrlFor(assetId))
            const width = Math.round(doc.canvas.width * 0.45)
            const height = Math.round((width * size.height) / Math.max(1, size.width))
            const layer: MemeImageLayer = {
                id: crypto.randomUUID(),
                kind: 'image',
                assetId,
                x: Math.round((doc.canvas.width - width) / 2),
                y: Math.round((doc.canvas.height - height) / 2),
                width,
                height,
                rotation: 0,
            }
            commit({ ...doc, layers: [...doc.layers, layer] })
            setSelectedId(layer.id)
            setLibraryOpen(false)
        } catch {
            setError(m.media_editor_failed())
        } finally {
            setAddingImage(false)
        }
    }

    async function addImageLayer(file: File) {
        setAddingImage(true)
        setError(null)
        try {
            await addImageAssetLayer(stageSource(file))
        } catch {
            setError(m.media_editor_failed())
            setAddingImage(false)
        }
    }

    async function saveCropDirect() {
        const current = cropperRef.current
        if (current === null || busy) return
        setError(null)
        setExporting(true)
        try {
            const sourceType =
                asset?.representations.find(rep => rep.family === 'image')?.detectedContentType ??
                asset?.representations.find(rep => rep.family === 'image')?.declaredContentType ??
                ''
            const type = sourceType === 'image/jpeg' ? 'image/jpeg' : 'image/png'
            const { blob } = await exportCrop(current, { type, quality: 0.92 })
            const base =
                (asset?.asset.originalFilename ?? 'media').replace(/\.[^.]+$/, '') || 'media'
            const extension = (blob.type || type) === 'image/jpeg' ? 'jpg' : 'png'
            const file = new File([blob], `${base}-edited.${extension}`, {
                type: blob.type || type,
                lastModified: Date.now(),
            })
            if (onSaveCropOnly) {
                await onSaveCropOnly(file)
            } else {
                await onSave(file, await serializeSavedDocument())
            }
        } catch {
            setError(m.media_editor_failed())
        } finally {
            setExporting(false)
        }
    }

    async function applyCrop() {
        const current = cropperRef.current
        if (current === null || busy) return
        setError(null)
        setAddingImage(true)
        try {
            const { blob } = await exportCrop(current, { type: 'image/png', quality: 0.92 })
            const base =
                (asset?.asset.originalFilename ?? 'image').replace(/\.[^.]+$/, '') || 'image'
            const file = new File([blob], `${base}-cropped.png`, {
                type: blob.type || 'image/png',
                lastModified: Date.now(),
            })
            const assetId = stageSource(file)
            const size = await loadImageSize(assetId)
            const target = memeExportSize('source', size)
            setSourceSize(size)
            setPreset('source')
            setZoom(1)
            setPan({ x: 0, y: 0 })
            commit({
                ...doc,
                canvas: target,
                layers: resizedLayers(target),
                background: { kind: 'asset', assetId },
            })
            setMode('canvas')
        } catch {
            setError(m.media_editor_failed())
        } finally {
            setAddingImage(false)
        }
    }

    function handleCanvasDragOver(event: DragEvent<HTMLDivElement>) {
        event.preventDefault()
        event.stopPropagation()
        if (mode === 'canvas' && !busy) setDraggingFile(true)
    }

    function handleCanvasDragLeave(event: DragEvent<HTMLDivElement>) {
        event.preventDefault()
        event.stopPropagation()
        if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
        setDraggingFile(false)
    }

    function handleCanvasDrop(event: DragEvent<HTMLDivElement>) {
        event.preventDefault()
        event.stopPropagation()
        setDraggingFile(false)
        if (mode !== 'canvas' || busy) return
        const files = Array.from(event.dataTransfer.files).filter(file =>
            file.type.startsWith('image/')
        )
        const first = files[0]
        if (first) void addImageLayer(first)
    }

    function deleteSelected() {
        if (selectedId === null) return
        commit({ ...doc, layers: doc.layers.filter(layer => layer.id !== selectedId) })
        setSelectedId(null)
        setEditingId(null)
    }

    function duplicateLayer(layer: MemeLayer) {
        const copy: MemeLayer =
            layer.kind === 'text'
                ? { ...layer, id: crypto.randomUUID(), x: layer.x + 24, y: layer.y + 24 }
                : { ...layer, id: crypto.randomUUID(), x: layer.x + 24, y: layer.y + 24 }
        const index = doc.layers.findIndex(item => item.id === layer.id)
        const layers = [...doc.layers]
        layers.splice(index + 1, 0, copy)
        commit({ ...doc, layers })
        setSelectedId(copy.id)
    }

    function moveLayer(layerId: string, direction: 1 | -1) {
        const index = doc.layers.findIndex(layer => layer.id === layerId)
        const target = index + direction
        if (index < 0 || target < 0 || target >= doc.layers.length) return
        const layers = [...doc.layers]
        const [layer] = layers.splice(index, 1)
        if (layer === undefined) return
        layers.splice(target, 0, layer)
        commit({ ...doc, layers })
    }

    function resizedLayers(target: MemeDocument['canvas']) {
        const sx = target.width / doc.canvas.width
        const sy = target.height / doc.canvas.height
        return doc.layers.map(layer =>
            layer.kind === 'text'
                ? {
                      ...layer,
                      x: Math.round(layer.x * sx),
                      y: Math.round(layer.y * sy),
                      width: Math.max(20, Math.round(layer.width * sx)),
                      fontSize: Math.max(6, Math.round(layer.fontSize * sx)),
                  }
                : {
                      ...layer,
                      x: Math.round(layer.x * sx),
                      y: Math.round(layer.y * sy),
                      width: Math.max(10, Math.round(layer.width * sx)),
                      height: Math.max(10, Math.round(layer.height * sy)),
                  }
        )
    }

    function applyPreset(nextPreset: MemeCanvasPreset) {
        if (nextPreset === preset) return
        const target = memeExportSize(nextPreset, nextPreset === 'source' ? sourceSize : null)
        const layers = resizedLayers(target)
        setPreset(nextPreset)
        setZoom(1)
        setPan({ x: 0, y: 0 })
        commit({ ...doc, canvas: target, layers })
    }

    function beginEditText(layer: MemeTextLayer) {
        editCancelledRef.current = false
        setDraftText(layer.text)
        setEditingId(layer.id)
    }

    function finishEditText() {
        if (editingLayer === null) return
        if (!editCancelledRef.current && draftText !== editingLayer.text) {
            updateLayer(editingLayer.id, { text: draftText })
        }
        setEditingId(null)
    }

    function nudgeSelected(dx: number, dy: number) {
        const layer = selectedLayer
        if (layer === null) return
        if (nudgeRunRef.current !== layer.id) {
            pushHistory(doc)
            setFuture([])
            nudgeRunRef.current = layer.id
        }
        setDoc(current => ({
            ...current,
            layers: current.layers.map(item =>
                item.id === layer.id ? { ...item, x: item.x + dx, y: item.y + dy } : item
            ),
        }))
    }

    useEffect(() => {
        if (!open) return
        function handleKeyDown(event: KeyboardEvent) {
            if (editingId !== null || busy || mode !== 'canvas' || event.defaultPrevented) return
            const target = event.target as HTMLElement | null
            if (target !== null && target.closest('input, textarea, select, [contenteditable]'))
                return
            const modulo = event.ctrlKey || event.metaKey
            if (modulo && event.key.toLowerCase() === 'z') {
                event.preventDefault()
                if (event.shiftKey) redo()
                else undo()
                return
            }
            if (modulo && event.key.toLowerCase() === 'y') {
                event.preventDefault()
                redo()
                return
            }
            if (modulo && event.key.toLowerCase() === 'd') {
                event.preventDefault()
                if (selectedLayer !== null) duplicateLayer(selectedLayer)
                return
            }
            if (event.key === 'Delete' || event.key === 'Backspace') {
                if (selectedId !== null) {
                    event.preventDefault()
                    deleteSelected()
                }
                return
            }
            if (
                !selectedLayer ||
                target?.closest(
                    '[role="slider"], [role="menu"], [role="listbox"], [role="radiogroup"]'
                )
            )
                return
            const step = event.shiftKey ? 10 : 1
            if (event.key === 'ArrowLeft') {
                event.preventDefault()
                nudgeSelected(-step, 0)
            } else if (event.key === 'ArrowRight') {
                event.preventDefault()
                nudgeSelected(step, 0)
            } else if (event.key === 'ArrowUp') {
                event.preventDefault()
                nudgeSelected(0, -step)
            } else if (event.key === 'ArrowDown') {
                event.preventDefault()
                nudgeSelected(0, step)
            }
        }
        window.addEventListener('keydown', handleKeyDown)
        return () => window.removeEventListener('keydown', handleKeyDown)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, editingId, selectedId, doc, past, future, mode, busy])

    async function save(saveFormat: 'image/png' | 'image/jpeg') {
        const stage = stageRef.current
        if (stage === null || exporting || saving) return
        setError(null)
        setExporting(true)
        try {
            await document.fonts.ready
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
            // A newly mounted canvas can still be showing the placeholder while
            // the browser decodes a crop or a reopened document's image layers.
            const ids = doc.layers.flatMap(layer => (layer.kind === 'image' ? [layer.assetId] : []))
            if (doc.background.kind === 'asset') ids.push(doc.background.assetId)
            const expected = ids.map(id => new URL(imageUrlFor(id), document.baseURI).href)
            const deadline = performance.now() + 5000
            while (expected.length > 0) {
                const rendered = stage.find<Konva.Image>('Image').map(node => {
                    const image = node.image()
                    return image instanceof HTMLImageElement ? image.src : ''
                })
                if (
                    rendered.length === expected.length &&
                    expected.every(src => rendered.includes(src))
                )
                    break
                if (performance.now() > deadline) {
                    setError(m.media_editor_unreadable())
                    return
                }
                await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
            }
            const blob = await stage.toBlob({
                mimeType: saveFormat,
                quality: 0.92,
                pixelRatio: 1 / scale,
                x: offset.x,
                y: offset.y,
                width: doc.canvas.width * scale,
                height: doc.canvas.height * scale,
            })

            const base =
                (asset?.asset.originalFilename ?? 'image').replace(/\.[^.]+$/, '') || 'image'
            const extension = saveFormat === 'image/jpeg' ? 'jpg' : 'png'
            const file = new File([blob], `${base}-edited.${extension}`, {
                type: blob.type || saveFormat,
                lastModified: Date.now(),
            })
            await onSave(file, await serializeSavedDocument())
        } catch {
            setError(m.media_editor_failed())
        } finally {
            setExporting(false)
        }
    }

    const isMemeStyle = selectedLayer?.kind === 'text' && selectedLayer.stroke !== null
    const canCrop = doc.background.kind === 'asset'

    function handleSizeChange(nextSize: number) {
        if (selectedLayer === null || selectedLayer.kind !== 'text') return
        if (sliderStartRef.current === null) sliderStartRef.current = doc
        const layerId = selectedLayer.id
        const rounded = Math.round(nextSize)
        setDoc(current => ({
            ...current,
            layers: current.layers.map(layer =>
                layer.id === layerId && layer.kind === 'text'
                    ? { ...layer, fontSize: rounded }
                    : layer
            ),
        }))
    }

    function handleSizeCommit() {
        if (sliderStartRef.current !== null) {
            pushHistory(sliderStartRef.current)
            sliderStartRef.current = null
            nudgeRunRef.current = null
        }
    }

    function liveTextFontFamily(face: MemeFontFamily): string {
        if (face === 'arabic') return 'var(--font-canvas-arabic)'
        if (face === 'persian') return 'var(--font-canvas-persian)'
        if (face === 'body') return 'var(--font-canvas-body)'
        if (face === 'meme') return 'var(--font-canvas-meme)'
        return 'var(--font-canvas-display)'
    }

    return (
        <Dialog
            open={open}
            onOpenChange={nextOpen => {
                if (nextOpen || !busy) onOpenChange(nextOpen)
            }}>
            <DialogContent
                size="editor"
                padding="none"
                showCloseButton
                className="flex h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden"
                onDragOver={handleCanvasDragOver}
                onDragLeave={handleCanvasDragLeave}
                onDrop={handleCanvasDrop}>
                <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-3 py-2 pe-12 max-md:pe-3">
                    <GalleryEditIcon
                        aria-hidden="true"
                        className="shrink-0 text-muted-foreground"
                    />
                    <DialogTitle className="min-w-0 max-w-56 truncate text-sm font-medium max-md:flex-1">
                        {asset !== null ? asset.asset.originalFilename : m.meme_editor_title()}
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                        {m.meme_editor_description()}
                    </DialogDescription>
                    <div className="order-last flex w-full min-w-0 items-center gap-1 overflow-x-auto md:order-none md:w-auto md:flex-1 md:gap-2 [&>*]:shrink-0">
                        {canCrop ? (
                            <>
                                <Separator orientation="vertical" className="mx-0.5 h-5" />
                                <ToggleGroup
                                    aria-label={m.media_editor_save()}
                                    className="h-8 overflow-hidden rounded-md border border-input"
                                    value={[mode]}
                                    disabled={busy}
                                    onValueChange={value => {
                                        const next = value[0]
                                        if (next === 'canvas' || next === 'crop') {
                                            if (next === 'crop') setEditingId(null)
                                            setMode(next)
                                        }
                                    }}>
                                    <ToggleGroupItem value="canvas" className="h-8 px-2.5 text-xs">
                                        <LayersMinimalisticIcon
                                            aria-hidden="true"
                                            className="size-3.5"
                                        />
                                        {m.meme_editor_title()}
                                    </ToggleGroupItem>
                                    <ToggleGroupItem value="crop" className="h-8 px-2.5 text-xs">
                                        <CropMinimalisticIcon
                                            aria-hidden="true"
                                            className="size-3.5"
                                        />
                                        {m.media_editor_aspect()}
                                    </ToggleGroupItem>
                                </ToggleGroup>
                            </>
                        ) : null}
                        {mode === 'canvas' ? (
                            <>
                                <Select
                                    value={preset}
                                    disabled={busy}
                                    onValueChange={value => {
                                        if (value) applyPreset(value as MemeCanvasPreset)
                                    }}>
                                    <SelectTrigger
                                        size="sm"
                                        className="h-8 w-36"
                                        aria-label={m.media_editor_aspect()}
                                        data-meme-preset="true">
                                        <SelectValue>
                                            {(value: string | null) => presetLabel(value)}
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectGroup>
                                            <SelectItem value="source">
                                                {m.meme_preset_source_label()}
                                            </SelectItem>
                                            <SelectItem value="square">
                                                {m.meme_preset_square_label()}
                                            </SelectItem>
                                            <SelectItem value="portrait">
                                                {m.meme_preset_portrait_label()}
                                            </SelectItem>
                                            <SelectItem value="wide">
                                                {m.meme_preset_wide_label()}
                                            </SelectItem>
                                            <SelectItem value="story">
                                                {m.meme_preset_story_label()}
                                            </SelectItem>
                                        </SelectGroup>
                                    </SelectContent>
                                </Select>
                                {doc.background.kind === 'color' ? (
                                    <MemeColorField
                                        label={m.meme_canvas_color_label()}
                                        value={doc.background.color}
                                        disabled={busy}
                                        onChange={color =>
                                            commit({ ...doc, background: { kind: 'color', color } })
                                        }
                                    />
                                ) : null}
                                <Separator orientation="vertical" className="mx-0.5 h-5" />
                                <ActionTooltip label={m.meme_zoom_out()}>
                                    <IconButton
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        label={m.meme_zoom_out()}
                                        disabled={busy}
                                        onClick={() => setZoom(Math.max(0.2, zoom / 1.25))}>
                                        <MagnifierZoomOutIcon aria-hidden="true" />
                                    </IconButton>
                                </ActionTooltip>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={m.meme_zoom_fit_label()}
                                    className="h-8 min-w-12 px-1 text-xs tabular-nums"
                                    onClick={() => {
                                        setZoom(1)
                                        setPan({ x: 0, y: 0 })
                                    }}>
                                    {Math.round(zoom * 100)}%
                                </Button>
                                <ActionTooltip label={m.meme_zoom_in()}>
                                    <IconButton
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        label={m.meme_zoom_in()}
                                        disabled={busy}
                                        onClick={() => setZoom(Math.min(6, zoom * 1.25))}>
                                        <MagnifierZoomInIcon aria-hidden="true" />
                                    </IconButton>
                                </ActionTooltip>
                                <Separator orientation="vertical" className="mx-0.5 h-5" />
                                <ActionTooltip label={m.common_undo()}>
                                    <IconButton
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        label={m.common_undo()}
                                        disabled={busy || past.length === 0}
                                        data-meme-action="undo"
                                        onClick={undo}>
                                        <UndoLeftIcon aria-hidden="true" />
                                    </IconButton>
                                </ActionTooltip>
                                <ActionTooltip label={m.meme_redo_label()}>
                                    <IconButton
                                        type="button"
                                        variant="ghost"
                                        size="icon-sm"
                                        label={m.meme_redo_label()}
                                        disabled={busy || future.length === 0}
                                        data-meme-action="redo"
                                        onClick={redo}>
                                        <RefreshIcon aria-hidden="true" />
                                    </IconButton>
                                </ActionTooltip>
                                <ActionTooltip label={m.image_layers_label()}>
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant={layersOpen ? 'secondary' : 'ghost'}
                                        aria-pressed={layersOpen}
                                        aria-label={m.image_layers_label()}
                                        className="h-8 gap-1.5 px-2 text-xs tabular-nums"
                                        onClick={() => setLayersOpen(openState => !openState)}>
                                        <LayersMinimalisticIcon
                                            aria-hidden="true"
                                            className="size-4"
                                        />
                                        <span>{doc.layers.length}</span>
                                    </Button>
                                </ActionTooltip>
                            </>
                        ) : null}
                    </div>
                    <div className="ms-auto flex items-center gap-2 max-md:me-9">
                        <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="max-md:hidden"
                            disabled={busy}
                            onClick={() => onOpenChange(false)}>
                            {m.common_cancel()}
                        </Button>
                        {mode === 'crop' ? (
                            <>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={busy}
                                    onClick={() => void applyCrop()}>
                                    <CropMinimalisticIcon aria-hidden="true" />
                                    {m.common_apply()}
                                </Button>
                                {doc.layers.length === 0 && (
                                    <Button
                                        type="button"
                                        size="sm"
                                        disabled={busy}
                                        onClick={() => void saveCropDirect()}>
                                        <GalleryEditIcon aria-hidden="true" />
                                        <span className="max-md:sr-only">
                                            {busy ? m.media_editor_saving() : m.media_editor_save()}
                                        </span>
                                        <span className="md:hidden" aria-hidden="true">
                                            {m.common_save()}
                                        </span>
                                    </Button>
                                )}
                            </>
                        ) : (
                            <div className="flex items-center">
                                <Button
                                    type="button"
                                    size="sm"
                                    disabled={busy || loadState !== 'ready'}
                                    data-meme-action="save"
                                    className="h-8 rounded-r-none"
                                    onClick={() => void save(format)}>
                                    <GalleryEditIcon aria-hidden="true" />
                                    <span className="max-md:sr-only">
                                        {busy ? m.media_editor_saving() : m.media_editor_save()}
                                    </span>
                                    <span className="md:hidden" aria-hidden="true">
                                        {m.common_save()}
                                    </span>
                                </Button>
                                <DropdownMenu>
                                    <DropdownMenuTrigger
                                        render={
                                            <Button
                                                type="button"
                                                size="sm"
                                                disabled={busy || loadState !== 'ready'}
                                                aria-label={m.meme_format()}
                                                data-meme-format-menu="true"
                                                className="h-8 rounded-l-none border-l border-primary-foreground/25 px-1.5">
                                                <AltArrowDownIcon aria-hidden="true" />
                                            </Button>
                                        }
                                    />
                                    <DropdownMenuContent align="end" className="min-w-44">
                                        <DropdownMenuItem
                                            onClick={() => {
                                                setFormat('image/png')
                                                void save('image/png')
                                            }}>
                                            <GalleryEditIcon aria-hidden="true" />
                                            {m.meme_save_png_label()}
                                        </DropdownMenuItem>
                                        <DropdownMenuItem
                                            onClick={() => {
                                                setFormat('image/jpeg')
                                                void save('image/jpeg')
                                            }}>
                                            <GalleryEditIcon aria-hidden="true" />
                                            {m.meme_save_jpeg_label()}
                                        </DropdownMenuItem>
                                    </DropdownMenuContent>
                                </DropdownMenu>
                            </div>
                        )}
                    </div>
                </div>

                {mode === 'crop' && doc.background.kind === 'asset' ? (
                    <div className="flex min-h-0 flex-1 flex-col bg-surface-canvas">
                        <Cropper
                            className="min-h-0 flex-1"
                            key={doc.background.assetId}
                            actionsRef={cropperRef}
                            src={imageUrlFor(doc.background.assetId)}
                            defaultValue={{ aspect: 'original' }}>
                            <CropperViewport className="min-h-0 flex-1 bg-surface-canvas" />
                            <div className="grid gap-3 border-t border-border/60 bg-muted px-5 py-3 sm:px-6">
                                <div className="mx-auto flex w-full max-w-md items-end gap-1">
                                    <CropperRotate className="mb-1" />
                                    <div className="flex min-w-0 flex-1 flex-col items-center">
                                        <CropperAngle />
                                        <CropperDial className="w-full flex-none" />
                                    </div>
                                    <CropperFlip className="mb-1" />
                                </div>
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <CropperAspect>
                                        <CropperAspectItem value="original">
                                            {m.media_editor_aspect_source()}
                                        </CropperAspectItem>
                                        <CropperAspectItem value="free">
                                            {m.media_editor_aspect_free()}
                                        </CropperAspectItem>
                                        <CropperAspectItem value={1}>1:1</CropperAspectItem>
                                        <CropperAspectItem value={4 / 5}>4:5</CropperAspectItem>
                                        <CropperAspectItem value={16 / 9}>16:9</CropperAspectItem>
                                    </CropperAspect>
                                    <CropperReset />
                                </div>
                            </div>
                        </Cropper>
                        {error && (
                            <Alert variant="destructive">
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        )}
                    </div>
                ) : (
                    <div className="grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)] grid-rows-[minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,1fr)_auto] md:grid-rows-1">
                        <div
                            className="flex w-14 shrink-0 flex-col items-center gap-1 border-e border-border/60 p-2"
                            data-meme-rail="true">
                            <ActionTooltip label={m.meme_add_text()}>
                                <IconButton
                                    type="button"
                                    variant="ghost"
                                    size="icon-lg"
                                    label={m.meme_add_text()}
                                    disabled={busy}
                                    data-meme-action="add-text"
                                    onClick={() => addTextLayer('plain')}>
                                    <TextFieldIcon aria-hidden="true" />
                                </IconButton>
                            </ActionTooltip>
                            <Popover open={libraryOpen} onOpenChange={setLibraryOpen}>
                                <PopoverTrigger
                                    render={
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-lg"
                                            label={m.meme_add_image()}
                                            disabled={busy}
                                            data-meme-action="add-image"
                                        />
                                    }>
                                    <GalleryAddIcon aria-hidden="true" />
                                </PopoverTrigger>
                                <PopoverContent className="w-72 p-2.5" align="start" side="right">
                                    <div className="space-y-2.5">
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            className="w-full justify-start"
                                            disabled={busy}
                                            onClick={() => {
                                                setLibraryOpen(false)
                                                imageInputRef.current?.click()
                                            }}>
                                            <UploadMinimalisticIcon aria-hidden="true" />
                                            {m.media_upload_image()}
                                        </Button>
                                        <Separator />
                                        <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                            <GalleryIcon aria-hidden="true" className="size-3.5" />
                                            {m.nav_media()}
                                        </p>
                                        {libraryLoading ? (
                                            <p className="py-4 text-center text-xs text-muted-foreground">
                                                {m.common_loading()}
                                            </p>
                                        ) : libraryAssets && libraryAssets.length > 0 ? (
                                            <div className="grid max-h-56 grid-cols-3 gap-1.5 overflow-y-auto pe-0.5">
                                                {libraryAssets.map(item => (
                                                    <button
                                                        key={item.asset.id}
                                                        type="button"
                                                        disabled={busy}
                                                        aria-label={item.asset.originalFilename}
                                                        className="aspect-square overflow-hidden rounded-md border border-border/60 bg-surface-inset transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-ring"
                                                        onClick={() =>
                                                            void addImageAssetLayer(item.asset.id)
                                                        }>
                                                        <img
                                                            src={imageUrlFor(item.asset.id)}
                                                            alt={item.asset.originalFilename}
                                                            loading="lazy"
                                                            className="size-full object-cover"
                                                        />
                                                    </button>
                                                ))}
                                            </div>
                                        ) : (
                                            <p className="py-3 text-center text-xs text-muted-foreground">
                                                {m.media_empty_title()}
                                            </p>
                                        )}
                                    </div>
                                </PopoverContent>
                            </Popover>
                            <Popover>
                                <PopoverTrigger
                                    render={
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-lg"
                                            label="Shape"
                                            disabled={busy}
                                            data-meme-action="add-shape"
                                        />
                                    }>
                                    <ShapeRectIcon />
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-1.5" align="start" side="right">
                                    <div className="flex items-center gap-1">
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            label={m.image_rectangle_label()}
                                            onClick={() => addShapeLayer('rect')}>
                                            <ShapeRectIcon />
                                        </IconButton>
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            label={m.image_circle_label()}
                                            onClick={() => addShapeLayer('circle')}>
                                            <ShapeCircleIcon />
                                        </IconButton>
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-sm"
                                            label={m.image_line_label()}
                                            onClick={() => addShapeLayer('line')}>
                                            <ShapeLineIcon />
                                        </IconButton>
                                    </div>
                                </PopoverContent>
                            </Popover>
                            <Popover>
                                <PopoverTrigger
                                    render={
                                        <IconButton
                                            type="button"
                                            variant="ghost"
                                            size="icon-lg"
                                            label={m.meme_add_emoji()}
                                            disabled={busy}
                                            data-meme-action="add-emoji"
                                        />
                                    }>
                                    <SmileCircleIcon aria-hidden="true" />
                                </PopoverTrigger>
                                <PopoverContent className="w-auto p-0" align="start" side="right">
                                    <PublicationEmojiPicker
                                        onSelect={emoji => addEmojiLayer(emoji)}
                                    />
                                </PopoverContent>
                            </Popover>
                            <input
                                ref={imageInputRef}
                                type="file"
                                accept="image/*"
                                className="sr-only"
                                aria-hidden="true"
                                tabIndex={-1}
                                onChange={event => {
                                    const file = event.target.files?.[0]
                                    event.target.value = ''
                                    if (file) void addImageLayer(file)
                                }}
                            />
                        </div>

                        <div
                            ref={node => {
                                containerRef.current = node
                                setContainerNode(node)
                            }}
                            data-meme-canvas="true"
                            className={cn(
                                'relative min-w-0 flex-1 touch-none overflow-hidden bg-surface-canvas',
                                draggingFile && 'ring-2 ring-inset ring-primary/70'
                            )}>
                            <MemeCanvas
                                document={doc}
                                viewport={viewport}
                                fit={fit}
                                zoom={zoom}
                                pan={pan}
                                exporting={exporting}
                                accentColor={accentColor}
                                imageUrlFor={imageUrlFor}
                                measureText={measureText}
                                stageRef={stageRef}
                                selectedId={selectedId}
                                editingId={editingId}
                                onSelect={setSelectedId}
                                onEditText={beginEditText}
                                onLayerCommitted={commitLayer}
                                onViewChange={next => {
                                    setZoom(next.zoom)
                                    setPan(next.pan)
                                }}
                                onSourceSize={handleSourceSize}
                            />
                            {blank &&
                            doc.background.kind === 'color' &&
                            doc.layers.length === 0 &&
                            loadState === 'ready' ? (
                                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center p-4">
                                    <div className="flex flex-col items-center gap-2 rounded-lg bg-background/70 px-5 py-4 text-center text-muted-foreground backdrop-blur-sm">
                                        <GalleryAddIcon
                                            aria-hidden="true"
                                            className="size-8 opacity-70"
                                        />
                                        <p className="max-w-56 text-sm">{m.meme_empty_hint()}</p>
                                    </div>
                                </div>
                            ) : null}
                            {editingLayer !== null ? (
                                <textarea
                                    key={editingLayer.id}
                                    data-meme-text-input="true"
                                    ref={editTextRef}
                                    dir="auto"
                                    value={draftText}
                                    placeholder={m.meme_text_placeholder()}
                                    aria-label={m.meme_text_placeholder()}
                                    className="absolute z-10 resize-none overflow-hidden rounded-sm outline-2 outline-primary"
                                    style={{
                                        left: offset.x + editingLayer.x * scale,
                                        top: offset.y + editingLayer.y * scale,
                                        width: Math.max(40, editingLayer.width * scale),
                                        minHeight: editingLayer.fontSize * scale * 1.12,
                                        fontSize: Math.max(10, editingLayer.fontSize * scale),
                                        lineHeight: 1.12,
                                        fontWeight:
                                            /(\d{3})/.exec(editingLayer.fontStyle)?.[1] ?? 400,
                                        fontStretch: editingLayer.fontStyle.includes('condensed')
                                            ? 'condensed'
                                            : undefined,
                                        textAlign: editingLayer.align,
                                        textTransform: editingLayer.uppercase
                                            ? 'uppercase'
                                            : 'none',
                                        color: editingLayer.fill,
                                        WebkitTextStroke: editingLayer.stroke
                                            ? `${Math.max(1, Math.round((editingLayer.fontSize * scale) / 24))}px ${editingLayer.stroke}`
                                            : undefined,
                                        backgroundColor:
                                            editingLayer.background ?? 'rgba(0, 0, 0, 0.25)',
                                        transform: `rotate(${editingLayer.rotation}deg)`,
                                        transformOrigin: 'top left',
                                    }}
                                    onChange={event => setDraftText(event.target.value)}
                                    onBlur={finishEditText}
                                    onKeyDown={event => {
                                        if (event.key === 'Escape') {
                                            editCancelledRef.current = true
                                            setEditingId(null)
                                        } else if (
                                            event.key === 'Enter' &&
                                            (event.metaKey || event.ctrlKey)
                                        ) {
                                            event.preventDefault()
                                            event.currentTarget.blur()
                                        }
                                        event.stopPropagation()
                                    }}
                                />
                            ) : null}
                            {loadState === 'loading' ? (
                                <div className="absolute inset-0 z-10 flex items-center justify-center text-sm text-muted-foreground">
                                    {m.common_loading()}
                                </div>
                            ) : null}
                            {loadState === 'failed' || error !== null ? (
                                <div className="absolute inset-x-0 bottom-3 z-20 flex justify-center px-3">
                                    <Alert variant="destructive" className="w-max max-w-full">
                                        <AlertDescription>
                                            {error ?? m.media_editor_unreadable()}
                                        </AlertDescription>
                                    </Alert>
                                </div>
                            ) : null}
                        </div>

                        {layersOpen || selectedLayer !== null ? (
                            <aside className="col-span-2 max-h-[30dvh] overflow-y-auto border-t border-border/60 bg-surface-raised md:col-span-1 md:max-h-none md:w-64 md:border-s md:border-t-0">
                                {selectedLayer !== null ? (
                                    <div
                                        data-meme-layer-toolbar="true"
                                        onMouseDown={event => {
                                            // Keep the live text editor focused when tweaking style controls.
                                            if (editingId !== null) event.preventDefault()
                                        }}
                                        className="flex flex-wrap items-center gap-2 border-b border-border/60 p-3">
                                        <div className="flex w-full items-center justify-between gap-2 pb-1">
                                            <span className="text-sm font-medium">
                                                {m.image_properties_label()}
                                            </span>
                                            <label className="flex items-center gap-2 text-xs text-muted-foreground">
                                                {m.image_rotation_label()}
                                                <span className="relative">
                                                    <Input
                                                        key={
                                                            selectedLayer.id +
                                                            ':' +
                                                            selectedLayer.rotation
                                                        }
                                                        className="h-8 w-20 pe-5 text-end tabular-nums"
                                                        type="number"
                                                        step="any"
                                                        disabled={busy || editingId !== null}
                                                        defaultValue={Math.round(
                                                            selectedLayer.rotation
                                                        )}
                                                        onKeyDown={event => {
                                                            if (event.key === 'Escape') {
                                                                event.stopPropagation()
                                                                event.currentTarget.value =
                                                                    event.currentTarget.defaultValue
                                                                event.currentTarget.blur()
                                                            } else if (event.key === 'Enter')
                                                                event.currentTarget.blur()
                                                        }}
                                                        onBlur={event => {
                                                            const input = event.currentTarget
                                                            const angle = input.valueAsNumber
                                                            if (
                                                                !Number.isFinite(angle) ||
                                                                angle === Number(input.defaultValue)
                                                            ) {
                                                                input.value = input.defaultValue
                                                                return
                                                            }
                                                            const height =
                                                                selectedLayer.kind === 'text'
                                                                    ? memeTextHeight(
                                                                          selectedLayer,
                                                                          resolveMemeFontStacks(),
                                                                          measureText
                                                                      )
                                                                    : selectedLayer.height
                                                            const { x, y, rotation } =
                                                                rotatePlacedBox(
                                                                    { ...selectedLayer, height },
                                                                    angle
                                                                )
                                                            input.value = String(rotation)
                                                            updateLayer(selectedLayer.id, {
                                                                x,
                                                                y,
                                                                rotation,
                                                            })
                                                        }}
                                                    />
                                                    <span
                                                        aria-hidden="true"
                                                        className="pointer-events-none absolute end-2 top-1.5">
                                                        °
                                                    </span>
                                                </span>
                                            </label>
                                        </div>
                                        <LayerProperties
                                            layer={selectedLayer}
                                            isMemeStyle={isMemeStyle}
                                            disabled={busy}
                                            onPatch={patch => updateLayer(selectedLayer.id, patch)}
                                            onApplyPreset={presetName => {
                                                if (selectedLayer.kind !== 'text') return
                                                updateLayer(
                                                    selectedLayer.id,
                                                    memeTextPreset(
                                                        selectedLayer,
                                                        presetName
                                                    ) as MemeTextLayer
                                                )
                                            }}
                                            onEditText={() => {
                                                if (selectedLayer.kind === 'text')
                                                    beginEditText(selectedLayer)
                                            }}
                                            onSizeChange={handleSizeChange}
                                            onSizeCommit={handleSizeCommit}
                                            onDuplicate={() => duplicateLayer(selectedLayer)}
                                            onMove={direction =>
                                                moveLayer(selectedLayer.id, direction)
                                            }
                                            onDelete={deleteSelected}
                                        />
                                    </div>
                                ) : null}
                                {layersOpen ? (
                                    <>
                                        <div className="flex items-center justify-between border-b border-border/60 px-3 py-2 text-xs font-medium text-muted-foreground">
                                            <span>{m.image_layers_label()}</span>
                                            <span>{doc.layers.length}</span>
                                        </div>
                                        <div className="flex-1 space-y-1 overflow-y-auto p-2">
                                            {doc.layers.length === 0 ? (
                                                <p className="py-6 text-center text-xs text-muted-foreground">
                                                    {m.meme_empty_hint()}
                                                </p>
                                            ) : (
                                                [...doc.layers].reverse().map(layer => {
                                                    const active = layer.id === selectedId
                                                    const label =
                                                        layer.kind === 'text'
                                                            ? layer.text.trim() ||
                                                              m.meme_text_placeholder()
                                                            : layer.kind === 'shape'
                                                              ? layer.shape === 'rect'
                                                                  ? m.image_rectangle_label()
                                                                  : layer.shape === 'circle'
                                                                    ? m.image_circle_label()
                                                                    : m.image_line_label()
                                                              : m.nav_media()
                                                    return (
                                                        <div
                                                            key={layer.id}
                                                            className={cn(
                                                                'flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs',
                                                                active
                                                                    ? 'bg-accent text-accent-foreground'
                                                                    : 'hover:bg-accent/50'
                                                            )}>
                                                            <button
                                                                type="button"
                                                                className="flex min-w-0 flex-1 items-center gap-1.5 text-left"
                                                                onClick={() =>
                                                                    setSelectedId(layer.id)
                                                                }>
                                                                {layer.kind === 'text' ? (
                                                                    <TextFieldIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                                                ) : layer.kind === 'shape' ? (
                                                                    <ShapeRectIcon />
                                                                ) : (
                                                                    <GalleryIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                                                )}
                                                                <span className="truncate">
                                                                    {label}
                                                                </span>
                                                            </button>
                                                            <IconButton
                                                                type="button"
                                                                variant="ghost"
                                                                size="icon-sm"
                                                                className="size-6"
                                                                label={m.common_delete()}
                                                                onClick={() => {
                                                                    commit({
                                                                        ...doc,
                                                                        layers: doc.layers.filter(
                                                                            item =>
                                                                                item.id !== layer.id
                                                                        ),
                                                                    })
                                                                    if (selectedId === layer.id)
                                                                        setSelectedId(null)
                                                                    if (editingId === layer.id)
                                                                        setEditingId(null)
                                                                }}>
                                                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                                            </IconButton>
                                                        </div>
                                                    )
                                                })
                                            )}
                                        </div>
                                    </>
                                ) : null}
                            </aside>
                        ) : null}
                    </div>
                )}
                <p className="sr-only">{m.meme_instructions()}</p>
            </DialogContent>
        </Dialog>
    )
}

const MEME_SWATCHES = [
    '#ffffff',
    '#000000',
    '#3f3f46',
    '#ef4444',
    '#f97316',
    '#eab308',
    '#22c55e',
    '#14b8a6',
    '#3b82f6',
    '#8b5cf6',
    '#ec4899',
    '#78716c',
]

function MemeColorField({
    label,
    value,
    disabled,
    onChange,
}: {
    readonly label: string
    readonly value: string
    readonly disabled: boolean
    readonly onChange: (color: string) => void
}) {
    const [openState, setOpenState] = useState(false)
    return (
        <Popover open={openState} onOpenChange={setOpenState}>
            <PopoverTrigger
                render={
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={disabled}
                        aria-label={label}
                        className="h-8 gap-2 px-2">
                        <span
                            aria-hidden="true"
                            className="size-4 shrink-0 rounded-sm border border-border/70"
                            style={{ backgroundColor: value }}
                        />
                        <span dir="ltr" className="text-xs tabular-nums">
                            {value.toUpperCase()}
                        </span>
                    </Button>
                }
            />
            <PopoverContent className="w-48 p-2" align="start">
                <div className="grid grid-cols-6 gap-1.5">
                    {MEME_SWATCHES.map(swatch => (
                        <button
                            key={swatch}
                            type="button"
                            aria-label={`${label} ${swatch.toUpperCase()}`}
                            aria-pressed={value.toLowerCase() === swatch}
                            className={cn(
                                'size-7 rounded-md border border-border/70 transition-transform hover:scale-105',
                                value.toLowerCase() === swatch &&
                                    'ring-2 ring-ring ring-offset-1 ring-offset-popover'
                            )}
                            style={{ backgroundColor: swatch }}
                            onClick={() => {
                                onChange(swatch)
                                setOpenState(false)
                            }}
                        />
                    ))}
                </div>
                <label className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                    {label}
                    <input
                        type="color"
                        value={value}
                        disabled={disabled}
                        aria-label={label}
                        className="h-7 w-9 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                        onChange={event => onChange(event.target.value)}
                    />
                </label>
            </PopoverContent>
        </Popover>
    )
}

function ShapeRectIcon() {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5">
            <rect x="2.25" y="3.25" width="11.5" height="9.5" rx="1.75" />
        </svg>
    )
}

function ShapeCircleIcon() {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5">
            <circle cx="8" cy="8" r="5.5" />
        </svg>
    )
}

function ShapeLineIcon() {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round">
            <line x1="2.5" y1="13.5" x2="13.5" y2="2.5" />
        </svg>
    )
}

function TextBandIcon() {
    return (
        <svg
            aria-hidden="true"
            viewBox="0 0 16 16"
            className="size-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.4">
            <rect
                x="2"
                y="3.5"
                width="12"
                height="9"
                rx="1.75"
                fill="currentColor"
                fillOpacity="0.18"
            />
            <path d="M5.25 6.25h5.5M8 6.25v4" strokeLinecap="round" />
        </svg>
    )
}

function LayerProperties({
    layer,
    isMemeStyle,
    disabled,
    onPatch,
    onApplyPreset,
    onEditText,
    onSizeChange,
    onSizeCommit,
    onDuplicate,
    onMove,
    onDelete,
}: {
    readonly layer: MemeLayer
    readonly isMemeStyle: boolean
    readonly disabled: boolean
    readonly onPatch: (patch: Partial<MemeTextLayer> | Partial<MemeShapeLayer>) => void
    readonly onApplyPreset: (preset: MemeTextStylePreset) => void
    readonly onEditText: () => void
    readonly onSizeChange: (size: number) => void
    readonly onSizeCommit: () => void
    readonly onDuplicate: () => void
    readonly onMove: (direction: 1 | -1) => void
    readonly onDelete: () => void
}) {
    return (
        <>
            {layer.kind === 'text' ? (
                <>
                    <ActionTooltip label={m.meme_edit_text()}>
                        <IconButton
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            label={m.meme_edit_text()}
                            disabled={disabled}
                            data-meme-edit-text="true"
                            onClick={onEditText}>
                            <TextFieldIcon aria-hidden="true" />
                        </IconButton>
                    </ActionTooltip>
                    <Separator orientation="vertical" className="h-5" />
                    <ToggleGroup
                        aria-label={m.meme_text_style_label()}
                        className="h-8 overflow-hidden rounded-md border border-input"
                        value={[isMemeStyle ? 'meme' : 'plain']}
                        disabled={disabled}
                        onValueChange={value => {
                            const next = value[0]
                            if (next === 'meme' || next === 'plain') {
                                if ((next === 'meme') !== isMemeStyle) onApplyPreset(next)
                            }
                        }}>
                        <ToggleGroupItem
                            value="meme"
                            className="h-8 px-2 text-xs"
                            data-meme-style="meme">
                            {m.meme_style_meme_label()}
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="plain"
                            className="h-8 px-2 text-xs"
                            data-meme-style="plain">
                            {m.meme_style_plain()}
                        </ToggleGroupItem>
                    </ToggleGroup>
                    <Select
                        value={layer.face}
                        disabled={disabled}
                        onValueChange={value => {
                            if (value) onPatch({ face: value as MemeFontFamily })
                        }}>
                        <SelectTrigger
                            size="sm"
                            className="h-8 w-28"
                            aria-label={m.meme_font_label()}
                            data-meme-font-select="true">
                            <SelectValue>{(value: string | null) => faceLabel(value)}</SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            <SelectGroup>
                                <SelectItem value="meme">{m.meme_font_meme_label()}</SelectItem>
                                <SelectItem value="display">{m.meme_font_display()}</SelectItem>
                                <SelectItem value="body">{m.meme_font_body()}</SelectItem>
                                <SelectItem value="arabic">{m.meme_font_arabic_label()}</SelectItem>
                                <SelectItem value="persian">
                                    {m.meme_font_persian_label()}
                                </SelectItem>
                            </SelectGroup>
                        </SelectContent>
                    </Select>
                    <span className="sr-only">{m.meme_font_size()}</span>
                    <Slider
                        value={Math.round(layer.fontSize)}
                        min={6}
                        max={512}
                        step={1}
                        disabled={disabled}
                        aria-label={m.meme_font_size()}
                        className="w-36"
                        onValueChange={value => {
                            const next = Array.isArray(value) ? value[0] : value
                            if (typeof next === 'number') onSizeChange(next)
                        }}
                        onValueCommitted={onSizeCommit}>
                        <SliderControl>
                            <SliderTrack>
                                <SliderIndicator />
                            </SliderTrack>
                            <SliderThumb />
                        </SliderControl>
                    </Slider>
                    <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
                        {Math.round(layer.fontSize)}
                    </span>
                    <MemeColorField
                        label={m.meme_text_color_label()}
                        value={layer.fill}
                        disabled={disabled}
                        onChange={color => onPatch({ fill: color })}
                    />
                    <ToggleGroup
                        aria-label={m.meme_alignment_label()}
                        className="h-8 overflow-hidden rounded-md border border-input"
                        value={[layer.align]}
                        disabled={disabled}
                        onValueChange={value => {
                            const next = value[0]
                            if (next === 'left' || next === 'center' || next === 'right') {
                                onPatch({ align: next })
                            }
                        }}>
                        <ToggleGroupItem
                            value="left"
                            className="h-8 px-2"
                            aria-label={m.meme_align_left_label()}>
                            <TextAlignLeftIcon aria-hidden="true" />
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="center"
                            className="h-8 px-2"
                            aria-label={m.meme_align_center_label()}>
                            <TextAlignCenterIcon aria-hidden="true" />
                        </ToggleGroupItem>
                        <ToggleGroupItem
                            value="right"
                            className="h-8 px-2"
                            aria-label={m.meme_align_right_label()}>
                            <TextAlignRightIcon aria-hidden="true" />
                        </ToggleGroupItem>
                    </ToggleGroup>
                    <ActionTooltip label={m.meme_uppercase_label()}>
                        <IconButton
                            type="button"
                            size="icon-sm"
                            variant={layer.uppercase ? 'secondary' : 'ghost'}
                            disabled={disabled}
                            aria-pressed={layer.uppercase}
                            label={m.meme_uppercase_label()}
                            data-meme-uppercase="true"
                            onClick={() => onPatch({ uppercase: !layer.uppercase })}>
                            <span className="text-[11px] font-semibold tracking-tight">AA</span>
                        </IconButton>
                    </ActionTooltip>
                    <ActionTooltip label={m.meme_background_band_label()}>
                        <IconButton
                            type="button"
                            size="icon-sm"
                            variant={layer.background !== null ? 'secondary' : 'ghost'}
                            disabled={disabled}
                            aria-pressed={layer.background !== null}
                            label={m.meme_background_band_label()}
                            data-meme-band="true"
                            onClick={() =>
                                onPatch({
                                    background: layer.background === null ? '#000000' : null,
                                })
                            }>
                            <TextBandIcon />
                        </IconButton>
                    </ActionTooltip>
                    {layer.background !== null ? (
                        <MemeColorField
                            label={m.meme_background_band_label()}
                            value={layer.background}
                            disabled={disabled}
                            onChange={color => onPatch({ background: color })}
                        />
                    ) : null}
                    <Separator orientation="vertical" className="h-5" />
                </>
            ) : layer.kind === 'shape' ? (
                <>
                    {layer.shape !== 'line' ? (
                        <MemeColorField
                            label={m.meme_canvas_color_label()}
                            value={layer.fill ?? '#ef4444'}
                            disabled={disabled}
                            onChange={color => onPatch({ fill: color })}
                        />
                    ) : null}
                    <MemeColorField
                        label={m.meme_text_color_label()}
                        value={layer.stroke ?? '#ffffff'}
                        disabled={disabled}
                        onChange={color => onPatch({ stroke: color })}
                    />
                    <Separator orientation="vertical" className="h-5" />
                </>
            ) : null}
            <ActionTooltip label={m.meme_layer_forward_label()}>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.meme_layer_forward_label()}
                    disabled={disabled}
                    onClick={() => onMove(1)}>
                    <LayersArrowUpIcon aria-hidden="true" />
                </IconButton>
            </ActionTooltip>
            <ActionTooltip label={m.meme_layer_backward_label()}>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.meme_layer_backward_label()}
                    disabled={disabled}
                    onClick={() => onMove(-1)}>
                    <LayersArrowDownIcon aria-hidden="true" />
                </IconButton>
            </ActionTooltip>
            <ActionTooltip label={m.meme_duplicate()}>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.meme_duplicate()}
                    disabled={disabled}
                    onClick={onDuplicate}>
                    <CopyIcon aria-hidden="true" />
                </IconButton>
            </ActionTooltip>
            <ActionTooltip label={m.common_delete()}>
                <IconButton
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    label={m.common_delete()}
                    disabled={disabled}
                    className="text-state-failed"
                    onClick={onDelete}>
                    <TrashBinMinimalisticIcon aria-hidden="true" />
                </IconButton>
            </ActionTooltip>
        </>
    )
}
