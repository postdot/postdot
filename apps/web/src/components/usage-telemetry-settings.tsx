import { Button } from '@postdot/ui/components/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@postdot/ui/components/dialog'
import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { ChartIcon } from '@solar-icons/react/linear/chart'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, formatApiError } from '@/lib/api'
import { formatProjectDate, getBrowserTimeZone } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-usage-telemetry'] as const

type TelemetrySettings = Awaited<ReturnType<typeof api.getUsageTelemetrySettings>>

/**
 * The telemetry switch (SPEC-024): one quiet row deep in the installation
 * settings. The exact next pulse stays behind "See what is sent".
 */
export function UsageTelemetrySettings() {
    useLanguage()
    const query = useQuery({
        queryKey,
        queryFn: api.getUsageTelemetrySettings,
    })

    return (
        <SettingsSection
            id="usage-telemetry"
            title={m.usage_telemetry_title()}
            info={m.usage_telemetry_description()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.usage_telemetry_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_try_again()}
                />
            ) : (
                <TelemetryForm settings={query.data} />
            )}
        </SettingsSection>
    )
}

function TelemetryForm({ settings }: { readonly settings: TelemetrySettings }) {
    const router = useRouter()
    const queryClient = useQueryClient()
    // Sync the draft only when the saved value itself changes (after a save),
    // never when unrelated read data (attempt times, next pulse) refreshes.
    const [syncedSavedEnabled, setSyncedSavedEnabled] = useState(settings.savedEnabled)
    const [enabled, setEnabled] = useState(settings.savedEnabled)
    if (syncedSavedEnabled !== settings.savedEnabled) {
        setSyncedSavedEnabled(settings.savedEnabled)
        setEnabled(settings.savedEnabled)
    }
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [payloadOpen, setPayloadOpen] = useState(false)
    const dirty = enabled !== settings.savedEnabled

    async function submit(event: FormEvent) {
        event.preventDefault()
        if (!dirty || pending) return
        setPending(true)
        setError(null)
        try {
            await api.saveUsageTelemetrySettings({ enabled })
            // The save response carries no preview; reload the read so the
            // switch and the sending state stay in step.
            await queryClient.invalidateQueries({ queryKey })
            await router.invalidate()
            toast.add({ title: m.usage_telemetry_saved(), type: 'success' })
        } catch (failure) {
            setError(formatApiError(failure))
        } finally {
            setPending(false)
        }
    }

    // The row states its real sending status first: a legal opt-out wins, then
    // a missing receiving service, then what enabling would send.
    const description = settings.doNotTrack
        ? m.usage_telemetry_do_not_track({
              state: enabled ? m.usage_telemetry_state_on() : m.usage_telemetry_state_off(),
          })
        : !settings.endpointConfigured
          ? m.usage_telemetry_endpoint_unset()
          : m.usage_telemetry_enable_description()

    return (
        <form id="usage-telemetry-settings-form" noValidate onSubmit={event => void submit(event)}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            // Locked by the environment (settings-16): disabled, but
                            // showing the saved choice the description names in text.
                            checked={enabled}
                            disabled={pending || settings.doNotTrack}
                            id="usage-telemetry-enabled"
                            onCheckedChange={setEnabled}
                        />
                    }
                    description={description}
                    htmlFor="usage-telemetry-enabled"
                    icon={<ChartIcon />}
                    title={m.usage_telemetry_enable()}
                />
            </SettingsCard>
            {settings.endpointConfigured ? (
                <div className="mt-3">
                    {settings.lastAttemptStatus === 'failed' && settings.lastAttemptAt !== null ? (
                        <p className="text-sm text-destructive" role="status">
                            {m.usage_telemetry_last_attempt_failed({
                                date: formatProjectDate(
                                    settings.lastAttemptAt,
                                    getBrowserTimeZone()
                                ),
                            })}
                        </p>
                    ) : settings.lastAttemptStatus === 'invalid_pulse' &&
                      settings.lastAttemptAt !== null ? (
                        <p className="text-sm text-destructive" role="status">
                            {m.usage_telemetry_last_attempt_invalid({
                                date: formatProjectDate(
                                    settings.lastAttemptAt,
                                    getBrowserTimeZone()
                                ),
                            })}
                        </p>
                    ) : (
                        <p className="text-sm text-muted-foreground" role="status">
                            {settings.lastSentAt === null
                                ? m.usage_telemetry_last_sent_never()
                                : m.usage_telemetry_last_sent({
                                      date: formatProjectDate(
                                          settings.lastSentAt,
                                          getBrowserTimeZone()
                                      ),
                                  })}
                            {settings.nextPulseAt === null ? null : (
                                <>
                                    {' · '}
                                    {m.usage_telemetry_next_due({
                                        date: formatProjectDate(
                                            settings.nextPulseAt,
                                            getBrowserTimeZone()
                                        ),
                                    })}
                                </>
                            )}
                        </p>
                    )}
                </div>
            ) : null}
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
                            {JSON.stringify(settings.nextPulse, null, 2)}
                        </pre>
                    </div>
                </DialogContent>
            </Dialog>
            {dirty ? (
                <UnsavedChangesBar
                    error={error}
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('usage-telemetry-settings-form')}
                    onDiscard={() => {
                        setEnabled(settings.savedEnabled)
                        setError(null)
                    }}
                />
            ) : null}
        </form>
    )
}
