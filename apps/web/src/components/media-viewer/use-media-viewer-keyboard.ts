import { useEffect, useRef } from 'react'

import { isRtlDocument } from '@/lib/locale-direction'
import { isEditableTarget } from '@/lib/page-shortcut'

export const MEDIA_VIEWER_SHORTCUTS = {
    fullscreen: 'F',
    next: 'ArrowRight',
    previous: 'ArrowLeft',
    zoomInAria: 'Shift+=',
    zoomIn: '+',
    zoomOut: '-',
    zoomReset: '0',
} as const

export function mediaViewerArrowKeys(rtl: boolean): {
    readonly previous: 'ArrowLeft' | 'ArrowRight'
    readonly next: 'ArrowLeft' | 'ArrowRight'
} {
    return rtl
        ? { previous: MEDIA_VIEWER_SHORTCUTS.next, next: MEDIA_VIEWER_SHORTCUTS.previous }
        : { previous: MEDIA_VIEWER_SHORTCUTS.previous, next: MEDIA_VIEWER_SHORTCUTS.next }
}

export function useMediaViewerKeyboard(
    enabled: boolean,
    actions: {
        readonly onFullscreenToggle?: () => void
        readonly onNext?: () => void
        readonly onPrevious?: () => void
        readonly onZoomIn?: () => void
        readonly onZoomOut?: () => void
        readonly onZoomReset?: () => void
    }
) {
    const actionsRef = useRef(actions)
    actionsRef.current = actions

    useEffect(() => {
        if (!enabled) return

        function handleKeyDown(event: KeyboardEvent) {
            if (isEditableTarget(event.target)) return

            const currentActions = actionsRef.current
            const hasModifier = event.ctrlKey || event.altKey || event.metaKey
            const rtl = isRtlDocument()
            const previousKey = rtl ? MEDIA_VIEWER_SHORTCUTS.next : MEDIA_VIEWER_SHORTCUTS.previous
            const nextKey = rtl ? MEDIA_VIEWER_SHORTCUTS.previous : MEDIA_VIEWER_SHORTCUTS.next
            if (
                event.key === previousKey &&
                !hasModifier &&
                currentActions.onPrevious !== undefined
            ) {
                event.preventDefault()
                event.stopPropagation()
                currentActions.onPrevious()
            } else if (
                event.key === nextKey &&
                !hasModifier &&
                currentActions.onNext !== undefined
            ) {
                event.preventDefault()
                event.stopPropagation()
                currentActions.onNext()
            } else if (
                event.key === MEDIA_VIEWER_SHORTCUTS.zoomOut &&
                !hasModifier &&
                currentActions.onZoomOut !== undefined
            ) {
                event.preventDefault()
                event.stopPropagation()
                currentActions.onZoomOut()
            } else if (
                (event.key === MEDIA_VIEWER_SHORTCUTS.zoomIn ||
                    (event.key === '=' && event.shiftKey)) &&
                !hasModifier &&
                currentActions.onZoomIn !== undefined
            ) {
                event.preventDefault()
                event.stopPropagation()
                currentActions.onZoomIn()
            } else if (
                event.key === MEDIA_VIEWER_SHORTCUTS.zoomReset &&
                !hasModifier &&
                currentActions.onZoomReset !== undefined
            ) {
                event.preventDefault()
                event.stopPropagation()
                currentActions.onZoomReset()
            } else if (
                event.key.toLowerCase() === MEDIA_VIEWER_SHORTCUTS.fullscreen.toLowerCase() &&
                !event.shiftKey &&
                !hasModifier &&
                currentActions.onFullscreenToggle !== undefined
            ) {
                event.preventDefault()
                event.stopPropagation()
                currentActions.onFullscreenToggle()
            }
        }

        window.addEventListener('keydown', handleKeyDown, true)
        return () => window.removeEventListener('keydown', handleKeyDown, true)
    }, [enabled])
}
