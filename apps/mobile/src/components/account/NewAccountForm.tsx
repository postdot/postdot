import { useState } from 'react'
import { View } from 'react-native'

import type { NewAccount } from '../../lib/join'
import { useApp } from '../../lib/state'
import { ActionButton } from '../primitives/ActionButton'
import { TextField } from '../primitives/TextField'
import { ErrorBanner } from '../ui'
import { PasswordField } from './PasswordField'

type Field = 'name' | 'email' | 'password' | 'token'

/** Who somebody new is, and how they sign in from now on. */
export function NewAccountForm({
    email,
    onEmail,
    password,
    onPassword,
    invitedEmail = null,
    asksToken = false,
    busy,
    error,
    onSubmit,
}: {
    readonly email: string
    readonly onEmail: (email: string) => void
    readonly password: string
    readonly onPassword: (password: string) => void
    /** The only address the invitation lets in. */
    readonly invitedEmail?: string | null
    /** The first account of an installation that printed a token when it started. */
    readonly asksToken?: boolean
    readonly busy: boolean
    readonly error: string | null
    readonly onSubmit: (account: NewAccount, token: string) => void
}) {
    const { say } = useApp()
    const [name, setName] = useState('')
    const [token, setToken] = useState('')
    const [wrong, setWrong] = useState<Partial<Record<Field, string>>>({})
    const address = (invitedEmail ?? email).trim()

    const typed = (field: Field, change: (value: string) => void) => (value: string) => {
        change(value)
        setWrong(({ [field]: _known, ...others }) => others)
    }
    function submit() {
        if (busy) return
        // Every field says what it lacks at once, so the form is corrected in one go.
        const found: Partial<Record<Field, string>> = {
            ...(name.trim() === '' ? { name: say('auth_name_required') } : {}),
            ...(address === ''
                ? { email: say('auth_email_required') }
                : /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(address)
                  ? {}
                  : { email: say('auth_email_invalid') }),
            ...(password === ''
                ? { password: say('auth_password_required') }
                : password.length < 8
                  ? { password: say('auth_password_too_short') }
                  : {}),
            ...(asksToken && token.trim() === ''
                ? { token: say('auth_setup_invalid_bootstrap_token') }
                : {}),
        }
        setWrong(found)
        if (Object.keys(found).length === 0) onSubmit({ name, email: address, password }, token)
    }

    return (
        <View style={{ gap: 16 }}>
            <TextField
                label={say('auth_name')}
                value={name}
                onChangeText={typed('name', setName)}
                error={wrong.name}
                autoComplete="name"
                autoCapitalize="sentences"
                editable={!busy}
                testID="new-name"
            />
            <TextField
                label={say('auth_email')}
                value={invitedEmail ?? email}
                onChangeText={typed('email', onEmail)}
                error={wrong.email}
                keyboardType="email-address"
                autoComplete="email"
                editable={!busy && invitedEmail === null}
                ltr
                testID="new-email"
            />
            <PasswordField
                label={say('auth_password')}
                value={password}
                onChangeText={typed('password', onPassword)}
                autoComplete="new-password"
                editable={!busy}
                {...(wrong.password === undefined ? {} : { error: wrong.password })}
                {...(asksToken ? {} : { submit: 'go' as const, onSubmit: submit })}
            />
            {asksToken ? (
                <PasswordField
                    label={say('auth_bootstrap_token')}
                    hint={say('auth_bootstrap_token_hint')}
                    value={token}
                    onChangeText={typed('token', setToken)}
                    autoComplete="off"
                    editable={!busy}
                    {...(wrong.token === undefined ? {} : { error: wrong.token })}
                    submit="go"
                    onSubmit={submit}
                />
            ) : null}
            {error === null ? null : <ErrorBanner message={error} />}
            <ActionButton
                label={say('auth_create_account_button')}
                loading={busy}
                disabled={busy}
                onPress={submit}
            />
        </View>
    )
}
