import { useState } from 'react'
import { Linking, Text, View } from 'react-native'

import {
    confirmTwoFactor,
    isWrongCode,
    isWrongPassword,
    newBackupCodes,
    setupKey,
    startTwoFactor,
    turnOffTwoFactor,
    type TwoFactorStart,
} from '../../lib/account'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { ActionButton } from '../primitives/ActionButton'
import { BottomSheet } from '../primitives/BottomSheet'
import { TextField } from '../primitives/TextField'
import { SecretBox } from '../SecretBox'
import { showToast } from '../Toast'
import { ErrorBanner, MutedText } from '../ui'
import { PasswordField } from './PasswordField'

/** Runs one step at a time and keeps what was refused beside it. */
function useStep() {
    const { say } = useApp()
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    async function step(work: () => Promise<void>, refusal?: (caught: unknown) => string | null) {
        if (busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
        } catch (caught) {
            setError(
                refusal?.(caught) ??
                    (isWrongPassword(caught)
                        ? say('two_factor_error_password')
                        : say('two_factor_error_generic'))
            )
        } finally {
            setBusy(false)
        }
    }
    return { busy, error, step, setError }
}

/** The password, asked again before the second step is touched. */
function PasswordStep({
    note,
    label,
    destructive = false,
    busy,
    error,
    onPassword,
}: {
    readonly note: string
    readonly label: string
    readonly destructive?: boolean
    readonly busy: boolean
    readonly error: string | null
    readonly onPassword: (password: string) => void
}) {
    const { say } = useApp()
    const [password, setPassword] = useState('')
    const [empty, setEmpty] = useState(false)
    const send = () => {
        setEmpty(password === '')
        if (password !== '') onPassword(password)
    }
    const problem = empty ? say('account_password_required') : error
    return (
        <View style={{ gap: 14 }}>
            <MutedText>{note}</MutedText>
            <PasswordField
                label={say('account_current_password')}
                value={password}
                onChangeText={setPassword}
                editable={!busy}
                submit="go"
                onSubmit={send}
            />
            {problem === null ? null : <ErrorBanner message={problem} />}
            <ActionButton
                variant={destructive ? 'destructive' : 'primary'}
                label={label}
                loading={busy}
                onPress={send}
            />
        </View>
    )
}

function BackupCodes({
    codes,
    onDone,
}: {
    readonly codes: readonly string[]
    readonly onDone: () => void
}) {
    const { say } = useApp()
    return (
        <View style={{ gap: 14 }}>
            <MutedText>{say('two_factor_backup_codes_warning')}</MutedText>
            <SecretBox text={codes.join('\n')} columns={2} />
            <ActionButton label={say('common_done')} onPress={onDone} />
        </View>
    )
}

/**
 * The password, then the authenticator app of this same phone, then the backup codes. Leaving
 * for the other app keeps the sheet; closing it forgets the key.
 */
export function TwoFactorSetupSheet({
    onClose,
    onChanged,
}: {
    readonly onClose: () => void
    readonly onChanged: () => void
}) {
    const { say, t, theme, locale, connection, renewSession } = useApp()
    const { busy, error, step, setError } = useStep()
    const [started, setStarted] = useState<TwoFactorStart | null>(null)
    const [code, setCode] = useState('')
    const [confirmed, setConfirmed] = useState(false)
    if (connection === null) return null

    const confirm = () => {
        if (code.length !== 6) return setError(say('two_factor_error_code'))
        void step(
            async () => {
                await renewSession(() => confirmTwoFactor(connection, code))
                setConfirmed(true)
                onChanged()
            },
            caught => (isWrongCode(caught) ? say('two_factor_error_code') : null)
        )
    }
    const key = started === null ? '' : setupKey(started.address)
    return (
        <BottomSheet
            visible
            onClose={onClose}
            // The codes are shown once: they leave with a button, not with a slip of the finger.
            canDismiss={() => !busy && !confirmed}
            title={
                confirmed ? say('two_factor_backup_codes_title') : say('two_factor_setup_title')
            }>
            {started === null ? (
                <PasswordStep
                    note={say('two_factor_setup_password_description')}
                    label={say('common_continue')}
                    busy={busy}
                    error={error}
                    onPassword={password =>
                        void step(async () =>
                            setStarted(await startTwoFactor(connection, password))
                        )
                    }
                />
            ) : confirmed ? (
                <BackupCodes
                    codes={started.backupCodes}
                    onDone={() => {
                        onClose()
                        showToast(say('two_factor_enabled_notice'))
                    }}
                />
            ) : (
                <View style={{ gap: 14 }}>
                    <MutedText>{t('totp_steps')}</MutedText>
                    <ActionButton
                        variant="secondary"
                        icon="shield"
                        label={t('totp_open_app')}
                        onPress={() =>
                            void Linking.openURL(started.address).catch(() =>
                                setError(t('totp_no_app'))
                            )
                        }
                    />
                    <View style={{ gap: 8 }}>
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 13,
                            }}>
                            {say('two_factor_setup_key_label')}
                        </Text>
                        <SecretBox text={key} shown={key.replace(/(.{4})(?=.)/gu, '$1 ')} />
                    </View>
                    <TextField
                        label={say('two_factor_code_label')}
                        value={code}
                        onChangeText={typed => {
                            setCode(typed.replace(/\D/gu, '').slice(0, 6))
                            setError(null)
                        }}
                        placeholder="000000"
                        keyboardType="number-pad"
                        autoComplete="one-time-code"
                        editable={!busy}
                        ltr
                        submit="go"
                        onSubmit={confirm}
                    />
                    {error === null ? null : <ErrorBanner message={error} />}
                    <ActionButton
                        label={say('two_factor_confirm_enable')}
                        loading={busy}
                        onPress={confirm}
                    />
                </View>
            )}
        </BottomSheet>
    )
}

/** Ten new codes, which stop the previous ones. */
export function BackupCodesSheet({ onClose }: { readonly onClose: () => void }) {
    const { say, connection } = useApp()
    const { busy, error, step } = useStep()
    const [codes, setCodes] = useState<readonly string[] | null>(null)
    if (connection === null) return null
    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy && codes === null}
            title={
                codes === null
                    ? say('two_factor_new_codes_title')
                    : say('two_factor_backup_codes_title')
            }>
            {codes === null ? (
                <PasswordStep
                    note={say('two_factor_new_codes_description')}
                    label={say('two_factor_new_codes_submit')}
                    busy={busy}
                    error={error}
                    onPassword={password =>
                        void step(async () => setCodes(await newBackupCodes(connection, password)))
                    }
                />
            ) : (
                <BackupCodes codes={codes} onDone={onClose} />
            )}
        </BottomSheet>
    )
}

export function TwoFactorOffSheet({
    required,
    onClose,
    onChanged,
}: {
    /** The installation asks everyone for it: it has to be set up again at once. */
    readonly required: boolean
    readonly onClose: () => void
    readonly onChanged: () => void
}) {
    const { say, connection, renewSession } = useApp()
    const { busy, error, step } = useStep()
    if (connection === null) return null
    return (
        <BottomSheet
            visible
            onClose={onClose}
            canDismiss={() => !busy}
            title={say('two_factor_disable_title')}>
            <PasswordStep
                destructive
                note={[
                    say('two_factor_disable_description'),
                    ...(required ? [say('two_factor_disable_required_note')] : []),
                ].join('\n\n')}
                label={say('two_factor_turn_off')}
                busy={busy}
                error={error}
                onPassword={password =>
                    void step(async () => {
                        await renewSession(() => turnOffTwoFactor(connection, password))
                        onChanged()
                        onClose()
                        showToast(say('two_factor_disabled_notice'))
                    })
                }
            />
        </BottomSheet>
    )
}
