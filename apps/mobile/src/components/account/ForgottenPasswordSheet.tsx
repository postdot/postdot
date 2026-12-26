import { useState } from 'react'
import { View } from 'react-native'

import { askPasswordReset, resetProblem } from '../../lib/account'
import { useApp } from '../../lib/state'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { TextField } from '../primitives/TextField'
import { ErrorBanner, MutedText } from '../ui'

/** Asks the server to send the link that opens Studio on a new password. */
export function ForgottenPasswordSheet({
    serverUrl,
    studioUrl,
    email: typed,
    onClose,
}: {
    readonly serverUrl: string
    readonly studioUrl: string
    readonly email: string
    readonly onClose: () => void
}) {
    const { say } = useApp()
    const [email, setEmail] = useState(typed)
    const [busy, setBusy] = useState(false)
    const [sent, setSent] = useState(false)
    const [fieldError, setFieldError] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function send() {
        if (busy) return
        const address = email.trim()
        setError(null)
        if (address === '') return setFieldError(say('auth_email_required'))
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(address))
            return setFieldError(say('auth_email_invalid'))
        setBusy(true)
        try {
            await askPasswordReset(serverUrl, studioUrl, address)
            setSent(true)
        } catch (caught) {
            setError(say(resetProblem(caught)))
        } finally {
            setBusy(false)
        }
    }

    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('auth_password_reset_title')}>
            {sent ? (
                <View style={{ gap: 14 }}>
                    <MutedText>{say('auth_password_reset_requested')}</MutedText>
                    <ActionButton label={say('auth_back_to_sign_in')} onPress={onClose} />
                </View>
            ) : (
                <View style={{ gap: 14 }}>
                    <MutedText>{say('auth_password_reset_description')}</MutedText>
                    <TextField
                        label={say('auth_email')}
                        value={email}
                        onChangeText={value => {
                            setEmail(value)
                            setFieldError(null)
                        }}
                        error={fieldError ?? undefined}
                        keyboardType="email-address"
                        autoComplete="email"
                        ltr
                        testID="reset-email"
                        submit="go"
                        onSubmit={() => void send()}
                    />
                    {error === null ? null : <ErrorBanner message={error} />}
                    <ActionButton
                        label={say('auth_password_reset_send')}
                        loading={busy}
                        onPress={() => void send()}
                    />
                </View>
            )}
        </BottomSheet>
    )
}
