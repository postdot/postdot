import { useEffect, useState } from 'react'
import { BackHandler } from 'react-native'
import { KeyboardController, useKeyboardState } from 'react-native-keyboard-controller'

/**
 * What stands over the page and takes the focus would put the keyboard away, and the page would
 * move under it. Opened while typing, it leaves the focus where it is, and hears Back itself.
 */
export function useKeptKeyboard(
    open: boolean,
    onBack: () => void,
    close: () => void,
    deep = false
) {
    const typing = useKeyboardState(state => state.isVisible)
    const [keepsKeyboard, setKeepsKeyboard] = useState(false)
    useEffect(() => {
        if (!open || (!keepsKeyboard && !deep)) return
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            onBack()
            return true
        })
        return () => back.remove()
    })
    // The button moves down with the keyboard: what was opened over it has lost its place.
    useEffect(() => {
        if (keepsKeyboard && !typing) close()
    }, [keepsKeyboard, typing])
    return {
        keepsKeyboard,
        onOpen: () => setKeepsKeyboard(typing && KeyboardController.isVisible()),
    }
}
