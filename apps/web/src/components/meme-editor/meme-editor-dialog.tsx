import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { inputClassName } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { cn } from '@postdot/ui/lib/utils'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
import { GalleryEditIcon } from '@solar-icons/react/linear/gallery-edit'
import { LayersArrowDownIcon } from '@solar-icons/react/linear/layers-arrow-down'
import { LayersArrowUpIcon } from '@solar-icons/react/linear/layers-arrow-up'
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
import type Konva from 'konva'
import { useCallback, useEffect, useRef, useState } from 'react'

import { ActionTooltip } from '@/components/action-tooltip'
import PublicationEmojiPicker from '@/components/publication-emoji-picker'
import { api, type MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import { MemeCanvas } from './meme-canvas'
import {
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
    type MemeTextAlign,
    type MemeTextLayer,
    type MemeTextStylePreset,
} from './meme-model'

export interface MemeEditorDialogProps {
    readonly asset: MediaReference | null
    readonly blank: boolean
    readonly open: boolean
    readonly saving: boolean
    readonly projectId: string
    readonly onOpenChange: (open: boolean) => void
    readonly onSave: (file: File, editorState: string) => Promise<void>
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
    const { asset, blank, open, saving, projectId, onOpenChange, onSave, onUploadImage } = props
    useLanguage()
    const containerRef = useRef<HTMLDivElement>(null)
    const stageRef = useRef<Konva.Stage | null>(null)
    const imageInputRef = useRef<HTMLInputElement>(null)
    const measureContextRef = useRef<CanvasRenderingContext2D | null>(null)
    const nudgeRunRef = useRef<string | null>(null)
    const resizedForSourceRef = useRef(false)
    const editCancelledRef = useRef(false)

    const savedDocument = (() => {
        if (blank || asset === null || !asset.asset.editorState) return null
        try {
            return parseMemeDocument(JSON.parse(asset.asset.editorState))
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
    const [error, setError] = useState<string | null>(null)
    const [accentColor, setAccentColor] = useState('#2563eb')
    const [loadState, setLoadState] = useState<LoadState>(() =>
        blank || startsFromSaved ? 'ready' : 'loading'
    )
    // Radix mounts the dialog content after this component first renders, so the
    // measured node arrives through a callback ref rather than an effect read.
    const [containerNode, setContainerNode] = useState<HTMLDivElement | null>(null)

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

    const imageUrlFor = useCallback(
        (assetId: string) => api.mediaContentUrl(projectId, assetId),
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
            node.style.fontFamily =
                editingLayer.face === 'arabic'
                    ? 'var(--font-canvas-arabic)'
                    : editingLayer.face === 'persian'
                      ? 'var(--font-canvas-persian)'
                      : editingLayer.face === 'body'
                        ? 'var(--font-canvas-body)'
                        : 'var(--font-canvas-display)'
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
        patch: Partial<MemeTextLayer> | Partial<MemeImageLayer>,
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

    function updateLayer(layerId: string, patch: Partial<MemeTextLayer> | Partial<MemeImageLayer>) {
        commit({
            ...doc,
            layers: doc.layers.map(layer =>
                layer.id === layerId ? ({ ...layer, ...patch } as MemeLayer) : layer
            ),
        })
    }

    function undo() {
        const previous = past[past.length - 1]
        if (previous === undefined) return
        setPast(past.slice(0, -1))
        setFuture([...future, doc])
        nudgeRunRef.current = null
        setDoc(previous)
        setEditingId(null)
    }

    function redo() {
        const next = future[future.length - 1]
        if (next === undefined) return
        setFuture(future.slice(0, -1))
        setPast([...past, doc])
        nudgeRunRef.current = null
        setDoc(next)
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

    async function addImageLayer(file: File) {
        setAddingImage(true)
        setError(null)
        try {
            const uploaded = await onUploadImage(file)
            const size = await loadImageSize(imageUrlFor(uploaded.asset.id))
            const width = Math.round(doc.canvas.width * 0.45)
            const height = Math.round((width * size.height) / Math.max(1, size.width))
            const layer: MemeImageLayer = {
                id: crypto.randomUUID(),
                kind: 'image',
                assetId: uploaded.asset.id,
                x: Math.round((doc.canvas.width - width) / 2),
                y: Math.round((doc.canvas.height - height) / 2),
                width,
                height,
                rotation: 0,
            }
            commit({ ...doc, layers: [...doc.layers, layer] })
            setSelectedId(layer.id)
        } catch {
            setError(m.media_editor_failed())
        } finally {
            setAddingImage(false)
        }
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

    function applyPreset(nextPreset: MemeCanvasPreset) {
        if (nextPreset === preset) return
        const target = memeExportSize(nextPreset, nextPreset === 'source' ? sourceSize : null)
        const sx = target.width / doc.canvas.width
        const sy = target.height / doc.canvas.height
        const layers = doc.layers.map(layer =>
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
            if (editingId !== null) return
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
    }, [open, editingId, selectedId, doc, past, future])

    async function save() {
        const stage = stageRef.current
        if (stage === null || exporting || saving) return
        setError(null)
        setExporting(true)
        try {
            await document.fonts.ready
            await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
            const dataUrl = stage.toDataURL({
                mimeType: format,
                quality: 0.92,
                pixelRatio: 1 / scale,
                x: offset.x,
                y: offset.y,
                width: doc.canvas.width * scale,
                height: doc.canvas.height * scale,
            })
            const blob = await (await fetch(dataUrl)).blob()
            const base = (asset?.asset.originalFilename ?? 'meme').replace(/\.[^.]+$/, '') || 'meme'
            const extension = format === 'image/jpeg' ? 'jpg' : 'png'
            const file = new File([blob], `${base}-meme.${extension}`, {
                type: blob.type || format,
                lastModified: Date.now(),
            })
            await onSave(file, serializeMemeDocument(doc))
        } catch {
            setError(m.media_editor_failed())
        } finally {
            setExporting(false)
        }
    }

    const busy = saving || exporting || addingImage
    const isMemeStyle = selectedLayer?.kind === 'text' && selectedLayer.stroke !== null

    return (
        <Dialog
            open={open}
            onOpenChange={nextOpen => {
                if (nextOpen || !busy) onOpenChange(nextOpen)
            }}>
            <DialogContent
                size="form"
                padding="none"
                showCloseButton
                className="max-h-[calc(100vh-2rem)] gap-0 overflow-y-auto">
                <DialogHeader className="border-b border-border/60 px-5 py-4 sm:px-6">
                    <DialogTitle className="flex min-w-0 items-center gap-2">
                        <TextFieldIcon aria-hidden="true" className="shrink-0" />
                        <span className="truncate">
                            {asset !== null ? asset.asset.originalFilename : m.meme_editor_title()}
                        </span>
                    </DialogTitle>
                    <DialogDescription className="sr-only">
                        {m.meme_editor_description()}
                    </DialogDescription>
                </DialogHeader>

                <div
                    ref={node => {
                        containerRef.current = node
                        setContainerNode(node)
                    }}
                    data-meme-canvas="true"
                    className="relative h-[min(44vh,26rem)] min-h-64 w-full touch-none overflow-hidden bg-surface-canvas">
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
                        onSelect={setSelectedId}
                        onEditText={beginEditText}
                        onLayerCommitted={commitLayer}
                        onViewChange={next => {
                            setZoom(next.zoom)
                            setPan(next.pan)
                        }}
                        onSourceSize={handleSourceSize}
                    />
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
                                fontWeight: /(\d{3})/.exec(editingLayer.fontStyle)?.[1] ?? 400,
                                fontStretch: editingLayer.fontStyle.includes('condensed')
                                    ? 'condensed'
                                    : undefined,
                                textAlign: editingLayer.align,
                                color: editingLayer.fill,
                                backgroundColor: editingLayer.background ?? 'rgba(0, 0, 0, 0.35)',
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
                </div>
                <p className="sr-only">{m.meme_instructions()}</p>

                <div
                    className="grid gap-3 border-t border-border/60 bg-muted px-5 pt-3 pb-4 sm:px-6"
                    data-meme-controls="true">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            data-meme-action="add-text"
                            onClick={() => addTextLayer('meme')}>
                            <TextFieldIcon aria-hidden="true" />
                            {m.meme_add_text()}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            data-meme-action="add-image"
                            onClick={() => imageInputRef.current?.click()}>
                            <GalleryAddIcon aria-hidden="true" />
                            {m.meme_add_image()}
                        </Button>
                        <Popover>
                            <PopoverTrigger
                                render={
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="outline"
                                        disabled={busy}
                                        data-meme-action="add-emoji"
                                    />
                                }>
                                <SmileCircleIcon aria-hidden="true" />
                                {m.meme_add_emoji()}
                            </PopoverTrigger>
                            <PopoverContent className="w-auto p-0" align="start">
                                <PublicationEmojiPicker onSelect={emoji => addEmojiLayer(emoji)} />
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
                        <ActionTooltip label={m.common_undo()}>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy || past.length === 0}
                                data-meme-action="undo"
                                aria-label={m.common_undo()}
                                className="size-9 p-0"
                                onClick={undo}>
                                <UndoLeftIcon aria-hidden="true" />
                            </Button>
                        </ActionTooltip>
                        <ActionTooltip label={m.meme_redo_label()}>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy || future.length === 0}
                                data-meme-action="redo"
                                aria-label={m.meme_redo_label()}
                                className="size-9 p-0"
                                onClick={redo}>
                                <RefreshIcon aria-hidden="true" />
                            </Button>
                        </ActionTooltip>
                        <div className="ms-auto flex flex-wrap items-center gap-1.5">
                            {doc.background.kind === 'color' ? (
                                <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                                    {m.meme_canvas_color_label()}
                                    <input
                                        type="color"
                                        disabled={busy}
                                        data-meme-canvas-color="true"
                                        aria-label={m.meme_canvas_color_label()}
                                        className="h-8 w-9 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                                        value={doc.background.color}
                                        onChange={event =>
                                            commit({
                                                ...doc,
                                                background: {
                                                    kind: 'color',
                                                    color: event.target.value,
                                                },
                                            })
                                        }
                                    />
                                </label>
                            ) : null}
                            <select
                                aria-label={m.media_editor_aspect()}
                                data-meme-preset="true"
                                disabled={busy}
                                className={cn(inputClassName, 'h-9 w-auto')}
                                value={preset}
                                onChange={event =>
                                    applyPreset(event.target.value as MemeCanvasPreset)
                                }>
                                <option value="source">{m.meme_preset_source_label()}</option>
                                <option value="square">{m.meme_preset_square_label()}</option>
                                <option value="portrait">{m.meme_preset_portrait_label()}</option>
                                <option value="wide">{m.meme_preset_wide_label()}</option>
                                <option value="story">{m.meme_preset_story_label()}</option>
                            </select>
                            <ActionTooltip label={m.meme_zoom_out()}>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={m.meme_zoom_out()}
                                    className="size-9 p-0"
                                    onClick={() => setZoom(Math.max(0.2, zoom / 1.25))}>
                                    <MagnifierZoomOutIcon aria-hidden="true" />
                                </Button>
                            </ActionTooltip>
                            <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                aria-label={m.meme_zoom_fit_label()}
                                className="min-w-14 px-1 text-xs tabular-nums"
                                onClick={() => {
                                    setZoom(1)
                                    setPan({ x: 0, y: 0 })
                                }}>
                                {Math.round(zoom * 100)}%
                            </Button>
                            <ActionTooltip label={m.meme_zoom_in()}>
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={busy}
                                    aria-label={m.meme_zoom_in()}
                                    className="size-9 p-0"
                                    onClick={() => setZoom(Math.min(6, zoom * 1.25))}>
                                    <MagnifierZoomInIcon aria-hidden="true" />
                                </Button>
                            </ActionTooltip>
                            <select
                                aria-label={m.meme_format()}
                                data-meme-format="true"
                                disabled={busy}
                                className={cn(inputClassName, 'h-9 w-auto')}
                                value={format}
                                onChange={event =>
                                    setFormat(event.target.value as 'image/png' | 'image/jpeg')
                                }>
                                <option value="image/png">{m.meme_format_png_label()}</option>
                                <option value="image/jpeg">{m.meme_format_jpeg_label()}</option>
                            </select>
                        </div>
                    </div>

                    {selectedLayer !== null ? (
                        <LayerToolbar
                            layer={selectedLayer}
                            isMemeStyle={isMemeStyle}
                            disabled={busy}
                            onPatch={patch => updateLayer(selectedLayer.id, patch)}
                            onApplyPreset={presetName => {
                                if (selectedLayer.kind !== 'text') return
                                updateLayer(
                                    selectedLayer.id,
                                    memeTextPreset(selectedLayer, presetName) as MemeTextLayer
                                )
                            }}
                            onEditText={() => {
                                if (selectedLayer.kind === 'text') beginEditText(selectedLayer)
                            }}
                            onDuplicate={() => duplicateLayer(selectedLayer)}
                            onMove={direction => moveLayer(selectedLayer.id, direction)}
                            onDelete={deleteSelected}
                        />
                    ) : null}

                    {loadState === 'failed' ? (
                        <Alert variant="destructive">
                            <AlertDescription>{m.media_editor_unreadable()}</AlertDescription>
                        </Alert>
                    ) : null}
                    {error !== null ? (
                        <Alert variant="destructive">
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                    <div className="flex flex-col-reverse justify-end gap-2 sm:flex-row">
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={busy}
                            onClick={() => onOpenChange(false)}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            type="button"
                            disabled={busy || loadState !== 'ready'}
                            data-meme-action="save"
                            onClick={() => void save()}>
                            <GalleryEditIcon aria-hidden="true" />
                            {busy ? m.media_editor_saving() : m.media_editor_save()}
                        </Button>
                    </div>
                </div>
            </DialogContent>
        </Dialog>
    )
}

function LayerToolbar({
    layer,
    isMemeStyle,
    disabled,
    onPatch,
    onApplyPreset,
    onEditText,
    onDuplicate,
    onMove,
    onDelete,
}: {
    readonly layer: MemeLayer
    readonly isMemeStyle: boolean
    readonly disabled: boolean
    readonly onPatch: (patch: Partial<MemeTextLayer>) => void
    readonly onApplyPreset: (preset: MemeTextStylePreset) => void
    readonly onEditText: () => void
    readonly onDuplicate: () => void
    readonly onMove: (direction: 1 | -1) => void
    readonly onDelete: () => void
}) {
    const iconButton = 'size-9 p-0'
    return (
        <div className="flex flex-wrap items-center gap-1.5" data-meme-layer-toolbar="true">
            {layer.kind === 'text' ? (
                <>
                    <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={disabled}
                        data-meme-edit-text="true"
                        onClick={onEditText}>
                        <TextFieldIcon aria-hidden="true" />
                        {m.meme_edit_text()}
                    </Button>
                    <div
                        className="flex overflow-hidden rounded-md border border-input"
                        role="group"
                        aria-label={m.meme_text_style_label()}>
                        <Button
                            type="button"
                            size="sm"
                            variant={isMemeStyle ? 'secondary' : 'ghost'}
                            disabled={disabled}
                            aria-pressed={isMemeStyle}
                            data-meme-style="meme"
                            className="rounded-none"
                            onClick={() => onApplyPreset('meme')}>
                            {m.meme_style_meme_label()}
                        </Button>
                        <Button
                            type="button"
                            size="sm"
                            variant={isMemeStyle ? 'ghost' : 'secondary'}
                            disabled={disabled}
                            aria-pressed={!isMemeStyle}
                            data-meme-style="plain"
                            className="rounded-none"
                            onClick={() => onApplyPreset('plain')}>
                            {m.meme_style_plain()}
                        </Button>
                    </div>
                    <select
                        aria-label={m.meme_font_label()}
                        disabled={disabled}
                        className={cn(inputClassName, 'h-9 w-auto')}
                        value={layer.face}
                        onChange={event => onPatch({ face: event.target.value as MemeFontFamily })}>
                        <option value="display">{m.meme_font_display()}</option>
                        <option value="body">{m.meme_font_body()}</option>
                        <option value="arabic">{m.meme_font_arabic_label()}</option>
                        <option value="persian">{m.meme_font_persian_label()}</option>
                    </select>
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="sr-only">{m.meme_font_size()}</span>
                        <input
                            type="number"
                            min={6}
                            max={512}
                            disabled={disabled}
                            aria-label={m.meme_font_size()}
                            data-meme-font-size="true"
                            className={cn(inputClassName, 'h-9 w-16')}
                            value={layer.fontSize}
                            onChange={event => {
                                const next = Number(event.target.value)
                                if (Number.isFinite(next))
                                    onPatch({ fontSize: Math.min(512, Math.max(6, next)) })
                            }}
                        />
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span className="sr-only">{m.meme_text_color_label()}</span>
                        <input
                            type="color"
                            disabled={disabled}
                            aria-label={m.meme_text_color_label()}
                            className="h-8 w-9 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                            value={layer.fill}
                            onChange={event => onPatch({ fill: event.target.value })}
                        />
                    </label>
                    <div
                        className="flex overflow-hidden rounded-md border border-input"
                        role="group"
                        aria-label={m.meme_alignment_label()}>
                        {(
                            [
                                ['left', TextAlignLeftIcon, m.meme_align_left_label()],
                                ['center', TextAlignCenterIcon, m.meme_align_center_label()],
                                ['right', TextAlignRightIcon, m.meme_align_right_label()],
                            ] as const
                        ).map(([align, Icon, label]) => (
                            <Button
                                key={align}
                                type="button"
                                size="sm"
                                variant={layer.align === align ? 'secondary' : 'ghost'}
                                disabled={disabled}
                                aria-pressed={layer.align === align}
                                aria-label={label}
                                data-meme-align={align}
                                className={`${iconButton} rounded-none`}
                                onClick={() => onPatch({ align: align as MemeTextAlign })}>
                                <Icon aria-hidden="true" />
                            </Button>
                        ))}
                    </div>
                    <Button
                        type="button"
                        size="sm"
                        variant={layer.uppercase ? 'secondary' : 'outline'}
                        disabled={disabled}
                        aria-pressed={layer.uppercase}
                        data-meme-uppercase="true"
                        onClick={() => onPatch({ uppercase: !layer.uppercase })}>
                        {m.meme_uppercase_label()}
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        variant={layer.background !== null ? 'secondary' : 'outline'}
                        disabled={disabled}
                        aria-pressed={layer.background !== null}
                        data-meme-band="true"
                        onClick={() =>
                            onPatch({ background: layer.background === null ? '#000000' : null })
                        }>
                        {m.meme_background_band_label()}
                    </Button>
                    {layer.background !== null ? (
                        <input
                            type="color"
                            disabled={disabled}
                            aria-label={m.meme_background_band_label()}
                            className="h-8 w-9 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
                            value={layer.background}
                            onChange={event => onPatch({ background: event.target.value })}
                        />
                    ) : null}
                </>
            ) : null}
            <div className="ms-auto flex items-center gap-1.5">
                <ActionTooltip label={m.meme_layer_forward_label()}>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={m.meme_layer_forward_label()}
                        className={iconButton}
                        onClick={() => onMove(1)}>
                        <LayersArrowUpIcon aria-hidden="true" />
                    </Button>
                </ActionTooltip>
                <ActionTooltip label={m.meme_layer_backward_label()}>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={m.meme_layer_backward_label()}
                        className={iconButton}
                        onClick={() => onMove(-1)}>
                        <LayersArrowDownIcon aria-hidden="true" />
                    </Button>
                </ActionTooltip>
                <ActionTooltip label={m.meme_duplicate()}>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={m.meme_duplicate()}
                        className={iconButton}
                        onClick={onDuplicate}>
                        <CopyIcon aria-hidden="true" />
                    </Button>
                </ActionTooltip>
                <ActionTooltip label={m.common_delete()}>
                    <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        disabled={disabled}
                        aria-label={m.common_delete()}
                        className={`${iconButton} text-destructive`}
                        onClick={onDelete}>
                        <TrashBinMinimalisticIcon aria-hidden="true" />
                    </Button>
                </ActionTooltip>
            </div>
        </div>
    )
}
