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
    useLayoutEffect,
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

import {
    lockGestureAxis,
    gestureVelocity,
    peekScale,
    remainingSlideDurationMs,
    resolveHorizontalSwipe,
    resolveVerticalDismiss,
    rubberBandOffset,
    settleDurationMs,
    verticalDismissScale,
    clampProgress,
    MEDIA_VIEWER_SLIDE_DURATION_MS,
    type GestureAxis,
    type GestureSample,
} from './media-viewer-gesture'
import { MediaViewerThumbnails } from './media-viewer-thumbnails'
import {
    MediaViewerZoomControls,
    MediaViewerZoomableImage,
    type MediaViewerZoomControlsHandle,
    type MediaViewerZoomStatus,
} from './media-viewer-zoomable-image'
import { MEDIA_VIEWER_SHORTCUTS, useMediaViewerKeyboard } from './use-media-viewer-keyboard'

interface ExitSlide {
    readonly asset: MediaReference
    readonly direction: 1 | -1
    readonly fromTransform: string | null
    readonly durationMs: number | null
    readonly key: number
}

interface ViewerDrag {
    readonly pointerId: number
    readonly startX: number
    readonly startY: number
    readonly pointerType: string
    readonly stageWidth: number
    readonly stageHeight: number
    readonly grabOffsetX: number
    readonly canSwipeHorizontal: boolean
    axis: GestureAxis | null
    readonly samples: GestureSample[]
    peekDirection: 1 | -1 | null
    peekTransform: string | null
    effectiveX: number
    lastOffsetX: number
    lastOffsetY: number
}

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

    // The outgoing slide stays mounted behind the incoming one so navigation
    // animates both ways, as the motion version did. Tracking the change
    // during render keeps the exit in the same commit as the new slide: the
    // dragged image never flashes the empty stage for a frame.
    const stageRef = useRef<HTMLDivElement>(null)
    const slideRef = useRef<HTMLDivElement>(null)
    const peekRef = useRef<HTMLDivElement>(null)
    const exitRef = useRef<HTMLDivElement>(null)
    const dragRef = useRef<ViewerDrag | null>(null)
    const lastCommittedAssetRef = useRef<MediaReference | null>(null)
    // Set only by a drag release, read once by the entering slide, and
    // cleared by the next button or keyboard navigation. A ref (not state)
    // so clearing it can never restyle a slide that is already animating.
    const pendingEnterRef = useRef<{
        readonly forId: string
        readonly fromVar: string
        readonly durationMs: number
    } | null>(null)
    const pendingExitRef = useRef<{
        readonly fromTransform: string
        readonly durationMs: number
    } | null>(null)
    const exitKeyRef = useRef(0)
    const [dragPeek, setDragPeek] = useState<{
        readonly asset: MediaReference
        readonly direction: 1 | -1
    } | null>(null)
    const [exitState, setExitState] = useState<{
        readonly currentId: string | null
        readonly exit: ExitSlide | null
    }>({ currentId: null, exit: null })
    const currentId = currentAsset?.asset.id ?? null
    if (exitState.currentId !== currentId) {
        const previous = lastCommittedAssetRef.current
        const pendingExit = pendingExitRef.current
        pendingExitRef.current = null
        exitKeyRef.current += 1
        setExitState({
            currentId,
            exit:
                previous !== null && previous.asset.id !== currentId
                    ? {
                          asset: previous,
                          direction,
                          fromTransform: pendingExit?.fromTransform ?? null,
                          durationMs: pendingExit?.durationMs ?? null,
                          key: exitKeyRef.current,
                      }
                    : null,
        })
    }
    const exiting =
        exitState.exit !== null && exitState.exit.asset.asset.id !== currentId
            ? exitState.exit
            : null
    const enterOverride =
        pendingEnterRef.current?.forId === currentId ? pendingEnterRef.current : null

    useEffect(() => {
        lastCommittedAssetRef.current = currentAsset
    }, [currentAsset])

    const clearExit = useCallback((key: number) => {
        setExitState(current => (current.exit?.key === key ? { ...current, exit: null } : current))
    }, [])

    useLayoutEffect(() => {
        if (exiting === null) return
        const element = exitRef.current
        const key = exiting.key
        if (element === null || reduceMotion || typeof element.animate !== 'function') {
            clearExit(key)
            return
        }
        const from = exiting.fromTransform ?? 'translate3d(0, 0, 0) scale(1)'
        const to =
            exiting.direction > 0
                ? 'translate3d(-100%, 0, 0) scale(0.96)'
                : 'translate3d(100%, 0, 0) scale(0.96)'
        const durationMs = exiting.durationMs ?? MEDIA_VIEWER_SLIDE_DURATION_MS
        const animation = element.animate(
            [
                { transform: from, opacity: 1 },
                { transform: to, opacity: 0 },
            ],
            {
                duration: durationMs,
                easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)',
                fill: 'forwards',
            }
        )
        animation.onfinish = () => clearExit(key)
        const fallback = window.setTimeout(() => clearExit(key), durationMs + 120)
        return () => {
            window.clearTimeout(fallback)
            animation.cancel()
        }
    }, [clearExit, exiting, reduceMotion])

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

    // Button and keyboard navigation clears any drag-release override, so a
    // later return to the same asset animates the full travel again. A drag
    // release calls move() directly after setting the override.
    const navigate = useCallback(
        (offset: -1 | 1) => {
            pendingEnterRef.current = null
            pendingExitRef.current = null
            move(offset)
        },
        [move]
    )

    const selectAsset = useCallback(
        (nextAsset: MediaReference) => {
            const nextIndex = gallery.findIndex(
                candidate => candidate.asset.id === nextAsset.asset.id
            )
            if (nextIndex < 0 || nextIndex === assetIndex) return
            pendingEnterRef.current = null
            pendingExitRef.current = null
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
        onNext: hasNavigation ? () => navigate(1) : undefined,
        onPrevious: hasNavigation ? () => navigate(-1) : undefined,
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

    // Pointer drags replace the motion drag gesture. The image follows the
    // pointer directly (DOM transforms, no re-render per move), the neighbour
    // peeks in from its side, a short drag springs back, and a downward touch
    // drag dismisses. Decisions live in media-viewer-gesture.ts.
    function neighborFor(direction: 1 | -1): MediaReference | null {
        const index = direction > 0 ? assetIndex + 1 : assetIndex - 1
        return index >= 0 && index < gallery.length ? (gallery[index] ?? null) : null
    }

    function capturedTranslateX(element: HTMLElement): number {
        const match = /matrix\(([^)]+)\)/.exec(window.getComputedStyle(element).transform)
        if (match === null) return 0
        return Number.parseFloat(match[1]!.split(',')[4] ?? '0') || 0
    }

    function animateSlide(
        element: HTMLElement | null,
        keyframes: Keyframe[],
        durationMs: number,
        onDone: () => void
    ) {
        if (element === null || reduceMotion || typeof element.animate !== 'function') {
            onDone()
            return
        }
        let called = false
        const done = () => {
            if (called) return
            called = true
            onDone()
        }
        const animation = element.animate(keyframes, {
            duration: durationMs,
            easing: 'cubic-bezier(0.165, 0.84, 0.44, 1)',
            fill: 'forwards',
        })
        animation.onfinish = done
        window.setTimeout(done, durationMs + 120)
    }

    function clearSlideStyles(slide: HTMLElement) {
        // Cancel the settle animation instead of letting its fill-forwards
        // frame override later inline transforms. The CSS animation property
        // is deliberately left alone: the grab set it to none, and restoring
        // it would restart the entrance on a slide that is already mounted,
        // flinging it offscreen until it slides back in.
        slide.getAnimations().forEach(animation => animation.cancel())
        slide.style.transform = ''
        slide.style.opacity = ''
        slide.style.willChange = ''
    }

    function springBack(slide: HTMLElement, drag: ViewerDrag) {
        const progress =
            drag.axis === 'vertical'
                ? clampProgress(Math.abs(drag.lastOffsetY) / drag.stageHeight)
                : clampProgress(Math.abs(drag.effectiveX) / drag.stageWidth)
        const durationMs = settleDurationMs(progress)
        const peek = peekRef.current
        const peekDirection = drag.peekDirection
        const cleanup = () => {
            // A new grab supersedes this settle; its callbacks must not clear it.
            if (dragRef.current !== null && dragRef.current !== drag) return
            clearSlideStyles(slide)
            setDragPeek(null)
        }
        if (reduceMotion) {
            cleanup()
            return
        }
        let pending = peek === null ? 1 : 2
        const step = () => {
            pending -= 1
            if (pending <= 0) cleanup()
        }
        animateSlide(
            slide,
            [
                {
                    transform: slide.style.transform || 'translate3d(0, 0, 0)',
                    opacity: slide.style.opacity || 1,
                },
                { transform: 'translate3d(0, 0, 0)', opacity: 1 },
            ],
            durationMs,
            step
        )
        if (peek !== null) {
            const offscreen =
                peekDirection === -1
                    ? 'translate3d(-100%, 0, 0) scale(0.96)'
                    : 'translate3d(100%, 0, 0) scale(0.96)'
            animateSlide(
                peek,
                [{ transform: peek.style.transform }, { transform: offscreen }],
                durationMs,
                step
            )
        }
    }

    function handleSwipePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        if (isZoomed || dragRef.current !== null) return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        const target = event.target
        if (
            target instanceof HTMLElement &&
            target.closest('button, a, input, textarea, select, video') !== null
        ) {
            return
        }
        const slide = event.currentTarget
        // Grabbing mid-entrance keeps the visual offset instead of jumping.
        const grabOffsetX = capturedTranslateX(slide)
        slide.getAnimations().forEach(animation => animation.cancel())
        slide.style.animation = 'none'
        if (grabOffsetX !== 0) slide.style.transform = `translate3d(${grabOffsetX}px, 0, 0)`
        const stageRect = stageRef.current?.getBoundingClientRect()
        const slideRect = slide.getBoundingClientRect()
        dragRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            pointerType: event.pointerType,
            stageWidth: stageRect?.width ?? slideRect.width,
            stageHeight: stageRect?.height ?? slideRect.height,
            grabOffsetX,
            canSwipeHorizontal: image && !isZoomed,
            axis: null,
            samples: [{ x: event.clientX, y: event.clientY, t: event.timeStamp }],
            peekDirection: null,
            peekTransform: null,
            effectiveX: grabOffsetX,
            lastOffsetX: grabOffsetX,
            lastOffsetY: 0,
        }
    }

    function handleSwipePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== event.pointerId) return
        drag.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp })
        if (drag.samples.length > 12) drag.samples.shift()
        const travelX = drag.grabOffsetX + (event.clientX - drag.startX)
        const travelY = event.clientY - drag.startY
        const slide = event.currentTarget

        if (drag.axis === null) {
            const locked = lockGestureAxis(travelX, travelY)
            if (locked === null) return
            if (locked === 'horizontal' && !drag.canSwipeHorizontal) return
            drag.axis = locked
            try {
                slide.setPointerCapture(event.pointerId)
            } catch {
                // The pointer is already gone; moves simply stop arriving.
            }
            slide.style.willChange = 'transform'
        }

        if (drag.axis === 'vertical') {
            drag.lastOffsetY = travelY
            const effectiveY = travelY > 0 ? travelY : rubberBandOffset(travelY, drag.stageHeight)
            slide.style.transform = `translate3d(0, ${effectiveY}px, 0) scale(${verticalDismissScale(travelY, drag.stageHeight)})`
            slide.style.opacity =
                travelY > 0 ? String(1 - 0.35 * clampProgress(travelY / drag.stageHeight)) : ''
            return
        }

        drag.lastOffsetX = travelX
        const intended: 1 | -1 = travelX < 0 ? 1 : -1
        const neighbor = drag.canSwipeHorizontal ? neighborFor(intended) : null
        const effectiveX = neighbor !== null ? travelX : rubberBandOffset(travelX, drag.stageWidth)
        drag.effectiveX = effectiveX
        slide.style.transform = `translate3d(${effectiveX}px, 0, 0)`

        if (neighbor !== null && drag.peekDirection !== intended) {
            drag.peekDirection = intended
            setDragPeek({ asset: neighbor, direction: intended })
        } else if (neighbor === null && drag.peekDirection !== null) {
            drag.peekDirection = null
            drag.peekTransform = null
            setDragPeek(null)
        }
        if (neighbor !== null) {
            const peekX = intended > 0 ? drag.stageWidth + travelX : -drag.stageWidth + travelX
            drag.peekTransform = `translate3d(${peekX}px, 0, 0) scale(${peekScale(travelX, drag.stageWidth)})`
            if (peekRef.current !== null) peekRef.current.style.transform = drag.peekTransform
        }
    }

    function finishSwipe(event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) {
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== event.pointerId) return
        dragRef.current = null
        const slide = event.currentTarget
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
        if (drag.axis === null) {
            clearSlideStyles(slide)
            return
        }
        drag.samples.push({ x: event.clientX, y: event.clientY, t: event.timeStamp })
        const travelX = drag.grabOffsetX + (event.clientX - drag.startX)
        const travelY = event.clientY - drag.startY
        drag.lastOffsetX = travelX
        drag.lastOffsetY = travelY

        if (cancelled) {
            springBack(slide, drag)
            return
        }

        if (drag.axis === 'vertical') {
            const dismiss =
                drag.pointerType !== 'mouse' &&
                resolveVerticalDismiss({
                    offsetY: travelY,
                    velocityY: gestureVelocity(drag.samples, 'vertical'),
                    stageHeight: drag.stageHeight,
                })
            if (!dismiss) {
                springBack(slide, drag)
                return
            }
            const durationMs = remainingSlideDurationMs(clampProgress(travelY / drag.stageHeight))
            animateSlide(
                slide,
                [
                    { transform: slide.style.transform, opacity: 1 },
                    {
                        transform: `translate3d(0, ${drag.stageHeight}px, 0) scale(0.9)`,
                        opacity: 0,
                    },
                ],
                durationMs,
                () => handleOpenChange(false)
            )
            return
        }

        // Mouse drags decide on distance alone: a deliberate grab-and-move
        // ends at whatever speed the hand was moving, so velocity paths
        // would navigate drags the user meant to place. Touch and pen keep
        // the flick rules.
        const velocityX =
            drag.pointerType === 'mouse' ? 0 : gestureVelocity(drag.samples, 'horizontal')
        const resolution = drag.canSwipeHorizontal
            ? resolveHorizontalSwipe({
                  offsetX: travelX,
                  velocityX,
                  stageWidth: drag.stageWidth,
                  hasNext: neighborFor(1) !== null,
                  hasPrevious: neighborFor(-1) !== null,
              })
            : null
        if (resolution === null) {
            springBack(slide, drag)
            return
        }
        const direction: 1 | -1 = resolution === 'next' ? 1 : -1
        const neighbor = neighborFor(direction)
        if (neighbor === null) {
            springBack(slide, drag)
            return
        }
        const progress = clampProgress(Math.abs(drag.effectiveX) / drag.stageWidth)
        const durationMs = remainingSlideDurationMs(progress)
        const travelled = Math.round(drag.effectiveX)
        pendingEnterRef.current = {
            forId: neighbor.asset.id,
            fromVar:
                direction > 0
                    ? `calc(100% - ${Math.abs(travelled)}px)`
                    : `calc(-100% + ${travelled}px)`,
            durationMs,
        }
        pendingExitRef.current = {
            fromTransform: slide.style.transform || 'translate3d(0, 0, 0) scale(1)',
            durationMs,
        }
        setDragPeek(null)
        move(direction)
    }

    function handleSwipePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
        finishSwipe(event, false)
    }

    function handleSwipePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
        finishSwipe(event, true)
    }

    function renderPlainSlide(assetRef: MediaReference) {
        const plainRepresentation = readyRepresentation(assetRef)
        if (plainRepresentation?.family === 'image') {
            return (
                <img
                    src={api.mediaContentUrl(assetRef.asset.projectId, assetRef.asset.id)}
                    alt=""
                    draggable={false}
                    className="size-full max-h-full max-w-full select-none object-contain"
                />
            )
        }
        return (
            <MediaPreview
                variant="original"
                projectId={assetRef.asset.projectId}
                asset={assetRef}
                representation={plainRepresentation}
                className={
                    plainRepresentation?.family === 'video'
                        ? 'max-h-full w-full max-w-5xl rounded-md bg-black object-contain'
                        : 'flex size-48 items-center justify-center rounded-md bg-surface-field text-sm font-medium uppercase text-muted-foreground'
                }
            />
        )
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
                                ref={stageRef}
                                data-media-viewer-image-stage="true"
                                className="group/media-stage relative min-h-0 flex-1 overflow-hidden bg-background">
                                {exiting !== null ? (
                                    <div
                                        key={exiting.key}
                                        ref={exitRef}
                                        data-media-viewer-exit="true"
                                        aria-hidden="true"
                                        style={
                                            {
                                                '--media-viewer-exit-to':
                                                    exiting.direction > 0 ? '-100%' : '100%',
                                                animationDuration:
                                                    exiting.durationMs !== null
                                                        ? `${exiting.durationMs}ms`
                                                        : undefined,
                                            } as CSSProperties
                                        }
                                        className="pointer-events-none absolute inset-0 z-0 flex items-center justify-center">
                                        {renderPlainSlide(exiting.asset)}
                                    </div>
                                ) : null}
                                {dragPeek !== null ? (
                                    <div
                                        key={dragPeek.asset.asset.id}
                                        ref={element => {
                                            peekRef.current = element
                                            if (
                                                element !== null &&
                                                dragRef.current?.peekTransform
                                            ) {
                                                element.style.transform =
                                                    dragRef.current.peekTransform
                                            }
                                        }}
                                        data-media-viewer-peek="true"
                                        aria-hidden="true"
                                        style={{
                                            transform:
                                                dragPeek.direction > 0
                                                    ? 'translate3d(100%, 0, 0) scale(0.96)'
                                                    : 'translate3d(-100%, 0, 0) scale(0.96)',
                                        }}
                                        className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center">
                                        {renderPlainSlide(dragPeek.asset)}
                                    </div>
                                ) : null}
                                <div
                                    key={currentAsset.asset.id}
                                    ref={slideRef}
                                    data-media-viewer-slide="true"
                                    style={
                                        {
                                            '--media-viewer-slide-from':
                                                enterOverride?.fromVar ??
                                                (direction > 0 ? '100%' : '-100%'),
                                            animationDuration:
                                                enterOverride !== null
                                                    ? `${enterOverride.durationMs}ms`
                                                    : undefined,
                                        } as CSSProperties
                                    }
                                    onPointerDown={handleSwipePointerDown}
                                    onPointerMove={handleSwipePointerMove}
                                    onPointerUp={handleSwipePointerUp}
                                    onPointerCancel={handleSwipePointerCancel}
                                    className="absolute inset-0 z-10 flex touch-none items-center justify-center">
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
                                                onClick={() => navigate(-1)}>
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
                                                onClick={() => navigate(1)}>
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
