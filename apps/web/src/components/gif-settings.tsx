import { gifProviderAttributions, gifProviders, type GifProvider } from '@postdot/core'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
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

const providerLabels: Record<GifProvider, string> = {
    giphy: 'GIPHY',
    klipy: 'KLIPY',
}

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
    const [provider, setProvider] = useState<GifProvider>(settings.provider)
    const [value, setValue] = useState('')
    const apiKey = value.trim()
    const providerChanged = provider !== settings.provider
    // The switch applies at once; provider/key edits wait for the save bar.
    const changed = apiKey !== '' || providerChanged
    // Searching needs a saved key: until one exists the switch stays disabled rather than
    // saving an enabled state the API refuses.
    const hasSavedKey = settings.hasApiKey && !providerChanged
    const save = useMutation({
        mutationFn: (input: { enabled: boolean; provider?: GifProvider; apiKey?: string | null }) =>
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
            { enabled: next, provider },
            {
                onError: () => setEnabled(previous),
            }
        )
    }

    const providerSiteUrl = gifProviderAttributions[provider].siteUrl

    return (
        <form
            id="gif-settings-form"
            noValidate
            onSubmit={event => {
                event.preventDefault()
                if (changed && !save.isPending) {
                    setValue('')
                    save.mutate({
                        enabled,
                        provider,
                        ...(apiKey !== '' ? { apiKey } : {}),
                    })
                }
            }}>
            <SettingsCard>
                <div className="divide-y divide-border/50">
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
                    <SettingsRow
                        htmlFor="gif-settings-provider"
                        title={m.assistant_settings_provider()}
                        control={
                            <Select
                                items={providerLabels}
                                value={provider}
                                disabled={save.isPending}
                                onValueChange={next => {
                                    if (next !== null) setProvider(next as GifProvider)
                                }}>
                                <SelectTrigger
                                    id="gif-settings-provider"
                                    className="w-44 max-w-full">
                                    <SelectValue />
                                </SelectTrigger>
                                <SelectContent align="end">
                                    {gifProviders.map(id => (
                                        <SelectItem key={id} value={id}>
                                            {providerLabels[id]}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        }
                    />
                    <SettingsRow
                        align="start"
                        htmlFor="gif-settings-api-key"
                        title={m.gif_settings_api_key()}
                        info={m.gif_settings_api_key_hint()}
                        description={
                            <a
                                className="text-link underline underline-offset-2"
                                href={providerSiteUrl}
                                rel="noreferrer"
                                target="_blank">
                                {providerLabels[provider]}
                            </a>
                        }
                        control={
                            <Input
                                autoCapitalize="none"
                                autoComplete="off"
                                className="w-64 max-w-full"
                                dir="ltr"
                                disabled={save.isPending}
                                id="gif-settings-api-key"
                                maxLength={apiKeyMaxLength}
                                onChange={event => setValue(event.target.value)}
                                placeholder={
                                    hasSavedKey ? m.gif_settings_api_key_stored() : undefined
                                }
                                spellCheck={false}
                                type="password"
                                value={value}
                            />
                        }
                    />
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
                        setProvider(settings.provider)
                        setEnabled(settings.enabled)
                    }}
                />
            ) : null}
        </form>
    )
}
