import { useNavigation } from 'expo-router'
import { useCallback, useEffect, useRef } from 'react'
import { BackHandler } from 'react-native'

import { askBefore } from './ask'
import { useApp } from './state'

/** Connects a screen's header Back action to an inner form's unsaved-changes guard. */
export function useCloseGuard(onClose: () => void) {
    const guard = useRef<(() => void) | null>(null)
    const requestClose = useCallback(() => {
        if (guard.current !== null) guard.current()
        else onClose()
    }, [onClose])
    const setGuard = useCallback((next: (() => void) | null) => {
        guard.current = next
    }, [])
    return { requestClose, setGuard }
}

/**
 * Prevents silent loss of unsaved edits from the header Back button, Android Back key,
 * or swipe-back gesture. Asks with `askBefore` whenever `dirty` is true.
 */
export function useUnsavedBack({
    dirty,
    busy,
    onClose,
    setGuard,
}: {
    readonly dirty: boolean
    readonly busy: boolean
    readonly onClose: () => void
    readonly setGuard?: (next: (() => void) | null) => void
}): () => void {
    const { say } = useApp()
    const navigation = useNavigation()

    const requestClose = useCallback(() => {
        if (busy) return
        if (!dirty) {
            onClose()
            return
        }
        askBefore(
            {
                title: say('image_discard_title'),
                detail: say('common_unsaved_changes'),
                yes: say('editor_discard_changes'),
                no: say('image_keep_editing_button'),
            },
            onClose
        )
    }, [busy, dirty, onClose, say])

    useEffect(() => {
        if (setGuard === undefined) return
        setGuard(requestClose)
        return () => setGuard(null)
    }, [requestClose, setGuard])

    useEffect(() => {
        navigation.setOptions({ gestureEnabled: !dirty && !busy })
        return () => {
            navigation.setOptions({ gestureEnabled: true })
        }
    }, [busy, dirty, navigation])

    useEffect(() => {
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            if (busy) return true
            if (!dirty) return false
            requestClose()
            return true
        })
        return () => subscription.remove()
    }, [busy, dirty, requestClose])

    return requestClose
}
