import { errorReportingDsnMaxLength, parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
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

const queryKey = ['installation-error-reporting'] as const
type Settings = Awaited<ReturnType<typeof api.getErrorReportingSettings>>

export function ErrorReportingSettings() {
    useLanguage()
    const query = useQuery({ queryKey, queryFn: api.getErrorReportingSettings })

    return (
        <SettingsSection id="error-reporting" title={m.error_reporting_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.error_reporting_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <ErrorReportingForm key={JSON.stringify(query.data)} settings={query.data} />
            )}
        </SettingsSection>
    )
}

function ErrorReportingForm({ settings }: { readonly settings: Settings }) {
    const client = useQueryClient()
    const router = useRouter()
    const [enabled, setEnabled] = useState(settings.enabled)
    const [value, setValue] = useState(settings.dsn ?? '')
    const dsn = value.trim() || null
    const invalid = dsn === null ? enabled : parseErrorReportingDsn(dsn) === null
    // The switch applies at once; only the DSN text waits for the save bar.
    const changed = dsn !== settings.dsn
    // Sending needs a saved DSN: until one exists the switch stays off and
    // disabled, instead of saving an enabled state the API must reject.
    const hasSavedDsn = settings.dsn !== null && parseErrorReportingDsn(settings.dsn) !== null
    const save = useMutation({
        mutationFn: api.saveErrorReportingSettings,
        onSuccess: saved => {
            client.setQueryData(queryKey, saved)
            void router.invalidate()
            toast.add({
                id: 'installation-settings-saved',
                title: m.error_reporting_saved(),
                type: 'success',
            })
        },
    })

    function toggleEnabled(next: boolean) {
        if (save.isPending || (!hasSavedDsn && next)) return
        const previous = enabled
        setEnabled(next)
        const payloadDsn = dsn !== null && parseErrorReportingDsn(dsn) !== null ? dsn : settings.dsn
        save.mutate(
            { enabled: next, dsn: payloadDsn },
            {
                onError: () => setEnabled(previous),
            }
        )
    }

    return (
        <form
            id="error-reporting-settings-form"
            noValidate
            onSubmit={event => {
                event.preventDefault()
                if (!invalid && changed && !save.isPending) save.mutate({ enabled, dsn })
            }}>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            checked={enabled}
                            disabled={save.isPending || !hasSavedDsn}
                            id="error-reporting-enabled"
                            onCheckedChange={toggleEnabled}
                        />
                    }
                    description={m.error_reporting_description()}
                    htmlFor="error-reporting-enabled"
                    title={m.error_reporting_enable()}
                />
                {!hasSavedDsn ? (
                    <p className="px-4 pb-3 text-sm text-muted-foreground">
                        {m.error_reporting_invalid()}
                    </p>
                ) : null}
                <div className="space-y-3 px-4 py-3">
                    <Field>
                        <FieldLabel htmlFor="error-reporting-dsn">
                            {m.error_reporting_dsn()}
                        </FieldLabel>
                        <Input
                            aria-describedby={
                                invalid ? 'error-reporting-invalid' : 'error-reporting-reload'
                            }
                            aria-invalid={invalid}
                            autoCapitalize="none"
                            autoComplete="off"
                            disabled={save.isPending}
                            id="error-reporting-dsn"
                            inputMode="url"
                            maxLength={errorReportingDsnMaxLength}
                            onChange={event => setValue(event.target.value)}
                            spellCheck={false}
                            type="text"
                            value={value}
                        />
                        <FieldDescription id="error-reporting-reload">
                            {m.error_reporting_reload()}
                        </FieldDescription>
                        {invalid ? (
                            <p className="text-sm text-state-failed" id="error-reporting-invalid">
                                {m.error_reporting_invalid()}
                            </p>
                        ) : null}
                    </Field>
                </div>
            </SettingsCard>
            {save.isError && !changed ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {formatApiError(save.error)}
                </p>
            ) : null}
            {changed ? (
                <UnsavedChangesBar
                    error={save.isError ? formatApiError(save.error) : null}
                    message={m.common_unsaved_changes()}
                    pending={save.isPending}
                    onSave={() => submitForm('error-reporting-settings-form')}
                    onDiscard={() => {
                        save.reset()
                        setEnabled(settings.enabled)
                        setValue(settings.dsn ?? '')
                    }}
                />
            ) : null}
        </form>
    )
}
