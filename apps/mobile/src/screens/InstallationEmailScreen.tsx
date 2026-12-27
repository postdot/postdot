import { useState } from 'react'
import { View } from 'react-native'

import { PasswordField } from '../components/account/PasswordField'
import { FormBody, useSending } from '../components/FormBody'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { askBefore } from '../lib/ask'
import {
    emailForm,
    emailRefusal,
    readEmail,
    saveEmail,
    testEmail,
    testFailure,
    typedPort,
    type EmailForm,
    type EmailSettings,
} from '../lib/installation-email'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** The mail server the installation writes to people with. */
export function InstallationEmailScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, client } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const query = useCachedQuery(client === null ? null : queryKeys.installationEmail(), () =>
        readEmail(client!)
    )
    return (
        <Page title={say('installation_email_title')} onClose={requestClose} query={query}>
            {settings => (
                <EmailFields
                    settings={settings}
                    onSaved={query.mutate}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function EmailFields({
    settings,
    onSaved,
    onClose,
    setGuard,
}: {
    readonly settings: EmailSettings
    readonly onSaved: (saved: EmailSettings) => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, client } = useApp()
    // What is being written is never replaced by an answer that comes later.
    const [saved, setSaved] = useState(settings)
    const [form, setForm] = useState(() => emailForm(settings))
    const { busy, error, setError, send } = useSending(caught => say(emailRefusal(caught)))
    const [testing, setTesting] = useState(false)
    const [refused, setRefused] = useState<string | null>(null)
    const dirty = JSON.stringify(form) !== JSON.stringify(emailForm(saved))
    useUnsavedBack({ dirty, busy, onClose, setGuard })
    // The saved password belongs to one server and one user name.
    const keepsPassword =
        form.host.trim().toLowerCase() === saved.host.trim().toLowerCase() &&
        form.username === saved.username
    const update = (change: Partial<EmailForm>) => {
        setForm(now => ({ ...now, ...change }))
        setRefused(null)
    }

    const save = () =>
        void send(async () => {
            const next = await saveEmail(client!, form)
            setSaved(next)
            setForm(emailForm(next))
            onSaved(next)
            showToast(say('smtp_saved'))
        })
    function askToSave() {
        if (form.enabled && typedPort(form.port) === null)
            return setError(say('api_validation_error'))
        if (form.enabled || !saved.enabled) return save()
        askBefore(
            {
                title: say('smtp_disable_confirm_title'),
                detail: say('smtp_disable_confirm_description'),
                yes: say('smtp_disable_confirm_submit'),
                no: say('common_cancel'),
            },
            save
        )
    }
    async function test() {
        setTesting(true)
        setRefused(null)
        try {
            const failure = testFailure(await testEmail(client!), say)
            if (failure === null) showToast(say('smtp_test_accepted'))
            else setRefused(failure)
        } catch {
            setRefused(say('smtp_test_failed'))
        } finally {
            setTesting(false)
        }
    }

    return (
        <FormBody
            error={error}
            busy={busy}
            label={say('common_save')}
            canSave={dirty}
            onSave={askToSave}>
            {saved.source === 'deployment' ? <MutedText>{say('smtp_deployment')}</MutedText> : null}
            <GroupedSection title={say('smtp_title')}>
                <SwitchRow
                    label={say('smtp_enabled')}
                    hint={say('smtp_description')}
                    value={form.enabled}
                    disabled={busy}
                    onChange={enabled => update({ enabled })}
                />
                {form.enabled ? (
                    <SwitchRow
                        label={say('smtp_secure')}
                        hint={say('smtp_secure_hint')}
                        value={form.secure}
                        disabled={busy}
                        onChange={secure => update({ secure })}
                    />
                ) : null}
            </GroupedSection>
            {form.enabled ? (
                <View style={{ gap: 16 }}>
                    <TextField
                        label={say('smtp_host')}
                        placeholder="smtp.example.com"
                        value={form.host}
                        keyboardType="url"
                        ltr
                        editable={!busy}
                        onChangeText={host => update({ host })}
                    />
                    <TextField
                        label={say('smtp_port')}
                        value={form.port}
                        keyboardType="number-pad"
                        maxLength={5}
                        ltr
                        editable={!busy}
                        onChangeText={port => update({ port })}
                    />
                    <TextField
                        label={say('smtp_from')}
                        value={form.from}
                        keyboardType="email-address"
                        ltr
                        editable={!busy}
                        onChangeText={from => update({ from })}
                    />
                    <TextField
                        label={say('smtp_username')}
                        value={form.username}
                        ltr
                        editable={!busy}
                        onChangeText={username => update({ username })}
                    />
                    <View style={{ gap: 8 }}>
                        <PasswordField
                            label={say('smtp_password')}
                            value={form.password ?? ''}
                            editable={!busy}
                            onChangeText={typed => update({ password: typed || undefined })}
                        />
                        {saved.hasPassword && form.password === undefined ? (
                            <>
                                {keepsPassword ? (
                                    <MutedText>{say('smtp_password_saved')}</MutedText>
                                ) : null}
                                <ActionButton
                                    variant="secondary"
                                    label={say('smtp_clear_password')}
                                    disabled={busy}
                                    onPress={() => update({ password: null, username: '' })}
                                />
                            </>
                        ) : null}
                    </View>
                    {refused === null ? null : <ErrorBanner message={refused} />}
                    {dirty ? (
                        <MutedText>{say('smtp_save_hint')}</MutedText>
                    ) : (
                        <ActionButton
                            variant="secondary"
                            label={say('smtp_test')}
                            loading={testing}
                            onPress={() => void test()}
                        />
                    )}
                </View>
            ) : null}
        </FormBody>
    )
}
