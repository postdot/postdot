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
            await client.cancelQueries({ queryKey })
            client.setQueryData(queryKey, saved)
            void client.invalidateQueries({ queryKey: ['assistant-status'] })
            void client.invalidateQueries({ queryKey: ['assistant-labs-access'] })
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
                                <>
                                    <span>{copy?.description() ?? feature.description}</span>{' '}
                                    <span className="text-muted-foreground/80">
                                        {m.labs_settings_experimental_note()}
                                    </span>
                                    {readiness ? (
                                        <span className="mt-2 block space-y-1">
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
                                    ) : null}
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
