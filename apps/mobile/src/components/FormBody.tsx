import { useState, type ReactNode } from 'react'
import { ScrollView, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { isAuthenticationError } from '../lib/api'
import { useApp } from '../lib/state'
import { ActionButton } from './primitives/ActionButton'
import { ErrorBanner } from './ui'

/** Sends one thing at a time and keeps why it was refused, in the words it is given. */
export function useSending(words: (error: unknown) => string) {
    const { expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    /** Tells whether it went through. */
    async function send(work: () => Promise<void>): Promise<boolean> {
        if (busy) return false
        setBusy(true)
        setError(null)
        try {
            await work()
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(words(caught))
            return false
        } finally {
            setBusy(false)
        }
    }
    return { busy, error, setError, send }
}

/** A page that is filled in: its fields scroll, and the way to save stays above the keyboard. */
export function FormBody({
    error,
    busy,
    label,
    canSave,
    onSave,
    children,
}: {
    readonly error: string | null
    readonly busy: boolean
    readonly label: string
    /** False hides the button: there is nothing to save. Undefined shows it, not ready yet. */
    readonly canSave: boolean | undefined
    readonly onSave: () => void
    readonly children: ReactNode
}) {
    const { theme } = useApp()
    const insets = useSafeAreaInsets()
    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 16, gap: 24, paddingBottom: 32 }}>
                {children}
            </ScrollView>
            {canSave === false && error === null ? null : (
                <View
                    style={{
                        gap: 10,
                        paddingHorizontal: 20,
                        paddingTop: 10,
                        paddingBottom: insets.bottom + 12,
                        backgroundColor: theme.background,
                    }}>
                    {error === null ? null : <ErrorBanner message={error} />}
                    {canSave === false ? null : (
                        <ActionButton
                            label={label}
                            loading={busy}
                            disabled={busy || canSave === undefined}
                            onPress={onSave}
                        />
                    )}
                </View>
            )}
        </KeyboardAvoidingView>
    )
}
