import { Button } from '@postdot/ui/components/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@postdot/ui/components/dialog'
import { Switch } from '@postdot/ui/components/switch'
import { ChartIcon } from '@solar-icons/react/linear/chart'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    useTransientStatus,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { formatProjectDate, getBrowserTimeZone } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-usage-telemetry'] as const

/**
 * The telemetry switch (SPEC-024): one quiet row deep in the installation
 * settings. The exact next pulse stays behind "See what is sent".
 */
export function UsageTelemetrySettings() {
    useLanguage()
    const router = useRouter()
    const queryClient = useQueryClient()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [payloadOpen, setPayloadOpen] = useState(false)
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
            // switch and the sending state stay in step.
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
            info={m.usage_telemetry_description()}>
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
                            icon={<ChartIcon />}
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
                    <div className="mt-1">
                        <Button
                            onClick={() => setPayloadOpen(true)}
                            size="sm"
                            type="button"
                            variant="ghost">
                            {m.usage_telemetry_see_what_is_sent()}
                        </Button>
                    </div>
                    <Dialog open={payloadOpen} onOpenChange={setPayloadOpen}>
                        <DialogContent className="sm:max-w-md">
                            <DialogHeader>
                                <DialogTitle>{m.usage_telemetry_see_what_is_sent()}</DialogTitle>
                            </DialogHeader>
                            <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-surface-raised">
                                <pre className="max-h-80 overflow-auto p-4 font-mono text-xs whitespace-pre">
                                    {JSON.stringify(settings.data.nextPulse, null, 2)}
                                </pre>
                            </div>
                        </DialogContent>
                    </Dialog>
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
