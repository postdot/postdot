import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-gif-settings'] as const
type Settings = Awaited<ReturnType<typeof api.getGifSettings>>

const apiKeyMaxLength = 512

/**
 * The GIF picker setting: the self-hoster's own provider key and the switch.
 *
 * Off until a key is saved, because whoever registers the key is the party bound by that
 * provider's terms. Postdot ships no key and shares none between installations.
 */
export function GifSettings() {
    useLanguage()
    const query = useQuery({ queryKey, queryFn: () => api.getGifSettings() })

    return (
        <SettingsSection
            id="gif-settings"
            info={m.gif_settings_terms()}
            title={m.gif_settings_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.gif_settings_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <GifSettingsForm key={JSON.stringify(query.data)} settings={query.data} />
            )}
        </SettingsSection>
    )
}

function GifSettingsForm({ settings }: { readonly settings: Settings }) {
    const client = useQueryClient()
    const router = useRouter()
    const [enabled, setEnabled] = useState(settings.enabled)
    const [value, setValue] = useState('')
    const apiKey = value.trim()
    // The switch applies at once; the key waits for the save bar.
    const changed = apiKey !== ''
    // Searching needs a saved key: until one exists the switch stays disabled rather than
    // saving an enabled state the API refuses.
    const hasSavedKey = settings.hasApiKey
    const save = useMutation({
        mutationFn: (input: { enabled: boolean; apiKey?: string | null }) =>
            api.saveGifSettings(input),
        onSuccess: saved => {
            client.setQueryData(queryKey, saved)
            void router.invalidate()
            toast.add({
                id: 'installation-settings-saved',
                title: m.gif_settings_saved(),
                type: 'success',
            })
        },
    })

    function toggleEnabled(next: boolean) {
        if (save.isPending || (!hasSavedKey && next)) return
        const previous = enabled
        setEnabled(next)
        save.mutate(
            { enabled: next },
            {
                onError: () => setEnabled(previous),
            }
        )
    }

    return (
        <form
            id="gif-settings-form"
            noValidate
            onSubmit={event => {
                event.preventDefault()
                if (apiKey !== '' && !save.isPending) {
                    setValue('')
                    save.mutate({ enabled, apiKey })
                }
            }}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            checked={enabled}
                            disabled={save.isPending || !hasSavedKey}
                            id="gif-settings-enabled"
                            onCheckedChange={toggleEnabled}
                        />
                    }
                    description={m.gif_settings_enable_description()}
                    htmlFor="gif-settings-enabled"
                    title={m.gif_settings_enable()}
                />
                <div className="space-y-3 px-4 py-3">
                    <Field>
                        <FieldLabel htmlFor="gif-settings-api-key">
                            {m.gif_settings_api_key()}
                        </FieldLabel>
                        <Input
                            aria-describedby="gif-settings-api-key-hint"
                            autoCapitalize="none"
                            autoComplete="off"
                            disabled={save.isPending}
                            id="gif-settings-api-key"
                            maxLength={apiKeyMaxLength}
                            onChange={event => setValue(event.target.value)}
                            placeholder={hasSavedKey ? m.gif_settings_api_key_stored() : undefined}
                            spellCheck={false}
                            type="password"
                            value={value}
                        />
                        <FieldDescription id="gif-settings-api-key-hint">
                            {m.gif_settings_api_key_hint()}
                        </FieldDescription>
                    </Field>
                    <a
                        className="text-link text-sm underline underline-offset-2"
                        href={settings.attributionUrl}
                        rel="noreferrer"
                        target="_blank">
                        {m.gif_settings_provider_link()}
                    </a>
                </div>
            </SettingsCard>
            {save.isError ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {formatApiError(save.error)}
                </p>
            ) : null}
            {changed ? (
                <UnsavedChangesBar
                    error={save.isError ? formatApiError(save.error) : null}
                    message={m.common_unsaved_changes()}
                    pending={save.isPending}
                    onSave={() => submitForm('gif-settings-form')}
                    onDiscard={() => {
                        save.reset()
                        setValue('')
                        setEnabled(settings.enabled)
                    }}
                />
            ) : null}
        </form>
    )
}
