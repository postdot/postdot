import { useState } from 'react'
import { View } from 'react-native'

import { PasswordField } from '../components/account/PasswordField'
import { providerLabel } from '../components/brand/provider-brand-marks'
import { ProviderLogo } from '../components/brand/ProviderLogo'
import { FormBody, useSending } from '../components/FormBody'
import { Page } from '../components/PageState'
import { Disclosure } from '../components/primitives/Disclosure'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { MutedText } from '../components/ui'
import {
    applicationPlatforms,
    isPlatform,
    type ApplicationPlatform,
    type PlatformId,
} from '../lib/application-platforms'
import {
    addApplication,
    applicationForm,
    applicationInput,
    changeApplication,
    isComplete,
    readApplications,
    type ApplicationForm,
    type NetworkApplication,
    type SetupRow,
} from '../lib/network-applications'
import { queryCache, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'
import { SetupCallback } from './NetworkApplicationsScreen'

/** The application the person made on a network, as that network names its parts. */
export function NetworkApplicationScreen({
    applicationId,
    platform,
    onClose,
}: {
    /** Null makes a new one for `platform`. */
    readonly applicationId: string | null
    readonly platform: string | null
    readonly onClose: () => void
}) {
    const { say, client } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const query = useCachedQuery(
        client === null ? null : queryKeys.installationApplications(),
        () => readApplications(client!)
    )
    return (
        <Page
            title={applicationId === null ? say('provider_apps_new') : say('provider_apps_edit')}
            onClose={requestClose}
            query={query}>
            {({ applications, providers }) => {
                const saved = applications.find(({ id }) => id === applicationId) ?? null
                const network = saved?.providerId ?? platform
                if (!isPlatform(network) || (applicationId !== null && saved === null))
                    return (
                        <View style={{ padding: 20 }}>
                            <MutedText>{say('api_not_found')}</MutedText>
                        </View>
                    )
                return (
                    <ApplicationFields
                        platform={network}
                        saved={saved}
                        setup={providers.find(({ providerId }) => providerId === network) ?? null}
                        onClose={onClose}
                        setGuard={setGuard}
                    />
                )
            }}
        </Page>
    )
}

function ApplicationFields({
    platform,
    saved,
    setup,
    onClose,
    setGuard,
}: {
    readonly platform: PlatformId
    readonly saved: NetworkApplication | null
    readonly setup: SetupRow | null
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, client } = useApp()
    // What is being written is never replaced by an answer that comes later.
    const [began] = useState(saved)
    const [form, setForm] = useState(() => applicationForm(saved))
    const { busy, error, send } = useSending(caught => say(refusalWord(caught)))
    const dirty = JSON.stringify(form) !== JSON.stringify(applicationForm(began))
    useUnsavedBack({ dirty, busy, onClose, setGuard })
    const update = (change: Partial<ApplicationForm>) => setForm(now => ({ ...now, ...change }))
    const network: ApplicationPlatform = applicationPlatforms[platform]
    const secretLabel = say(network.secretLabel ?? studioKey('provider_apps_client_secret'))

    const save = () =>
        void send(async () => {
            const input = applicationInput(platform, form)
            if (began === null) await addApplication(client!, platform, input)
            else await changeApplication(client!, began.id, input)
            queryCache.invalidate(queryKeys.installationApplications())
            showToast(began === null ? say('provider_apps_created') : say('provider_apps_updated'))
            onClose()
        })

    return (
        <FormBody
            error={error}
            busy={busy}
            label={began === null ? say('provider_apps_create') : say('common_save')}
            canSave={(dirty && isComplete(platform, form, began)) || undefined}
            onSave={save}>
            <View style={{ gap: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <ProviderLogo profileId={platform} size={24} />
                    <MutedText>{providerLabel(platform)}</MutedText>
                </View>
                {setup === null ? null : (
                    <Disclosure label={say('provider_setup_title')}>
                        <View style={{ gap: 20 }}>
                            <SetupCallback row={setup} />
                        </View>
                    </Disclosure>
                )}
                <TextField
                    label={say('provider_apps_name')}
                    placeholder={say('provider_apps_name_placeholder')}
                    value={form.name}
                    autoCapitalize="sentences"
                    editable={!busy}
                    onChangeText={name => update({ name })}
                />
                {network.kind === 'secret' ? (
                    <>
                        <TextField
                            label={say(network.clientLabel ?? studioKey('provider_apps_client_id'))}
                            placeholder={
                                network.numeric === true
                                    ? '123456789012345'
                                    : say('provider_apps_client_id_placeholder')
                            }
                            value={form.clientId}
                            keyboardType={network.numeric === true ? 'number-pad' : 'default'}
                            ltr
                            editable={!busy}
                            onChangeText={clientId => update({ clientId })}
                        />
                        <View style={{ gap: 8 }}>
                            <PasswordField
                                label={secretLabel}
                                value={form.clientSecret}
                                editable={!busy}
                                onChangeText={clientSecret => update({ clientSecret })}
                            />
                            {began?.hasClientSecret === true ? (
                                <MutedText>{say('provider_apps_secret_keep')}</MutedText>
                            ) : null}
                        </View>
                    </>
                ) : (
                    <>
                        <View style={{ gap: 8 }}>
                            <GroupedSection>
                                <MenuRow
                                    label={say('provider_apps_bluesky_oauth_mode')}
                                    detail={
                                        form.local
                                            ? say('provider_apps_bluesky_oauth_mode_loopback')
                                            : say('provider_apps_bluesky_oauth_mode_web')
                                    }
                                    disabled={busy}
                                    groups={[
                                        [
                                            {
                                                id: 'loopback',
                                                label: say(
                                                    'provider_apps_bluesky_oauth_mode_loopback'
                                                ),
                                                selected: form.local,
                                                onPress: () => update({ local: true }),
                                            },
                                            {
                                                id: 'web',
                                                label: say('provider_apps_bluesky_oauth_mode_web'),
                                                selected: !form.local,
                                                onPress: () => update({ local: false }),
                                            },
                                        ],
                                    ]}
                                />
                            </GroupedSection>
                            <MutedText>
                                {form.local
                                    ? say('provider_apps_bluesky_loopback_help')
                                    : say('provider_apps_bluesky_web_help')}
                            </MutedText>
                        </View>
                        {form.local ? null : (
                            <TextField
                                label={say('provider_apps_client_metadata_url')}
                                placeholder="https://example.com/client-metadata.json"
                                value={form.metadataUrl}
                                keyboardType="url"
                                ltr
                                editable={!busy}
                                onChangeText={metadataUrl => update({ metadataUrl })}
                            />
                        )}
                        <TextField
                            label={say('provider_apps_handle_resolver')}
                            value={form.handleResolver}
                            keyboardType="url"
                            ltr
                            editable={!busy}
                            onChangeText={handleResolver => update({ handleResolver })}
                        />
                    </>
                )}
            </View>
            <GroupedSection>
                {network.options.map(({ field, label, hint, needs }) => (
                    <SwitchRow
                        key={field}
                        label={say(label)}
                        hint={say(hint)}
                        value={form[field] && (needs === undefined || form[needs])}
                        disabled={busy || (needs !== undefined && !form[needs])}
                        onChange={on => update({ [field]: on })}
                    />
                ))}
                <SwitchRow
                    label={say('provider_apps_default')}
                    value={form.isDefault}
                    // Another one takes the place of the default; nothing takes it away.
                    disabled={busy || began?.isDefault === true}
                    onChange={isDefault => update({ isDefault })}
                />
            </GroupedSection>
        </FormBody>
    )
}
