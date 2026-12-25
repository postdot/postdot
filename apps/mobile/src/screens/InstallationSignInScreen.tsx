import { useState } from 'react'
import { View } from 'react-native'

import { PasswordField } from '../components/account/PasswordField'
import { TwoFactorSetupSheet } from '../components/account/TwoFactorSheets'
import { FormBody, useSending } from '../components/FormBody'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { useChange } from '../components/project/use-project-change'
import { SecretBox } from '../components/SecretBox'
import { showToast } from '../components/Toast'
import { MutedText } from '../components/ui'
import { readAccount } from '../lib/account'
import { askBefore } from '../lib/ask'
import {
    readSignIn,
    saveSso,
    setTwoFactorRule,
    ssoForm,
    ssoRefusal,
    type SignIn,
    type SingleSignOnForm,
} from '../lib/installation-sign-in'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** The second step everybody needs, and the provider people may sign in with. */
export function InstallationSignInScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, client } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const query = useCachedQuery(client === null ? null : queryKeys.installationSignIn(), () =>
        readSignIn(client!)
    )
    return (
        <Page title={say('installation_security_title')} onClose={requestClose} query={query}>
            {data => (
                <SignInFields
                    data={data}
                    onSaved={query.mutate}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function SignInFields({
    data,
    onSaved,
    onClose,
    setGuard,
}: {
    readonly data: SignIn
    readonly onSaved: (change: (now: SignIn | undefined) => SignIn) => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, client } = useApp()
    // What is being written is never replaced by an answer that comes later.
    const [saved, setSaved] = useState(data.sso)
    const [form, setForm] = useState(() => ssoForm(data.sso))
    const { busy, error, send } = useSending(caught => ssoRefusal(caught, say))
    const dirty = JSON.stringify(form) !== JSON.stringify(ssoForm(saved))
    useUnsavedBack({ dirty, busy, onClose, setGuard })
    const update = (change: Partial<SingleSignOnForm>) => setForm(now => ({ ...now, ...change }))

    const save = () =>
        void send(async () => {
            const sso = await saveSso(client!, form)
            setSaved(sso)
            setForm(ssoForm(sso))
            onSaved(now => ({ ...(now ?? data), sso }))
            showToast(sso.enabled ? say('sso_saved_enabled') : say('sso_saved_disabled'))
        })
    function askToSave() {
        if (form.enabled || !saved.enabled) return save()
        askBefore(
            {
                title: say('sso_disable_confirm_title'),
                detail: say('sso_disable_confirm_description'),
                yes: say('sso_disable_confirm_submit'),
                no: say('common_cancel'),
            },
            save
        )
    }

    return (
        <FormBody
            error={error}
            busy={busy}
            label={say('common_save')}
            canSave={dirty}
            onSave={askToSave}>
            <TwoFactorRule
                required={data.requireTwoFactor}
                onSaved={requireTwoFactor =>
                    onSaved(now => ({ ...(now ?? data), requireTwoFactor }))
                }
            />
            {saved.source === 'deployment' ? <MutedText>{say('sso_deployment')}</MutedText> : null}
            <GroupedSection title={say('sso_title')}>
                <SwitchRow
                    label={say('sso_enabled')}
                    hint={say('sso_enabled_description')}
                    value={form.enabled}
                    disabled={busy}
                    onChange={enabled => update({ enabled })}
                />
                {form.enabled ? (
                    <SwitchRow
                        label={say('sso_auto_create')}
                        hint={say('sso_auto_create_description')}
                        value={form.allowAutoCreate}
                        disabled={busy}
                        onChange={allowAutoCreate => update({ allowAutoCreate })}
                    />
                ) : null}
            </GroupedSection>
            {form.enabled ? (
                <View style={{ gap: 16 }}>
                    <GroupedSection title={say('sso_callback_url')}>
                        <View style={{ gap: 12, padding: 16 }}>
                            <MutedText>{say('sso_callback_url_hint')}</MutedText>
                            <SecretBox text={saved.callbackUrl} />
                        </View>
                    </GroupedSection>
                    <TextField
                        label={say('sso_issuer')}
                        hint={say('sso_issuer_hint')}
                        placeholder="https://auth.example.com/"
                        value={form.issuerUrl}
                        keyboardType="url"
                        ltr
                        editable={!busy}
                        onChangeText={issuerUrl => update({ issuerUrl })}
                    />
                    <TextField
                        label={say('sso_client_id')}
                        value={form.clientId}
                        ltr
                        editable={!busy}
                        onChangeText={clientId => update({ clientId })}
                    />
                    <View style={{ gap: 8 }}>
                        <PasswordField
                            label={say('sso_client_secret')}
                            value={form.clientSecret ?? ''}
                            editable={!busy}
                            onChangeText={typed => update({ clientSecret: typed || undefined })}
                        />
                        {saved.hasClientSecret && form.clientSecret === undefined ? (
                            <>
                                <MutedText>{say('sso_client_secret_saved')}</MutedText>
                                <ActionButton
                                    variant="secondary"
                                    label={say('sso_client_secret_remove')}
                                    disabled={busy}
                                    onPress={() => update({ clientSecret: null })}
                                />
                            </>
                        ) : null}
                    </View>
                    <TextField
                        label={say('sso_label')}
                        hint={say('sso_label_hint', {
                            button: say('sso_sign_in_with', {
                                provider: form.buttonLabel.trim() || 'Authentik',
                            }),
                        })}
                        placeholder="Authentik"
                        value={form.buttonLabel}
                        maxLength={40}
                        editable={!busy}
                        onChangeText={buttonLabel => update({ buttonLabel })}
                    />
                </View>
            ) : null}
        </FormBody>
    )
}

/** Kept when pressed. Somebody without a second step of their own is offered to set it up first. */
function TwoFactorRule({
    required,
    onSaved,
}: {
    readonly required: boolean
    readonly onSaved: (required: boolean) => void
}) {
    const { say, client, connection } = useApp()
    const session = connection?.credentials.kind === 'cookie'
    const account = useCachedQuery(session ? queryKeys.account() : null, () =>
        readAccount(connection!)
    )
    const [step, setStep] = useState<'choose' | 'set-up' | null>(null)
    const [enrolled, setEnrolled] = useState(false)
    const { busy, change } = useChange(
        // What the account says of the second step depends on this rule.
        () => queryCache.invalidate(queryKeys.access()),
        () => studioKey('security_policy_save_failed')
    )
    const save = (next: boolean) =>
        void change(async () => {
            const saved = await setTwoFactorRule(client!, next)
            setStep(null)
            onSaved(saved.requireTwoFactor)
            showToast(say('security_policy_saved'))
        })
    const askToRequire = () =>
        askBefore(
            {
                destructive: false,
                title: say('security_policy_require_confirm_title'),
                detail: [
                    say('security_policy_require_confirm_description'),
                    say('security_policy_require_confirm_undo'),
                ].join('\n\n'),
                yes: say('security_policy_require_confirm_submit'),
                no: say('common_cancel'),
            },
            () => save(true)
        )
    return (
        <>
            <GroupedSection title={say('security_policy_title')}>
                <SwitchRow
                    label={say('security_policy_require_two_factor')}
                    hint={say('security_policy_require_two_factor_description')}
                    value={required}
                    disabled={busy || account.isLoading}
                    onChange={next => {
                        if (!next) save(false)
                        else if (!enrolled && account.data?.twoFactorEnabled === false)
                            setStep('choose')
                        else askToRequire()
                    }}
                />
            </GroupedSection>
            <BottomSheet
                visible={step === 'choose'}
                onClose={() => setStep(null)}
                canDismiss={() => !busy}
                title={say('security_policy_require_confirm_title')}>
                <View style={{ gap: 14 }}>
                    <MutedText>{say('security_policy_require_confirm_description')}</MutedText>
                    <MutedText>
                        {say('security_policy_require_confirm_admin_not_enrolled')}
                    </MutedText>
                    <MutedText>{say('security_policy_require_confirm_undo')}</MutedText>
                    <ActionButton
                        label={say('security_policy_setup_first')}
                        disabled={busy}
                        onPress={() => setStep('set-up')}
                    />
                    <ActionButton
                        variant="secondary"
                        label={say('security_policy_require_now')}
                        loading={busy}
                        onPress={() => save(true)}
                    />
                </View>
            </BottomSheet>
            {step === 'set-up' ? (
                <TwoFactorSetupSheet
                    onClose={() => {
                        setStep(null)
                        queryCache.invalidate(queryKeys.account())
                        if (enrolled) askToRequire()
                    }}
                    onChanged={() => setEnrolled(true)}
                />
            ) : null}
        </>
    )
}
