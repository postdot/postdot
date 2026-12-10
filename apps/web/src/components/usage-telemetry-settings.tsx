import { Switch } from '@postdot/ui/components/switch'
import { ChartSquareIcon } from '@solar-icons/react/linear/chart-square'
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
import { formatProjectDate, getBrowserTimeZone } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-usage-telemetry'] as const

/**
 * The weekly usage count switch, its sending state, and the exact next count
 * (SPEC-024). The preview is rebuilt on each load, so it always shows the values
 * a send would carry now.
 */
export function UsageTelemetrySettings() {
    useLanguage()
    const router = useRouter()
    const queryClient = useQueryClient()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    const settings = useQuery({
        queryKey,
        queryFn: api.getUsageTelemetrySettings,
    })

    async function persist(enabled: boolean) {
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            await api.saveUsageTelemetrySettings({ enabled })
            // The save response carries no preview; reload the read so the
            // switch, the sending state and the next count stay in step.
            await queryClient.invalidateQueries({ queryKey })
            await router.invalidate()
            setNotice(m.usage_telemetry_saved())
        } catch (failure) {
            setError(formatApiError(failure))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="usage-telemetry"
            title={m.usage_telemetry_title()}
            description={m.usage_telemetry_description()}>
            {settings.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : settings.isError ? (
                <SettingsErrorState
                    message={m.usage_telemetry_load_failed()}
                    onRetry={() => void settings.refetch()}
                    retryLabel={m.common_try_again()}
                />
            ) : (
                <>
                    <SettingsCard>
                        <SettingsRow
                            control={
                                <Switch
                                    checked={settings.data.savedEnabled}
                                    disabled={pending || settings.data.doNotTrack}
                                    id="usage-telemetry-enabled"
                                    onCheckedChange={checked => void persist(checked)}
                                />
                            }
                            description={m.usage_telemetry_enable_description()}
                            htmlFor="usage-telemetry-enabled"
                            icon={<ChartSquareIcon />}
                            title={m.usage_telemetry_enable()}
                        />
                    </SettingsCard>
                    {/* One status line only: the most relevant reason wins and implies the rest. */}
                    <div className="mt-3">
                        {settings.data.doNotTrack ? (
                            <p className="text-sm text-muted-foreground" role="status">
                                {m.usage_telemetry_do_not_track()}
                            </p>
                        ) : !settings.data.endpointConfigured ? (
                            <p className="text-sm text-muted-foreground" role="status">
                                {m.usage_telemetry_endpoint_unset()}
                            </p>
                        ) : settings.data.lastAttemptStatus === 'failed' &&
                          settings.data.lastAttemptAt !== null ? (
                            <p className="text-sm text-destructive" role="status">
                                {m.usage_telemetry_last_attempt_failed({
                                    date: formatProjectDate(
                                        settings.data.lastAttemptAt,
                                        getBrowserTimeZone()
                                    ),
                                })}
                            </p>
                        ) : settings.data.lastAttemptStatus === 'invalid_pulse' &&
                          settings.data.lastAttemptAt !== null ? (
                            <p className="text-sm text-destructive" role="status">
                                {m.usage_telemetry_last_attempt_invalid({
                                    date: formatProjectDate(
                                        settings.data.lastAttemptAt,
                                        getBrowserTimeZone()
                                    ),
                                })}
                            </p>
                        ) : (
                            <p className="text-sm text-muted-foreground" role="status">
                                {settings.data.lastSentAt === null
                                    ? m.usage_telemetry_last_sent_never()
                                    : m.usage_telemetry_last_sent({
                                          date: formatProjectDate(
                                              settings.data.lastSentAt,
                                              getBrowserTimeZone()
                                          ),
                                      })}
                                {settings.data.nextPulseAt === null ? null : (
                                    <>
                                        {' · '}
                                        {m.usage_telemetry_next_due({
                                            date: formatProjectDate(
                                                settings.data.nextPulseAt,
                                                getBrowserTimeZone()
                                            ),
                                        })}
                                    </>
                                )}
                            </p>
                        )}
                    </div>
                    <div className="mt-6">
                        <h3 className="text-sm font-medium">{m.usage_telemetry_what_is_sent()}</h3>
                        <p className="mt-1 text-sm text-muted-foreground">
                            {m.usage_telemetry_what_is_sent_description()}
                        </p>
                        <div className="mt-3 grid items-start gap-4 sm:grid-cols-[2fr_3fr]">
                            <ul className="space-y-1 text-sm">
                                <PreviewRow
                                    label={m.usage_telemetry_preview_week()}
                                    value={settings.data.nextPulse.week}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_version_family()}
                                    value={
                                        settings.data.nextPulse.versionFamily === 'unknown'
                                            ? m.usage_telemetry_preview_version_family_unknown()
                                            : settings.data.nextPulse.versionFamily
                                    }
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_system()}
                                    value={settings.data.nextPulse.os}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_database()}
                                    value={settings.data.nextPulse.databaseKind}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_deployment()}
                                    value={settings.data.nextPulse.deploymentKind}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_features_on()}
                                    value={
                                        (
                                            [
                                                ['email', settings.data.nextPulse.features.email],
                                                ['sso', settings.data.nextPulse.features.sso],
                                                [
                                                    'assistant',
                                                    settings.data.nextPulse.features.assistant,
                                                ],
                                            ] as const
                                        )
                                            .filter(([, on]) => on)
                                            .map(([name]) => name)
                                            .join(', ') || m.usage_telemetry_preview_none()
                                    }
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_labs_on()}
                                    value={settings.data.nextPulse.labsEnabled}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_projects()}
                                    value={settings.data.nextPulse.counts.projects}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_members()}
                                    value={settings.data.nextPulse.counts.members}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_publications()}
                                    value={settings.data.nextPulse.counts.publicationsPerWeek}
                                />
                                <PreviewRow
                                    label={m.usage_telemetry_preview_platform_kinds()}
                                    value={settings.data.nextPulse.counts.platformKinds}
                                />
                            </ul>
                            <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-surface-raised">
                                <pre className="max-h-80 overflow-auto p-4 font-mono text-xs whitespace-pre">
                                    {JSON.stringify(settings.data.nextPulse, null, 2)}
                                </pre>
                            </div>
                        </div>
                    </div>
                </>
            )}
            {notice === null ? null : (
                <p className="mt-2 text-xs text-muted-foreground" role="status">
                    {notice}
                </p>
            )}
            {error === null ? null : (
                <p className="mt-2 text-sm text-destructive" role="alert">
                    {error}
                </p>
            )}
        </SettingsSection>
    )
}

/** One plain-language row of the next count preview, above the exact JSON. */
function PreviewRow({ label, value }: { readonly label: string; readonly value: string }) {
    return (
        <li className="flex items-baseline gap-x-2">
            <span className="min-w-0 text-muted-foreground">{label}</span>
            <span className="shrink-0">{value}</span>
        </li>
    )
}
