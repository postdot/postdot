import { useSyncExternalStore } from 'react'

const reducedMotionQuery = '(prefers-reduced-motion: reduce)'

function subscribe(onChange: () => void): () => void {
    const media = window.matchMedia(reducedMotionQuery)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
}

function getSnapshot(): boolean {
    return window.matchMedia(reducedMotionQuery).matches
}

function getServerSnapshot(): boolean {
    return false
}

/** Whether the visitor asked the operating system for reduced motion. */
export function useReducedMotion(): boolean {
    return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
}
