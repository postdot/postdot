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
import {
    m,
    MotionLazy,
    SPRINGS,
    animate,
    useDragControls,
    useMotionFeaturesReady,
    useMotionValue,
    useTransform,
    type PanInfo,
} from '@postdot/ui/motion'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { FullScreenIcon } from '@solar-icons/react/linear/full-screen'
import { GalleryAddIcon } from '@solar-icons/react/linear/gallery-add'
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
    type PointerEvent as ReactPointerEvent,
} from 'react'
import { createPortal } from 'react-dom'

import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import { api, type MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import * as messages from '@/paraglide/messages.js'

import {
    GESTURE_AXIS_LOCK_SLOP_PX,
    clampProgress,
    lockGestureAxis,
    remainingSlideDurationMs,
    resolveHorizontalSwipe,
    resolveVerticalDismiss,
    thumbnailTravelTarget,
    MEDIA_VIEWER_SLIDE_DURATION_MS,
} from './media-viewer-gesture'
import { MediaViewerThumbnails } from './media-viewer-thumbnails'
import {
    MediaViewerZoomControls,
    MediaViewerZoomableImage,
    type MediaViewerZoomControlsHandle,
    type MediaViewerZoomStatus,
} from './media-viewer-zoomable-image'
import { MEDIA_VIEWER_SHORTCUTS, useMediaViewerKeyboard } from './use-media-viewer-keyboard'

/** The shared ease every viewer travel uses, matching the old CSS curve. */
const VIEWER_EASE = [0.165, 0.84, 0.44, 1] as const

/** The shared-element flight between a thumbnail and the stage. */
const FLIGHT_DURATION_S = 0.3
const FLIGHT_EASE = [0.32, 0.72, 0, 1] as const

export interface MediaViewerRect {
    readonly left: number
    readonly top: number
    readonly width: number
    readonly height: number
}

interface ViewerFlight {
    readonly mode: 'open' | 'close'
    readonly from: MediaViewerRect
    readonly to: MediaViewerRect
    readonly src: string
}

interface ViewerPeek {
    readonly asset: MediaReference
    readonly direction: 1 | -1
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

/**
 * The visible bounds of an object-contain image inside its element box. The
 * element fills the stage; the photo sits centered inside it with empty bands, and the shared
 * flight must land on the photo, not on the empty stage around it.
 */
function visibleImageRect(img: HTMLImageElement): MediaViewerRect | null {
    const box = img.getBoundingClientRect()
    const naturalWidth = img.naturalWidth
    const naturalHeight = img.naturalHeight
    if (box.width === 0 || box.height === 0 || naturalWidth === 0 || naturalHeight === 0) {
        return null
    }
    const scale = Math.min(box.width / naturalWidth, box.height / naturalHeight)
    const width = naturalWidth * scale
    const height = naturalHeight * scale
    return {
        left: box.left + (box.width - width) / 2,
        top: box.top + (box.height - height) / 2,
        width,
        height,
    }
}

export interface MediaViewerProps {
    readonly assets?: readonly MediaReference[]
    readonly asset: MediaReference | null
    readonly allowDelete?: boolean
    readonly open: boolean
    readonly onAssetChange: (asset: MediaReference) => void
    readonly onOpenChange: (open: boolean) => void
    /**
     * Measures the thumbnail the current asset opened from. The viewer flies
     * the image from that rect on open and back to it on close; null means no
     * shared flight (bulk opens, filtered grids, reduced motion).
     */
    readonly getOriginRect?: () => MediaViewerRect | null
    readonly descriptionEditor?: {
        readonly value: string
        readonly disabled: boolean
        readonly onChange: (value: string) => void
    }
    readonly onEdit?: (asset: MediaReference) => void
    readonly onMakeMeme?: (asset: MediaReference) => void
    readonly onRequestDelete?: (asset: MediaReference) => void
}

export function MediaViewer({
    assets = [],
    asset,
    allowDelete = false,
    open,
    onAssetChange,
    onOpenChange,
    getOriginRect,
    descriptionEditor,
    onEdit,
    onMakeMeme,
    onRequestDelete,
}: MediaViewerProps) {
    useLanguage()

    const descriptionId = useId()
    const [expanded, setExpanded] = useState(false)
    const reduceMotion = useReducedMotion()
    const featuresReady = useMotionFeaturesReady()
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

    const stageRef = useRef<HTMLDivElement | null>(null)
    const [stageNode, setStageNode] = useState<HTMLDivElement | null>(null)
    const setStageElement = useCallback((node: HTMLDivElement | null) => {
        stageRef.current = node
        setStageNode(node)
    }, [])
    const contentRef = useRef<HTMLDivElement>(null)
    const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
    const stageSizeRef = useRef(stageSize)
    stageSizeRef.current = stageSize
    const [peek, setPeek] = useState<ViewerPeek | null>(null)
    const peekDirectionRef = useRef<1 | -1>(1)
    const [flight, setFlight] = useState<ViewerFlight | null>(null)
    const [pendingOpenFlight, setPendingOpenFlight] = useState(
        () => open && !reduceMotion && featuresReady && getOriginRect !== undefined
    )
    const [dragging, setDragging] = useState(false)
    const pointerTypeRef = useRef('mouse')
    const closingRef = useRef(false)
    const forwardedRef = useRef(false)
    const navTokenRef = useRef(0)
    const flightTokenRef = useRef(0)
    const flightStartedRef = useRef(false)
    const closeFallbackRef = useRef<number | null>(null)
    const getOriginRectRef = useRef(getOriginRect)
    getOriginRectRef.current = getOriginRect

    // The drag session and its motion values. x carries the horizontal paging
    // travel, y the vertical dismiss travel; the peeking neighbour derives its
    // position from x, so a release continues the drag instead of restarting it.
    const dragControls = useDragControls()
    const x = useMotionValue(0)
    const y = useMotionValue(0)
    const slideOpacity = useMotionValue(1)
    const peekX = useTransform(x, value =>
        peekDirectionRef.current > 0
            ? stageSizeRef.current.width + value
            : -stageSizeRef.current.width + value
    )

    useEffect(() => {
        if (stageNode === null) return
        const measure = () => {
            const rect = stageNode.getBoundingClientRect()
            setStageSize(current =>
                current.width === rect.width && current.height === rect.height
                    ? current
                    : { width: rect.width, height: rect.height }
            )
        }
        measure()
        if (typeof ResizeObserver === 'undefined') return
        const observer = new ResizeObserver(measure)
        observer.observe(stageNode)
        return () => observer.disconnect()
    }, [stageNode])

    useEffect(() => {
        if (!open) setExpanded(false)
    }, [open])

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

    const currentRepresentation =
        currentAsset === null ? undefined : readyRepresentation(currentAsset)
    const isImageAsset = currentRepresentation?.family === 'image'
    const isZoomed = zoomStatus.scalePercent > 100
    const canSwipe = isImageAsset === true && !isZoomed

    const neighborFor = useCallback(
        (direction: 1 | -1): MediaReference | null => {
            const index = direction > 0 ? assetIndex + 1 : assetIndex - 1
            return index >= 0 && index < gallery.length ? (gallery[index] ?? null) : null
        },
        [assetIndex, gallery]
    )

    const forwardClose = useCallback(() => {
        if (forwardedRef.current) return
        forwardedRef.current = true
        if (closeFallbackRef.current !== null) {
            window.clearTimeout(closeFallbackRef.current)
            closeFallbackRef.current = null
        }
        onOpenChange(false)
    }, [onOpenChange])

    useEffect(
        () => () => {
            if (closeFallbackRef.current !== null) window.clearTimeout(closeFallbackRef.current)
        },
        []
    )

    /**
     * Close through the shared flight when there is a thumbnail to fly back
     * to: the image leaves for where it lives in the grid, the chrome fades,
     * and only then does the dialog actually close. Everything else closes
     * through a short chrome fade.
     */
    const requestClose = useCallback(() => {
        if (closingRef.current) return
        closingRef.current = true
        setExpanded(false)
        if (reduceMotion || !featuresReady) {
            forwardClose()
            return
        }
        // A features-hiccup must never strand the dialog open: the fallback
        // forwards the close even if the flight's completion never arrives.
        closeFallbackRef.current = window.setTimeout(forwardClose, FLIGHT_DURATION_S * 1000 + 150)
        const content = contentRef.current
        if (content !== null) {
            animate(content, { opacity: [1, 0] }, { duration: 0.15, ease: 'easeOut' })
        }
        const getOrigin = getOriginRectRef.current
        const origin = getOrigin?.() ?? null
        const img = stageRef.current?.querySelector('img') ?? null
        const from = img !== null && isImageAsset && !isZoomed ? visibleImageRect(img) : null
        if (origin === null || from === null || img === null) {
            closeFallbackRef.current = window.setTimeout(forwardClose, 160)
            return
        }
        slideOpacity.set(0)
        setFlight({
            mode: 'close',
            from,
            to: origin,
            src: img.currentSrc || img.src,
        })
    }, [featuresReady, forwardClose, isImageAsset, isZoomed, reduceMotion, slideOpacity])

    function handleOpenChange(nextOpen: boolean) {
        if (!nextOpen) {
            requestClose()
            return
        }
        onOpenChange(true)
    }

    function handleFullscreenToggle() {
        setExpanded(current => !current)
    }

    function handleEdit() {
        setExpanded(false)
        if (currentAsset !== null) onEdit?.(currentAsset)
    }

    function handleMakeMeme() {
        setExpanded(false)
        if (currentAsset !== null) onMakeMeme?.(currentAsset)
    }

    function handleDelete() {
        setExpanded(false)
        if (currentAsset !== null) onRequestDelete?.(currentAsset)
    }

    /**
     * One travel mechanism for every navigation: buttons, keys, thumbnails
     * and drag releases. The current slide leaves toward the target side while
     * the neighbour peeks in from the other side, both driven by x; on
     * completion the asset commits and x resets in the same frame, so the
     * peek hands off to the real slide with no flash.
     */
    const travelTo = useCallback(
        (direction: 1 | -1, fromDrag: boolean, neighborOverride?: MediaReference | null) => {
            const neighbor =
                neighborOverride === undefined ? neighborFor(direction) : neighborOverride
            if (neighbor === null) return false
            const token = ++navTokenRef.current
            peekDirectionRef.current = direction
            setPeek({ asset: neighbor, direction })
            const width =
                stageSizeRef.current.width ||
                stageRef.current?.getBoundingClientRect().width ||
                (typeof window !== 'undefined' ? window.innerWidth : 0)
            if (width > 0 && stageSizeRef.current.width !== width) {
                stageSizeRef.current = {
                    width,
                    height:
                        stageSizeRef.current.height ||
                        stageRef.current?.getBoundingClientRect().height ||
                        0,
                }
            }
            const target = direction > 0 ? -width : width
            const progress = fromDrag ? clampProgress(Math.abs(x.get()) / Math.max(1, width)) : 0
            const durationMs = fromDrag
                ? remainingSlideDurationMs(progress)
                : MEDIA_VIEWER_SLIDE_DURATION_MS
            animate(x, target, {
                duration: reduceMotion ? 0.01 : durationMs / 1000,
                ease: VIEWER_EASE,
                onComplete: () => {
                    if (navTokenRef.current !== token) return
                    x.set(0)
                    y.set(0)
                    setPeek(null)
                    onAssetChange(neighbor)
                },
            })
            return true
        },
        [neighborFor, onAssetChange, reduceMotion, x, y]
    )

    const springBack = useCallback(
        (velocityX: number, velocityY: number) => {
            const token = ++navTokenRef.current
            const config = reduceMotion
                ? { duration: 0.01 }
                : { ...SPRINGS.crisp, velocity: velocityX }
            animate(x, 0, {
                ...config,
                onComplete: () => {
                    if (navTokenRef.current === token) setPeek(null)
                },
            })
            animate(
                y,
                0,
                reduceMotion ? { duration: 0.01 } : { ...SPRINGS.crisp, velocity: velocityY }
            )
        },
        [reduceMotion, x, y]
    )

    const navigate = useCallback(
        (offset: -1 | 1) => {
            if (!hasNavigation || closingRef.current) return
            // Buttons and keys wrap around the gallery ends, as they always
            // have; drags never do (the constraints rubber-band those).
            const neighbor = gallery[wrap(0, gallery.length, assetIndex + offset)]
            if (neighbor === undefined) return
            travelTo(offset, false, neighbor)
        },
        [assetIndex, gallery, hasNavigation, travelTo]
    )

    const selectAsset = useCallback(
        (nextAsset: MediaReference) => {
            if (closingRef.current) return
            // The destination is the asset the user clicked, not the neighbour
            // in the click direction: a non-adjacent thumbnail is several slots
            // away, and a direction-only travel would open the adjacent asset.
            const target = thumbnailTravelTarget(
                gallery.map(candidate => candidate.asset.id),
                assetIndex,
                nextAsset.asset.id
            )
            if (target === null) return
            travelTo(target.direction, false, gallery[target.index] ?? null)
        },
        [assetIndex, gallery, travelTo]
    )

    useMediaViewerKeyboard(open && !closingRef.current, {
        onFullscreenToggle: handleFullscreenToggle,
        onNext: hasNavigation ? () => navigate(1) : undefined,
        onPrevious: hasNavigation ? () => navigate(-1) : undefined,
        onZoomIn: isImageAsset ? () => void zoomControlsRef.current?.zoomIn() : undefined,
        onZoomOut: isImageAsset ? () => void zoomControlsRef.current?.zoomOut() : undefined,
        onZoomReset: isImageAsset ? () => void zoomControlsRef.current?.reset() : undefined,
    })

    // The shared open: fly the image from the thumbnail it was opened from.
    // The stage slide stays hidden (`pendingOpenFlight`) from frame 0 until
    // the flight hands off, so the user never sees a second full-size copy
    // sitting behind the growing thumbnail.
    useLayoutEffect(() => {
        if (!open) {
            flightStartedRef.current = false
            setPendingOpenFlight(false)
            return
        }
        if (
            reduceMotion ||
            !featuresReady ||
            closingRef.current ||
            flightStartedRef.current ||
            !isImageAsset ||
            getOriginRectRef.current === undefined
        ) {
            setPendingOpenFlight(false)
            return
        }
        if (stageNode === null) return
        const img = stageNode.querySelector('img')
        if (img === null) {
            setPendingOpenFlight(false)
            return
        }
        setPendingOpenFlight(true)
        const token = ++flightTokenRef.current
        const fallbackTimer = window.setTimeout(() => {
            if (flightTokenRef.current === token && !flightStartedRef.current) {
                setPendingOpenFlight(false)
            }
        }, 350)
        const start = () => {
            window.clearTimeout(fallbackTimer)
            if (flightTokenRef.current !== token || flightStartedRef.current) return
            const origin = getOriginRectRef.current?.() ?? null
            const target = visibleImageRect(img)
            if (origin === null || target === null) {
                setPendingOpenFlight(false)
                return
            }
            flightStartedRef.current = true
            setFlight({ mode: 'open', from: origin, to: target, src: img.currentSrc || img.src })
        }
        const abort = () => {
            window.clearTimeout(fallbackTimer)
            if (flightTokenRef.current === token && !flightStartedRef.current) {
                setPendingOpenFlight(false)
            }
        }
        if (img.complete && img.naturalWidth > 0) start()
        else {
            img.addEventListener('load', start, { once: true })
            img.addEventListener('error', abort, { once: true })
        }
        return () => {
            window.clearTimeout(fallbackTimer)
            flightTokenRef.current += 1
        }
    }, [open, reduceMotion, featuresReady, isImageAsset, stageNode])

    function handleFlightComplete() {
        if (flight === null) return
        if (flight.mode === 'close') {
            forwardClose()
            return
        }
        // Open: reveal the stage slide and unmount the ghost in the exact same render.
        setPendingOpenFlight(false)
        setFlight(null)
    }

    function showPeek(neighbor: MediaReference | null, direction: 1 | -1) {
        if (neighbor === null) {
            setPeek(current => (current === null ? current : null))
            return
        }
        peekDirectionRef.current = direction
        setPeek(current =>
            current !== null &&
            current.asset.asset.id === neighbor.asset.id &&
            current.direction === direction
                ? current
                : { asset: neighbor, direction }
        )
    }

    function handleSlidePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
        if (isZoomed || closingRef.current) return
        if (event.pointerType === 'mouse' && event.button !== 0) return
        const target = event.target
        if (
            target instanceof HTMLElement &&
            target.closest('button, a, input, textarea, select, video') !== null
        ) {
            return
        }
        pointerTypeRef.current = event.pointerType
        dragControls.start(event)
    }

    function handleDragStart() {
        navTokenRef.current += 1
        setDragging(true)
    }

    function handleDrag(_event: PointerEvent | MouseEvent | TouchEvent, info: PanInfo) {
        if (Math.abs(info.offset.x) < GESTURE_AXIS_LOCK_SLOP_PX) return
        const direction: 1 | -1 = info.offset.x < 0 ? 1 : -1
        showPeek(canSwipe ? neighborFor(direction) : null, direction)
    }

    function handleDragEnd(_event: PointerEvent | MouseEvent | TouchEvent, info: PanInfo) {
        setDragging(false)
        const pointerType = pointerTypeRef.current
        const axis = lockGestureAxis(info.offset.x, info.offset.y)
        if (axis === 'vertical') {
            const dismiss =
                pointerType !== 'mouse' &&
                resolveVerticalDismiss({
                    offsetY: info.offset.y,
                    velocityY: info.velocity.y,
                    stageHeight: stageSizeRef.current.height,
                })
            if (!dismiss) {
                springBack(info.velocity.x, info.velocity.y)
                return
            }
            const token = ++navTokenRef.current
            const progress = clampProgress(info.offset.y / Math.max(1, stageSizeRef.current.height))
            const durationMs = remainingSlideDurationMs(progress)
            const duration = reduceMotion ? 0.01 : durationMs / 1000
            animate(y, stageSizeRef.current.height, {
                duration,
                ease: VIEWER_EASE,
                onComplete: () => {
                    if (navTokenRef.current === token) requestClose()
                },
            })
            animate(slideOpacity, 0, { duration })
            return
        }
        // Mouse drags decide on distance alone: a deliberate grab-and-move
        // ends at whatever speed the hand was moving, so velocity paths
        // would navigate drags the user meant to place. Touch and pen keep
        // the flick rules.
        const resolution = canSwipe
            ? resolveHorizontalSwipe({
                  offsetX: info.offset.x,
                  velocityX: pointerType === 'mouse' ? 0 : info.velocity.x,
                  stageWidth: stageSizeRef.current.width,
                  hasNext: neighborFor(1) !== null,
                  hasPrevious: neighborFor(-1) !== null,
              })
            : null
        if (resolution === null) {
            springBack(info.velocity.x, info.velocity.y)
            return
        }
        travelTo(resolution === 'next' ? 1 : -1, true)
    }

    // Drag constraints: a full screen of travel toward a neighbour that
    // exists, a rubber band toward a gallery end, free downward dismiss
    // travel and a rubber band upward.
    const dragConstraints = useMemo(
        () => ({
            left: canSwipe && neighborFor(-1) !== null ? -stageSize.width : 0,
            right: canSwipe && neighborFor(1) !== null ? stageSize.width : 0,
            top: 0,
            bottom: stageSize.height,
        }),
        [canSwipe, neighborFor, stageSize]
    )
    const dragElastic = useMemo(
        () => ({
            left: canSwipe && neighborFor(-1) !== null ? 0 : 0.55,
            right: canSwipe && neighborFor(1) !== null ? 0 : 0.55,
            top: 0.55,
            bottom: 0,
        }),
        [canSwipe, neighborFor, stageSize]
    )

    if (currentAsset === null) return null

    const viewerAsset = currentAsset
    const representation = currentRepresentation
    const image = isImageAsset === true
    const position = messages.media_viewer_position({
        current: formatMessageNumber(assetIndex + 1),
        total: formatMessageNumber(gallery.length),
    })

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
        <MotionLazy>
            <Dialog open={open} onOpenChange={handleOpenChange}>
                <DialogContent
                    ref={contentRef}
                    size="wide"
                    padding="none"
                    showCloseButton={false}
                    contentTransition={false}
                    data-media-viewer="true"
                    data-media-viewer-expanded={expanded ? 'true' : undefined}
                    className={
                        expanded
                            ? 'flex h-dvh max-h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 sm:h-dvh sm:max-h-dvh sm:w-screen sm:max-w-none'
                            : 'flex h-[calc(100vh-1rem)] max-h-[calc(100vh-1rem)] flex-col gap-0 overflow-hidden sm:h-[min(82vh,52rem)] sm:max-h-[min(82vh,52rem)] sm:w-full'
                    }>
                    <TooltipProvider delay={450}>
                        <div
                            className={`flex min-h-0 w-full flex-1 flex-col ${expanded ? 'bg-background' : 'bg-surface-canvas'}`}>
                            <DialogHeader className="flex shrink-0 flex-row items-center gap-3 border-b border-border/60 bg-surface-inset px-4 py-3 sm:px-5">
                                <div className="min-w-0 flex-1">
                                    <div className="flex min-w-0 items-baseline gap-3 pe-2">
                                        <DialogTitle className="min-w-0 truncate leading-5">
                                            {viewerAsset.asset.originalFilename}
                                        </DialogTitle>
                                        {hasNavigation ? (
                                            <span className="shrink-0 text-xs text-muted-foreground">
                                                {position}
                                            </span>
                                        ) : null}
                                    </div>
                                    <DialogDescription className="sr-only">
                                        {messages.media_viewer_description()}
                                    </DialogDescription>
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                    <ButtonGroup className="h-7 rounded-md bg-surface-raised/95 p-0">
                                        {image ? (
                                            <MediaViewerZoomControls
                                                scalePercent={zoomStatus.scalePercent}
                                                onReset={() =>
                                                    void zoomControlsRef.current?.reset()
                                                }
                                                onZoomIn={() =>
                                                    void zoomControlsRef.current?.zoomIn()
                                                }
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
                                                expanded
                                                    ? messages.media_viewer_exit_fullscreen()
                                                    : messages.media_viewer_fullscreen()
                                            }
                                            aria-keyshortcuts={MEDIA_VIEWER_SHORTCUTS.fullscreen}
                                            data-media-viewer-fullscreen="true"
                                            className="bg-surface-overlay text-foreground shadow-field hover:bg-surface-field"
                                            onClick={handleFullscreenToggle}>
                                            {expanded ? (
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
                                        label={messages.common_close()}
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
                                    ref={setStageElement}
                                    data-media-viewer-image-stage="true"
                                    className="group/media-stage relative min-h-0 flex-1 overflow-hidden bg-background">
                                    {peek !== null ? (
                                        <m.div
                                            key={peek.asset.asset.id}
                                            data-media-viewer-peek="true"
                                            aria-hidden="true"
                                            style={{ x: peekX }}
                                            className="pointer-events-none absolute inset-0 z-[1] flex items-center justify-center">
                                            {renderPlainSlide(peek.asset)}
                                        </m.div>
                                    ) : null}
                                    <m.div
                                        key={viewerAsset.asset.id}
                                        data-media-viewer-slide="true"
                                        drag={!isZoomed && !closingRef.current}
                                        dragControls={dragControls}
                                        dragListener={false}
                                        dragMomentum={false}
                                        dragDirectionLock
                                        dragConstraints={dragConstraints}
                                        dragElastic={dragElastic}
                                        onPointerDown={handleSlidePointerDown}
                                        onDragStart={handleDragStart}
                                        onDrag={handleDrag}
                                        onDragEnd={handleDragEnd}
                                        style={{
                                            x,
                                            y,
                                            opacity: slideOpacity,
                                            visibility:
                                                pendingOpenFlight || flight !== null
                                                    ? 'hidden'
                                                    : 'visible',
                                            cursor: dragging
                                                ? 'grabbing'
                                                : canSwipe
                                                  ? 'grab'
                                                  : 'default',
                                            touchAction: 'none',
                                        }}
                                        className="absolute inset-0 z-10 flex items-center justify-center">
                                        {image ? (
                                            <MediaViewerZoomableImage
                                                ref={zoomControlsRef}
                                                src={api.mediaContentUrl(
                                                    viewerAsset.asset.projectId,
                                                    viewerAsset.asset.id
                                                )}
                                                alt={
                                                    (descriptionEditor?.value ||
                                                        viewerAsset.asset
                                                            .defaultAccessibilityText) ??
                                                    viewerAsset.asset.originalFilename
                                                }
                                                reduceMotion={reduceMotion}
                                                onZoomStatusChange={handleZoomStatusChange}
                                            />
                                        ) : (
                                            <MediaPreview
                                                variant="original"
                                                playable
                                                projectId={viewerAsset.asset.projectId}
                                                asset={viewerAsset}
                                                representation={representation}
                                                className={
                                                    representation?.family === 'video'
                                                        ? 'max-h-full w-full max-w-5xl rounded-md bg-black object-contain'
                                                        : 'flex size-48 items-center justify-center rounded-md bg-surface-field text-sm font-medium uppercase text-muted-foreground'
                                                }
                                            />
                                        )}
                                    </m.div>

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
                                                    label={messages.media_viewer_previous()}
                                                    aria-keyshortcuts={
                                                        MEDIA_VIEWER_SHORTCUTS.previous
                                                    }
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
                                                    label={messages.media_viewer_next()}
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
                                        {messages.media_accessibility_text()}
                                    </FieldLabel>
                                    <Textarea
                                        id={descriptionId}
                                        value={descriptionEditor.value}
                                        onChange={event =>
                                            descriptionEditor.onChange(event.target.value)
                                        }
                                        disabled={descriptionEditor.disabled}
                                        placeholder={messages.media_accessibility_placeholder()}
                                        maxLength={10000}
                                        rows={2}
                                        className="min-h-16 max-h-32 resize-none"
                                    />
                                </Field>
                            ) : null}

                            {allowDelete ||
                            (image && (onEdit !== undefined || onMakeMeme !== undefined)) ? (
                                <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border/60 bg-muted px-4 py-3 sm:px-5">
                                    {allowDelete ? (
                                        <Button
                                            type="button"
                                            variant="destructive"
                                            data-media-viewer-delete="true"
                                            onClick={handleDelete}>
                                            <TrashBinMinimalisticIcon aria-hidden="true" />
                                            {messages.media_delete_confirm()}
                                        </Button>
                                    ) : null}
                                    {image && onMakeMeme !== undefined ? (
                                        <Button
                                            type="button"
                                            variant="outline"
                                            data-media-viewer-meme="true"
                                            onClick={handleMakeMeme}>
                                            <GalleryAddIcon aria-hidden="true" />
                                            {messages.meme_action()}
                                        </Button>
                                    ) : null}
                                    {image && onEdit !== undefined ? (
                                        <Button
                                            type="button"
                                            variant="default"
                                            data-media-viewer-edit="true"
                                            onClick={handleEdit}>
                                            <GalleryEditIcon aria-hidden="true" />
                                            {messages.media_edit_image()}
                                        </Button>
                                    ) : null}
                                </footer>
                            ) : null}
                        </div>
                    </TooltipProvider>
                </DialogContent>
            </Dialog>
            {flight !== null && featuresReady
                ? createPortal(
                      <m.img
                          src={flight.src}
                          alt=""
                          aria-hidden="true"
                          initial={{
                              left: flight.from.left,
                              top: flight.from.top,
                              width: flight.from.width,
                              height: flight.from.height,
                          }}
                          animate={{
                              left: flight.to.left,
                              top: flight.to.top,
                              width: flight.to.width,
                              height: flight.to.height,
                          }}
                          transition={{
                              duration: reduceMotion ? 0.01 : FLIGHT_DURATION_S,
                              ease: FLIGHT_EASE,
                          }}
                          onAnimationComplete={handleFlightComplete}
                          style={{
                              position: 'fixed',
                              zIndex: 80,
                              pointerEvents: 'none',
                              objectFit: 'cover',
                          }}
                      />,
                      document.body
                  )
                : null}
        </MotionLazy>
    )
}
