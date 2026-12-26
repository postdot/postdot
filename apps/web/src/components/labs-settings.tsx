import { Badge } from '@postdot/ui/components/badge'
import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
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
import { StatusText } from '@/components/status-text'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-labs-settings'] as const

type LabsSettingsData = Awaited<ReturnType<typeof api.getLabsSettings>>

const browserReadinessLabels = {
    connected: m.labs_browser_connected,
    not_configured: m.labs_browser_not_configured,
    unreachable: m.labs_browser_unreachable,
}

function browserReadinessError(
    error: NonNullable<NonNullable<LabsSettingsData['browserReadiness']>['lastError']>
) {
    switch (error.code) {
        case 'invalid_response':
            return m.labs_browser_invalid_response()
        case 'token_rejected':
            return m.labs_browser_token_rejected()
        case 'http_error':
            return error.httpStatus === undefined
                ? error.message
                : m.labs_browser_http_error({ status: error.httpStatus })
        case 'timeout':
            return m.labs_browser_timeout()
        case 'connection_failed':
            return m.labs_browser_connection_failed()
        default:
            return error.message
    }
}

/** Studio copy for known features. Other features use the API copy. */
const featureCopy: Record<
    string,
    { readonly name: () => string; readonly description: () => string }
> = {
    'assistant-web-search': {
        name: m.labs_feature_assistant_web_search_name,
        description: m.labs_feature_assistant_web_search_description,
    },
    'shared-assistant-conversations': {
        name: m.shared_labs_name,
        description: m.shared_labs_description,
    },
    'assistant-browser': {
        name: m.labs_feature_assistant_browser_name,
        description: m.labs_feature_assistant_browser_description,
    },
    'assistant-lent-tab': {
        name: m.labs_feature_lent_tab_title,
        description: m.labs_feature_lent_tab_description,
    },
    'studio-page-tools': {
        name: m.labs_feature_page_tools_title,
        description: m.labs_feature_page_tools_description,
    },
    'assistant-media-generation': {
        name: m.labs_feature_image_generation_title,
        description: m.labs_feature_image_generation_description,
    },
}

/**
 * Runtime switches for experimental Labs features. Toggling a switch takes effect at once
 * without a redeploy and refreshes Studio's access state so gated surfaces appear or hide.
 */
export function LabsSettings() {
    useLanguage()
    const query = useQuery({
        queryKey,
        queryFn: api.getLabsSettings,
        refetchInterval: 10_000,
    })
    return (
        <SettingsSection
            info={m.labs_settings_description()}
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

const browserAccessChoices = [
    { access: 'editors' as const, label: m.labs_browser_access_editors },
    { access: 'owners' as const, label: m.labs_browser_access_owners },
]

function LabsSettingsList({ data }: { readonly data: LabsSettingsData }) {
    // A response without the setting (an older API, a partial mock) reads as
    // the decided default instead of crashing the whole section.
    const currentBrowserAccess = data.browserAccess?.access ?? 'editors'
    const client = useQueryClient()
    const router = useRouter()
    const [pendingId, setPendingId] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)

    async function save(
        features: readonly { readonly id: string; readonly enabled: boolean }[],
        browserAccess?: 'editors' | 'owners'
    ) {
        const saved = await api.saveLabsSettings(features, browserAccess)
        await client.cancelQueries({ queryKey })
        client.setQueryData(queryKey, saved)
        void client.invalidateQueries({ queryKey: ['assistant-status'] })
        void client.invalidateQueries({ queryKey: ['assistant-labs-access'] })
        toast.add({
            id: 'installation-settings-saved',
            title: m.labs_settings_saved(),
            type: 'success',
        })
        // The write already landed; a failed refresh must not roll it back
        // or read as a save error.
        await router.invalidate().catch(() => undefined)
    }

    async function chooseBrowserAccess(access: 'editors' | 'owners') {
        if (pendingId !== null || access === currentBrowserAccess) return
        const previous = client.getQueryData<LabsSettingsData>(queryKey)
        if (previous?.browserAccess) {
            client.setQueryData(queryKey, {
                ...previous,
                browserAccess: { ...previous.browserAccess, access },
            })
        }
        setPendingId('browser-access')
        setError(null)
        try {
            await save([], access)
        } catch (cause) {
            // Roll back only this choice, never a newer value of another field.
            const previousAccess = previous?.browserAccess?.access
            if (previousAccess) {
                client.setQueryData<LabsSettingsData>(queryKey, current =>
                    current?.browserAccess
                        ? {
                              ...current,
                              browserAccess: { ...current.browserAccess, access: previousAccess },
                          }
                        : current
                )
            }
            setError(formatApiError(cause))
        } finally {
            setPendingId(null)
        }
    }

    async function toggle(featureId: string, enabled: boolean) {
        if (pendingId !== null) return
        const previous = client.getQueryData<LabsSettingsData>(queryKey)
        if (previous) {
            client.setQueryData(queryKey, {
                ...previous,
                features: previous.features.map(feature =>
                    feature.id === featureId ? { ...feature, enabled } : feature
                ),
            })
        }
        setPendingId(featureId)
        setError(null)
        try {
            await save([{ id: featureId, enabled }])
        } catch (cause) {
            // Roll back only this feature, never a newer value of another field.
            const previousEnabled =
                previous?.features.find(feature => feature.id === featureId)?.enabled ?? !enabled
            client.setQueryData<LabsSettingsData>(queryKey, current =>
                current
                    ? {
                          ...current,
                          features: current.features.map(feature =>
                              feature.id === featureId
                                  ? { ...feature, enabled: previousEnabled }
                                  : feature
                          ),
                      }
                    : current
            )
            setError(formatApiError(cause))
        } finally {
            setPendingId(null)
        }
    }

    const browserAccessRow = (
        <SettingsRow
            control={
                <div
                    aria-label={m.labs_browser_access_label()}
                    id="labs-browser-access"
                    className="flex gap-1 rounded-[10px] bg-surface-inset p-1"
                    role="radiogroup">
                    {browserAccessChoices.map(choice => {
                        const checked = currentBrowserAccess === choice.access
                        return (
                            <button
                                key={choice.access}
                                aria-checked={checked}
                                className={
                                    checked
                                        ? 'rounded-[8px] bg-surface-raised px-2.5 py-1 text-sm font-medium'
                                        : 'rounded-[8px] px-2.5 py-1 text-sm text-muted-foreground hover:bg-surface-raised/60'
                                }
                                disabled={pendingId !== null}
                                onClick={() => void chooseBrowserAccess(choice.access)}
                                role="radio"
                                type="button">
                                {choice.label()}
                            </button>
                        )
                    })}
                </div>
            }
            description={m.labs_browser_access_description()}
            htmlFor="labs-browser-access"
            icon={<FlaskIcon />}
            title={m.labs_browser_access_label()}
        />
    )

    if (data.features.length === 0) {
        return (
            <div data-labs-settings="true">
                <SettingsCard>
                    <SettingsRow icon={<FlaskIcon />} title={m.labs_settings_empty()} />
                </SettingsCard>
                <SettingsCard>{browserAccessRow}</SettingsCard>
                {error ? (
                    <p className="mt-2 text-sm text-state-failed" role="alert">
                        {error}
                    </p>
                ) : null}
            </div>
        )
    }

    return (
        <div data-labs-settings="true">
            <SettingsCard>{browserAccessRow}</SettingsCard>
            <SettingsCard>
                {data.features.map(feature => {
                    const readiness =
                        feature.id === 'assistant-browser' ? data.browserReadiness : undefined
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
                                readiness ? (
                                    <span className="block space-y-1">
                                        <span className="block" role="status">
                                            <StatusText
                                                className="whitespace-normal"
                                                tone={
                                                    readiness.state === 'connected'
                                                        ? 'positive'
                                                        : 'attention'
                                                }>
                                                {browserReadinessLabels[readiness.state]?.() ??
                                                    readiness.label}
                                            </StatusText>
                                            {readiness.lastError ? (
                                                <span className="block">
                                                    {browserReadinessError(readiness.lastError)}
                                                </span>
                                            ) : null}
                                        </span>
                                        <a
                                            className="text-link underline underline-offset-2"
                                            href={readiness.setupUrl}
                                            rel="noreferrer"
                                            target="_blank">
                                            {m.labs_browser_setup_guide()}
                                        </a>
                                    </span>
                                ) : undefined
                            }
                            htmlFor={switchId}
                            icon={<FlaskIcon />}
                            info={copy?.description() ?? feature.description}
                            title={
                                <span className="flex flex-wrap items-center gap-2">
                                    <span>{name}</span>
                                    <Badge variant="outline">
                                        {m.labs_settings_experimental_badge()}
                                    </Badge>
                                </span>
                            }
                        />
                    )
                })}
            </SettingsCard>
            {error ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {error}
                </p>
            ) : null}
        </div>
    )
}
