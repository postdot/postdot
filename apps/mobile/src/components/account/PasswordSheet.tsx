import { useState } from 'react'
import { View } from 'react-native'

import { changePassword, isWrongPassword, passwordProblem } from '../../lib/account'
import { useApp } from '../../lib/state'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'
import { PasswordField } from './PasswordField'

/** A new password. Every other session is closed, and this phone goes on with a new one. */
export function PasswordSheet({ onClose }: { readonly onClose: () => void }) {
    const { say, connection, renewSession } = useApp()
    const [current, setCurrent] = useState('')
    const [next, setNext] = useState('')
    const [again, setAgain] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)

    async function save() {
        if (busy || connection === null) return
        const problem = passwordProblem(current, next, again)
        if (problem !== null) return setError(say(problem))
        setBusy(true)
        setError(null)
        try {
            await renewSession(() => changePassword(connection, current, next))
            onClose()
            showToast(say('account_password_changed'))
        } catch (caught) {
            setError(
                isWrongPassword(caught)
                    ? say('account_password_invalid')
                    : say('account_password_failed')
            )
        } finally {
            setBusy(false)
        }
    }

    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('account_change_password')}>
            <View style={{ gap: 14 }}>
                <MutedText>{say('account_password_consequence')}</MutedText>
                <PasswordField
                    label={say('account_current_password')}
                    value={current}
                    onChangeText={setCurrent}
                    editable={!busy}
                />
                <PasswordField
                    label={say('account_new_password')}
                    value={next}
                    onChangeText={setNext}
                    editable={!busy}
                />
                <PasswordField
                    label={say('account_confirm_password')}
                    value={again}
                    onChangeText={setAgain}
                    editable={!busy}
                    submit="go"
                    onSubmit={() => void save()}
                />
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    label={say('account_change_password')}
                    loading={busy}
                    onPress={() => void save()}
                />
            </View>
        </BottomSheet>
    )
}
