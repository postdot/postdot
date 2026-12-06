import { Switch } from '@postdot/ui/components/switch'
import { FlaskIcon } from '@solar-icons/react/linear/flask'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-labs-settings'] as const

type LabsSettingsData = Awaited<ReturnType<typeof api.getLabsSettings>>

/** Studio copy for known features; the API's English text covers any other. */
const featureCopy: Record<
    string,
    { readonly name: () => string; readonly description: () => string }
> = {
    'assistant-web-search': {
        name: m.labs_feature_assistant_web_search_name,
        description: m.labs_feature_assistant_web_search_description,
    },
    'assistant-browser': {
        name: m.labs_feature_assistant_browser_name,
        description: m.labs_feature_assistant_browser_description,
    },
}

/**
 * Runtime switches for experimental Labs features. Toggling a switch takes effect at once
 * without a redeploy and refreshes Studio's access state so gated surfaces appear or hide.
 */
export function LabsSettings() {
    useLanguage()
    const query = useQuery({ queryKey, queryFn: api.getLabsSettings })
    return (
        <SettingsSection
            description={m.labs_settings_description()}
            id="labs-settings"
            title={m.labs_settings_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.labs_settings_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <LabsSettingsList data={query.data} />
            )}
        </SettingsSection>
    )
}

function LabsSettingsList({ data }: { readonly data: LabsSettingsData }) {
    const client = useQueryClient()
    const router = useRouter()
    const [pendingId, setPendingId] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    async function toggle(featureId: string, enabled: boolean) {
        if (pendingId !== null) return
        setPendingId(featureId)
        setError(null)
        setNotice(null)
        try {
            const saved = await api.saveLabsSettings([{ id: featureId, enabled }])
            client.setQueryData(queryKey, saved)
            void client.invalidateQueries({ queryKey: ['assistant-status'] })
            setNotice(m.labs_settings_saved())
            await router.invalidate()
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPendingId(null)
        }
    }

    if (data.features.length === 0) {
        return (
            <div data-labs-settings="true">
                <SettingsCard>
                    <SettingsRow
                        description={m.labs_settings_empty()}
                        icon={<FlaskIcon />}
                        title={m.labs_settings_title()}
                    />
                </SettingsCard>
            </div>
        )
    }

    return (
        <div data-labs-settings="true">
            <SettingsCard>
                {data.features.map(feature => {
                    const switchId = `labs-feature-${feature.id}`
                    const copy = featureCopy[feature.id]
                    const name = copy?.name() ?? feature.name
                    return (
                        <SettingsRow
                            key={feature.id}
                            control={
                                <Switch
                                    aria-label={name}
                                    checked={feature.enabled}
                                    disabled={pendingId !== null}
                                    id={switchId}
                                    onCheckedChange={checked => void toggle(feature.id, checked)}
                                />
                            }
                            description={
                                <>
                                    <span>{copy?.description() ?? feature.description}</span>{' '}
                                    <span className="text-muted-foreground/80">
                                        {m.labs_settings_experimental_note()}
                                    </span>
                                </>
                            }
                            htmlFor={switchId}
                            icon={<FlaskIcon />}
                            title={name}
                        />
                    )
                })}
            </SettingsCard>
            {error ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
            {notice ? (
                <p className="mt-2 text-sm text-state-success" role="status">
                    {notice}
                </p>
            ) : null}
        </div>
    )
}
