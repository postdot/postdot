import { Button } from '@postdot/ui/components/button'
import { ButtonGroup } from '@postdot/ui/components/button-group'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Textarea } from '@postdot/ui/components/textarea'
import { TooltipProvider } from '@postdot/ui/components/tooltip'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { FullScreenIcon } from '@solar-icons/react/linear/full-screen'
import { GalleryEditIcon } from '@solar-icons/react/linear/gallery-edit'
import { QuitFullScreenIcon } from '@solar-icons/react/linear/quit-full-screen'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    useId,
    type CSSProperties,
    type PointerEvent as ReactPointerEvent,
} from 'react'
import { FullScreen, useFullScreenHandle } from 'react-full-screen'

import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { api, type MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import * as m from '@/paraglide/messages.js'

import { MediaViewerThumbnails } from './media-viewer-thumbnails'
import {
    MediaViewerZoomControls,
    MediaViewerZoomableImage,
    type MediaViewerZoomControlsHandle,
    type MediaViewerZoomStatus,
} from './media-viewer-zoomable-image'
import { MEDIA_VIEWER_SHORTCUTS, useMediaViewerKeyboard } from './use-media-viewer-keyboard'

const swipeConfidenceThreshold = 10_000

const defaultZoomStatus: MediaViewerZoomStatus = {
    panEdges: {
        bottom: false,
        left: false,
        right: false,
        top: false,
    },
    scalePercent: 100,
}

function wrap(min: number, max: number, value: number): number {
    const range = max - min
    if (range <= 0) return min
    return min + ((((value - min) % range) + range) % range)
}

export interface MediaViewerProps {
    readonly assets?: readonly MediaReference[]
    readonly asset: MediaReference | null
    readonly allowDelete?: boolean
    readonly open: boolean
    readonly onAssetChange: (asset: MediaReference) => void
    readonly onOpenChange: (open: boolean) => void
    readonly descriptionEditor?: {
        readonly value: string
        readonly disabled: boolean
        readonly onChange: (value: string) => void
    }
    readonly onEdit?: (asset: MediaReference) => void
    readonly onRequestDelete?: (asset: MediaReference) => void
}

export function MediaViewer({
    assets = [],
    asset,
    allowDelete = false,
    open,
    onAssetChange,
    onOpenChange,
    descriptionEditor,
    onEdit,
    onRequestDelete,
}: MediaViewerProps) {
    useLanguage()

    const descriptionId = useId()
    const fullScreenHandle = useFullScreenHandle()
    const reduceMotion = useReducedMotion()
    const [direction, setDirection] = useState<1 | -1>(1)
    const zoomControlsRef = useRef<MediaViewerZoomControlsHandle>(null)
    const [zoomStatus, setZoomStatus] = useState<MediaViewerZoomStatus>(defaultZoomStatus)
    const gallery = useMemo(() => {
        if (asset === null) return []
        const next = assets.length > 0 ? [...assets] : [asset]
        if (!next.some(candidate => candidate.asset.id === asset.asset.id)) next.unshift(asset)
        return next
    }, [asset, assets])
    const assetIndex = Math.max(
        0,
        gallery.findIndex(candidate => candidate.asset.id === asset?.asset.id)
    )
    const currentAsset = gallery[assetIndex] ?? asset
    const hasNavigation = gallery.length > 1

    useEffect(() => {
        if (!open && fullScreenHandle.active) void fullScreenHandle.exit()
        if (!open) setDirection(1)
    }, [fullScreenHandle, open])

    useEffect(() => {
        setZoomStatus(defaultZoomStatus)
    }, [currentAsset?.asset.id])

    const handleZoomStatusChange = useCallback((status: MediaViewerZoomStatus) => {
        setZoomStatus(current => {
            if (
                current.scalePercent === status.scalePercent &&
                current.panEdges.bottom === status.panEdges.bottom &&
                current.panEdges.left === status.panEdges.left &&
                current.panEdges.right === status.panEdges.right &&
                current.panEdges.top === status.panEdges.top
            ) {
                return current
            }
            return status
        })
    }, [])

    const move = useCallback(
        (offset: -1 | 1) => {
            if (!hasNavigation) return
            const nextIndex = wrap(0, gallery.length, assetIndex + offset)
            const nextAsset = gallery[nextIndex]
            if (nextAsset === undefined) return
            setDirection(offset)
            onAssetChange(nextAsset)
        },
        [assetIndex, gallery, hasNavigation, onAssetChange]
    )

    const selectAsset = useCallback(
        (nextAsset: MediaReference) => {
            const nextIndex = gallery.findIndex(
                candidate => candidate.asset.id === nextAsset.asset.id
            )
            if (nextIndex < 0 || nextIndex === assetIndex) return
            setDirection(nextIndex > assetIndex ? 1 : -1)
            onAssetChange(nextAsset)
        },
        [assetIndex, gallery, onAssetChange]
    )

    const currentRepresentation =
        currentAsset === null ? undefined : readyRepresentation(currentAsset)
    const isImageAsset = currentRepresentation?.family === 'image'

    useMediaViewerKeyboard(open, {
        onFullscreenToggle: handleFullscreenToggle,
        onNext: hasNavigation ? () => move(1) : undefined,
        onPrevious: hasNavigation ? () => move(-1) : undefined,
        onZoomIn: isImageAsset ? () => void zoomControlsRef.current?.zoomIn() : undefined,
        onZoomOut: isImageAsset ? () => void zoomControlsRef.current?.zoomOut() : undefined,
        onZoomReset: isImageAsset ? () => void zoomControlsRef.current?.reset() : undefined,
    })

    if (currentAsset === null) return null

    const viewerAsset = currentAsset
    const representation = currentRepresentation
    const image = isImageAsset
    const position = m.media_viewer_position({
        current: formatMessageNumber(assetIndex + 1),
        total: formatMessageNumber(gallery.length),
    })
    const isZoomed = zoomStatus.scalePercent > 100

    function handleOpenChange(nextOpen: boolean) {
        if (!nextOpen && fullScreenHandle.active) void fullScreenHandle.exit()
        onOpenChange(nextOpen)
    }

    function handleFullscreenToggle() {
        void (fullScreenHandle.active ? fullScreenHandle.exit() : fullScreenHandle.enter())
    }

    function handleEdit() {
        if (fullScreenHandle.active) void fullScreenHandle.exit()
        onEdit?.(viewerAsset)
    }

    function handleDelete() {
        if (fullScreenHandle.active) void fullScreenHandle.exit()
        onRequestDelete?.(viewerAsset)
    }

    // Horizontal swipe to navigate (replaces the motion drag gesture). The
    // confidence weighting keeps a slow, short drag from changing the asset.
    const swipePointer = useRef<{
        pointerId: number
        startX: number
        lastX: number
        lastTime: number
    } | null>(null)

    function handleSwipePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        if (!hasNavigation || !image || isZoomed) return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        swipePointer.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            lastX: event.clientX,
            lastTime: event.timeStamp,
        }
        event.currentTarget.setPointerCapture(event.pointerId)
    }

    function handleSwipePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        const swipe = swipePointer.current
        if (swipe === null || swipe.pointerId !== event.pointerId) return
        swipe.lastX = event.clientX
        swipe.lastTime = event.timeStamp
    }

    function handleSwipePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
        const swipe = swipePointer.current
        if (swipe === null || swipe.pointerId !== event.pointerId) return
        swipePointer.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
    }

    function handleSwipePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
        const swipe = swipePointer.current
        if (swipe === null || swipe.pointerId !== event.pointerId) return
        swipePointer.current = null
        if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId)
        if (!hasNavigation) return
        const offset = event.clientX - swipe.startX
        const elapsed = Math.max(1, event.timeStamp - swipe.lastTime)
        const velocity = (event.clientX - swipe.lastX) / elapsed
        if (Math.abs(offset) * Math.abs(velocity) * 1000 < swipeConfidenceThreshold) return
        move(offset < 0 ? 1 : -1)
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent
                size="wide"
                padding="none"
                showCloseButton={false}
                data-media-viewer="true"
                className="flex h-[calc(100vh-1rem)] max-h-[calc(100vh-1rem)] flex-col gap-0 overflow-hidden sm:h-[min(82vh,52rem)] sm:max-h-[min(82vh,52rem)] sm:w-full">
                <TooltipProvider delay={450}>
                    <FullScreen
                        handle={fullScreenHandle}
                        className={`flex min-h-0 w-full flex-1 flex-col ${fullScreenHandle.active ? 'bg-background' : 'bg-surface-canvas'}`}>
                        <DialogHeader className="flex shrink-0 flex-row items-center gap-3 border-b border-border/60 bg-surface-inset px-4 py-3 sm:px-5">
                            <div className="min-w-0 flex-1">
                                <div className="flex min-w-0 items-baseline gap-3 pe-2">
                                    <DialogTitle className="min-w-0 truncate leading-5">
                                        {currentAsset.asset.originalFilename}
                                    </DialogTitle>
                                    {hasNavigation ? (
                                        <span className="shrink-0 text-xs text-muted-foreground">
                                            {position}
                                        </span>
                                    ) : null}
                                </div>
                                <DialogDescription className="sr-only">
                                    {m.media_viewer_description()}
                                </DialogDescription>
                            </div>
                            <div className="flex shrink-0 items-center gap-1">
                                <ButtonGroup className="h-7 rounded-md bg-surface-raised/95 p-0">
                                    {image ? (
                                        <MediaViewerZoomControls
                                            scalePercent={zoomStatus.scalePercent}
                                            onReset={() => void zoomControlsRef.current?.reset()}
                                            onZoomIn={() => void zoomControlsRef.current?.zoomIn()}
                                            onZoomOut={() =>
                                                void zoomControlsRef.current?.zoomOut()
                                            }
                                        />
                                    ) : null}

                                    <IconButton
                                        shortcut={MEDIA_VIEWER_SHORTCUTS.fullscreen}
                                        type="button"
                                        variant="secondary"
                                        size="icon-sm"
                                        label={
                                            fullScreenHandle.active
                                                ? m.media_viewer_exit_fullscreen()
                                                : m.media_viewer_fullscreen()
                                        }
                                        aria-keyshortcuts={MEDIA_VIEWER_SHORTCUTS.fullscreen}
                                        data-media-viewer-fullscreen="true"
                                        className="bg-surface-overlay text-foreground shadow-field hover:bg-surface-field"
                                        onClick={handleFullscreenToggle}>
                                        {fullScreenHandle.active ? (
                                            <QuitFullScreenIcon aria-hidden="true" />
                                        ) : (
                                            <FullScreenIcon aria-hidden="true" />
                                        )}
                                    </IconButton>
                                </ButtonGroup>

                                <IconButton
                                    shortcut="Esc"
                                    type="button"
                                    variant="secondary"
                                    size="icon-sm"
                                    label={m.common_close()}
                                    aria-keyshortcuts="Escape"
                                    data-media-viewer-close="true"
                                    className="bg-surface-overlay text-foreground shadow-field hover:bg-surface-raised"
                                    onClick={() => handleOpenChange(false)}>
                                    <CloseIcon aria-hidden="true" />
                                </IconButton>
                            </div>
                        </DialogHeader>

                        <main className="flex min-h-0 flex-1 flex-col">
                            <div
                                data-media-viewer-image-stage="true"
                                className="group/media-stage relative min-h-0 flex-1 overflow-hidden bg-background">
                                <div
                                    key={currentAsset.asset.id}
                                    data-media-viewer-slide={reduceMotion ? undefined : 'true'}
                                    style={
                                        {
                                            '--media-viewer-slide-from':
                                                direction > 0 ? '100%' : '-100%',
                                        } as CSSProperties
                                    }
                                    onPointerDown={handleSwipePointerDown}
                                    onPointerMove={handleSwipePointerMove}
                                    onPointerUp={handleSwipePointerUp}
                                    onPointerCancel={handleSwipePointerCancel}
                                    className="absolute inset-0 z-10 flex touch-pan-y items-center justify-center">
                                    {image ? (
                                        <MediaViewerZoomableImage
                                            ref={zoomControlsRef}
                                            src={api.mediaContentUrl(
                                                currentAsset.asset.projectId,
                                                currentAsset.asset.id
                                            )}
                                            alt={
                                                (descriptionEditor?.value ||
                                                    currentAsset.asset.defaultAccessibilityText) ??
                                                currentAsset.asset.originalFilename
                                            }
                                            reduceMotion={reduceMotion}
                                            onZoomStatusChange={handleZoomStatusChange}
                                        />
                                    ) : (
                                        <MediaPreview
                                            variant="original"
                                            playable
                                            projectId={currentAsset.asset.projectId}
                                            asset={currentAsset}
                                            representation={representation}
                                            className={
                                                representation?.family === 'video'
                                                    ? 'max-h-full w-full max-w-5xl rounded-md bg-black object-contain'
                                                    : 'flex size-48 items-center justify-center rounded-md bg-surface-field text-sm font-medium uppercase text-muted-foreground'
                                            }
                                        />
                                    )}
                                </div>

                                {hasNavigation ? (
                                    <>
                                        <div className="pointer-events-none absolute inset-y-0 left-3 z-20 flex items-center opacity-0 transition-opacity duration-150 group-hover/media-stage:opacity-100 group-focus-within/media-stage:opacity-100 [@media(hover:none)]:opacity-100">
                                            <IconButton
                                                shortcut={
                                                    <AltArrowLeftIcon
                                                        aria-hidden="true"
                                                        className="size-3"
                                                    />
                                                }
                                                type="button"
                                                variant="secondary"
                                                size="icon-lg"
                                                label={m.media_viewer_previous()}
                                                aria-keyshortcuts={MEDIA_VIEWER_SHORTCUTS.previous}
                                                data-media-viewer-previous="true"
                                                className="pointer-events-auto bg-surface-overlay text-foreground shadow-field hover:bg-surface-raised"
                                                onClick={() => move(-1)}>
                                                <AltArrowLeftIcon aria-hidden="true" />
                                            </IconButton>
                                        </div>
                                        <div className="pointer-events-none absolute inset-y-0 right-3 z-20 flex items-center opacity-0 transition-opacity duration-150 group-hover/media-stage:opacity-100 group-focus-within/media-stage:opacity-100 [@media(hover:none)]:opacity-100">
                                            <IconButton
                                                shortcut={
                                                    <AltArrowRightIcon
                                                        aria-hidden="true"
                                                        className="size-3"
                                                    />
                                                }
                                                type="button"
                                                variant="secondary"
                                                size="icon-lg"
                                                label={m.media_viewer_next()}
                                                aria-keyshortcuts={MEDIA_VIEWER_SHORTCUTS.next}
                                                data-media-viewer-next="true"
                                                className="pointer-events-auto bg-surface-overlay text-foreground shadow-field hover:bg-surface-raised"
                                                onClick={() => move(1)}>
                                                <AltArrowRightIcon aria-hidden="true" />
                                            </IconButton>
                                        </div>
                                    </>
                                ) : null}
                            </div>
                            {hasNavigation ? (
                                <MediaViewerThumbnails
                                    assets={gallery}
                                    activeIndex={assetIndex}
                                    onAssetChange={selectAsset}
                                />
                            ) : null}
                        </main>

                        {descriptionEditor !== undefined ? (
                            <Field className="shrink-0 gap-2 bg-surface-canvas px-4 py-3 sm:px-5">
                                <FieldLabel htmlFor={descriptionId}>
                                    {m.media_accessibility_text()}
                                </FieldLabel>
                                <Textarea
                                    id={descriptionId}
                                    value={descriptionEditor.value}
                                    onChange={event =>
                                        descriptionEditor.onChange(event.target.value)
                                    }
                                    disabled={descriptionEditor.disabled}
                                    placeholder={m.media_accessibility_placeholder()}
                                    maxLength={10000}
                                    rows={2}
                                    className="min-h-16 max-h-32 resize-none"
                                />
                            </Field>
                        ) : null}

                        {allowDelete || (image && onEdit !== undefined) ? (
                            <footer className="flex shrink-0 justify-end gap-1 border-t border-border/60 bg-muted px-4 py-3 sm:px-5">
                                {allowDelete ? (
                                    <Button
                                        type="button"
                                        variant="destructive"
                                        data-media-viewer-delete="true"
                                        onClick={handleDelete}>
                                        <TrashBinMinimalisticIcon aria-hidden="true" />
                                        {m.media_delete_confirm()}
                                    </Button>
                                ) : null}
                                {image && onEdit !== undefined ? (
                                    <Button
                                        type="button"
                                        variant="default"
                                        data-media-viewer-edit="true"
                                        onClick={handleEdit}>
                                        <GalleryEditIcon aria-hidden="true" />
                                        {m.media_edit_image()}
                                    </Button>
                                ) : null}
                            </footer>
                        ) : null}
                    </FullScreen>
                </TooltipProvider>
            </DialogContent>
        </Dialog>
    )
}
