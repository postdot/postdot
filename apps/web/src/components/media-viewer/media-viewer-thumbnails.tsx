import { useCallback, useEffect, useRef, useState } from 'react'

import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import type { MediaReference } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useReducedMotion } from '@/lib/use-reduced-motion'
import * as m from '@/paraglide/messages.js'

interface MediaViewerThumbnailsProps {
    readonly assets: readonly MediaReference[]
    readonly activeIndex: number
    readonly onAssetChange: (asset: MediaReference) => void
}

interface DragConstraints {
    readonly left: number
    readonly right: number
}

interface ThumbnailDrag {
    readonly pointerId: number
    readonly startTrackX: number
    readonly startX: number
    moved: boolean
}

const minThumbSize = 56
const maxThumbSize = 80
const followerMargin = 4

export function MediaViewerThumbnails({
    assets,
    activeIndex,
    onAssetChange,
}: MediaViewerThumbnailsProps) {
    useLanguage()
    const reduceMotion = useReducedMotion()

    const thumbContainerRef = useRef<HTMLDivElement>(null)
    const thumbGroupRef = useRef<HTMLDivElement>(null)
    const dragRef = useRef<ThumbnailDrag | null>(null)
    const suppressClickRef = useRef(false)
    const [trackX, setTrackX] = useState(0)
    const dragConstraintsRef = useRef<DragConstraints>({ left: 0, right: 0 })
    const [dragConstraints, setDragConstraints] = useState<DragConstraints>({
        left: 0,
        right: 0,
    })
    const [isDragging, setIsDragging] = useState(false)
    const [mouseX, setMouseX] = useState(Number.POSITIVE_INFINITY)
    const [followed, setFollowed] = useState<HTMLButtonElement | null>(null)
    const [follower, setFollower] = useState({ width: 0, height: 0, left: 0, bottom: 0 })
    const mouseFrame = useRef(0)

    const updateDragConstraints = useCallback(() => {
        const thumbGroup = thumbGroupRef.current
        const thumbContainer = thumbContainerRef.current
        if (thumbGroup === null || thumbContainer === null) return

        const groupWidth = thumbGroup.getBoundingClientRect().width
        const containerWidth = thumbContainer.getBoundingClientRect().width
        const next =
            groupWidth < containerWidth
                ? { left: 0, right: 0 }
                : { left: -groupWidth / 2, right: groupWidth / 2 }

        dragConstraintsRef.current = next
        setDragConstraints(current =>
            current.left === next.left && current.right === next.right ? current : next
        )

        setTrackX(current => {
            const clamped = Math.max(next.left, Math.min(next.right, current))
            return clamped === current ? current : clamped
        })
    }, [])

    useEffect(() => {
        updateDragConstraints()
        if (typeof ResizeObserver === 'undefined') {
            window.addEventListener('resize', updateDragConstraints)
            return () => window.removeEventListener('resize', updateDragConstraints)
        }

        const resizeObserver = new ResizeObserver(updateDragConstraints)
        if (thumbContainerRef.current !== null) resizeObserver.observe(thumbContainerRef.current)
        if (thumbGroupRef.current !== null) resizeObserver.observe(thumbGroupRef.current)
        window.addEventListener('resize', updateDragConstraints)
        return () => {
            resizeObserver.disconnect()
            window.removeEventListener('resize', updateDragConstraints)
        }
    }, [updateDragConstraints])

    useEffect(() => {
        updateDragConstraints()
    }, [assets.length, updateDragConstraints])

    useEffect(
        () => () => {
            if (mouseFrame.current !== 0) window.cancelAnimationFrame(mouseFrame.current)
        },
        []
    )

    function handlePointerDown(event: React.PointerEvent<HTMLDivElement>) {
        if (event.pointerType === 'mouse' && event.button !== 0) return
        updateDragConstraints()
        const constraints = dragConstraintsRef.current
        if (constraints.left === constraints.right) return

        dragRef.current = {
            pointerId: event.pointerId,
            startTrackX: trackX,
            startX: event.clientX,
            moved: false,
        }
        setIsDragging(true)
        event.currentTarget.setPointerCapture(event.pointerId)
    }

    function handlePointerMove(event: React.PointerEvent<HTMLDivElement>) {
        if (mouseFrame.current === 0)
            mouseFrame.current = window.requestAnimationFrame(() => {
                mouseFrame.current = 0
                setMouseX(event.clientX)
            })
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== event.pointerId) return

        const delta = event.clientX - drag.startX
        if (!drag.moved && Math.abs(delta) < 4) return
        drag.moved = true
        suppressClickRef.current = true
        event.preventDefault()

        const constraints = dragConstraintsRef.current
        setTrackX(Math.max(constraints.left, Math.min(constraints.right, drag.startTrackX + delta)))
    }

    function finishPointerDrag(event: React.PointerEvent<HTMLDivElement>) {
        const drag = dragRef.current
        if (drag === null || drag.pointerId !== event.pointerId) return

        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
            event.currentTarget.releasePointerCapture(event.pointerId)
        }
        dragRef.current = null
        setIsDragging(false)
        if (drag.moved) {
            window.setTimeout(() => {
                suppressClickRef.current = false
            }, 0)
        }
        if (mouseFrame.current === 0)
            mouseFrame.current = window.requestAnimationFrame(() => {
                mouseFrame.current = 0
                setMouseX(event.clientX)
            })
    }

    useEffect(() => {
        const thumbGroup = thumbGroupRef.current
        if (thumbGroup === null) {
            setFollowed(null)
            return
        }

        const thumbnails = thumbGroup.querySelectorAll<HTMLButtonElement>(
            '[data-media-viewer-thumbnail="true"]'
        )
        setFollowed(thumbnails[activeIndex] ?? null)
    }, [activeIndex, assets.length])

    useEffect(() => {
        const thumbGroup = thumbGroupRef.current
        if (followed === null || thumbGroup === null) return

        const updateFollower = () => {
            const group = thumbGroupRef.current
            if (group === null) return

            const { width, height, left, bottom } = followed.getBoundingClientRect()
            const containerRect = group.getBoundingClientRect()
            setFollower({
                width: width + followerMargin * 2,
                height: height + followerMargin * 2,
                left: left - containerRect.left - followerMargin,
                bottom: containerRect.bottom - bottom - followerMargin,
            })
        }

        const resizeObserver = new ResizeObserver(updateFollower)
        resizeObserver.observe(thumbGroup)
        resizeObserver.observe(followed)

        const mutationObserver = new MutationObserver(updateFollower)
        mutationObserver.observe(thumbGroup, { childList: true, subtree: true })

        updateFollower()

        return () => {
            resizeObserver.disconnect()
            mutationObserver.disconnect()
        }
    }, [followed])

    return (
        <div
            role="group"
            aria-label={m.media_viewer_thumbnails()}
            data-media-viewer-thumbnails="true"
            className="relative z-30 h-20 w-full shrink-0 bg-background/20 backdrop-blur-md"
            onMouseMove={event => {
                if (mouseFrame.current === 0)
                    mouseFrame.current = window.requestAnimationFrame(() => {
                        mouseFrame.current = 0
                        setMouseX(event.clientX)
                    })
            }}
            onMouseLeave={() => setMouseX(Number.POSITIVE_INFINITY)}>
            <div
                ref={thumbContainerRef}
                data-media-viewer-thumbnail-track="true"
                style={{
                    cursor: isDragging
                        ? 'grabbing'
                        : dragConstraints.left !== dragConstraints.right
                          ? 'grab'
                          : 'default',
                    transform: `translateX(${trackX}px)`,
                }}
                className="relative flex h-20 w-full touch-pan-y justify-center"
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={finishPointerDrag}
                onPointerCancel={finishPointerDrag}>
                <div ref={thumbGroupRef} className="absolute bottom-3 flex w-max items-end gap-3">
                    <div
                        data-media-viewer-follower="true"
                        className="pointer-events-none absolute z-0 rounded-lg border-2 border-border/40 bg-surface-raised/50"
                        style={{
                            width: follower.width,
                            height: follower.height,
                            left: follower.left,
                            bottom: follower.bottom,
                            transition: reduceMotion
                                ? 'none'
                                : 'width 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), height 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), left 0.25s cubic-bezier(0.2, 0.8, 0.2, 1), bottom 0.25s cubic-bezier(0.2, 0.8, 0.2, 1)',
                        }}
                    />
                    {assets.map((asset, index) => (
                        <DockThumbnail
                            key={asset.asset.id}
                            asset={asset}
                            active={index === activeIndex}
                            mouseX={mouseX}
                            suppressClickRef={suppressClickRef}
                            onAssetChange={onAssetChange}
                        />
                    ))}
                </div>
            </div>
        </div>
    )
}

function DockThumbnail({
    asset,
    active,
    mouseX,
    suppressClickRef,
    onAssetChange,
}: {
    readonly asset: MediaReference
    readonly active: boolean
    readonly mouseX: number
    readonly suppressClickRef: React.RefObject<boolean>
    readonly onAssetChange: (asset: MediaReference) => void
}) {
    const thumbRef = useRef<HTMLButtonElement>(null)
    const [size, setSize] = useState(minThumbSize)
    const representation = readyRepresentation(asset)

    useEffect(() => {
        const node = thumbRef.current
        if (node === null) return
        const rect = node.getBoundingClientRect()
        const distance = mouseX - (rect.left + rect.width / 2)
        const span = minThumbSize * 2
        let width: number
        if (distance <= -span) width = minThumbSize
        else if (distance < 0)
            width = minThumbSize + ((distance + span) / span) * (maxThumbSize - minThumbSize)
        else if (distance < span)
            width = maxThumbSize - (distance / span) * (maxThumbSize - minThumbSize)
        else width = minThumbSize
        setSize(Math.round(width))
    }, [mouseX])

    return (
        <button
            ref={thumbRef}
            type="button"
            aria-label={m.media_open_asset({ filename: asset.asset.originalFilename })}
            aria-current={active ? 'true' : undefined}
            data-media-viewer-thumbnail="true"
            style={{ height: size, width: size }}
            className={`relative m-0 cursor-pointer overflow-hidden rounded-md bg-surface-raised p-0 shadow-field transition-[filter] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${active ? 'brightness-[1.12] saturate-100' : 'brightness-90 saturate-[0.9] hover:brightness-[1.10] hover:saturate-100'}`}
            onClick={event => {
                if (suppressClickRef.current) {
                    event.preventDefault()
                    event.stopPropagation()
                    suppressClickRef.current = false
                    return
                }
                onAssetChange(asset)
            }}>
            <span aria-hidden="true" className="absolute inset-0 z-10 size-full" />
            <MediaPreview
                projectId={asset.asset.projectId}
                asset={asset}
                representation={representation}
                draggable={false}
                className="pointer-events-none size-full select-none rounded-md object-cover"
            />
        </button>
    )
}
