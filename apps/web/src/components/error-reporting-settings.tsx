import { errorReportingDsnMaxLength, parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import { Button } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { useState } from 'react'

import {
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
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
    const changed = enabled !== settings.enabled || dsn !== settings.dsn
    const save = useMutation({
        mutationFn: api.saveErrorReportingSettings,
        onSuccess: saved => {
            client.setQueryData(queryKey, saved)
            void router.invalidate()
        },
    })

    return (
        <form
            className="space-y-3"
            onSubmit={event => {
                event.preventDefault()
                if (!invalid && changed && !save.isPending) save.mutate({ enabled, dsn })
            }}>
            <SettingsRow
                control={
                    <Switch
                        checked={enabled}
                        disabled={save.isPending}
                        id="error-reporting-enabled"
                        onCheckedChange={setEnabled}
                    />
                }
                description={m.error_reporting_description()}
                htmlFor="error-reporting-enabled"
                title={m.error_reporting_enable()}
            />
            <Field>
                <FieldLabel htmlFor="error-reporting-dsn">{m.error_reporting_dsn()}</FieldLabel>
                <Input
                    aria-describedby={invalid ? 'error-reporting-invalid' : undefined}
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
            </Field>
            {invalid ? (
                <p className="text-sm text-state-failed" id="error-reporting-invalid">
                    {m.error_reporting_invalid()}
                </p>
            ) : null}
            {save.isError ? (
                <p className="text-sm text-state-failed" role="alert">
                    {formatApiError(save.error)}
                </p>
            ) : null}
            <div className="flex items-center justify-between gap-3">
                <p className="text-muted-foreground text-sm">{m.error_reporting_reload()}</p>
                <Button disabled={!changed || invalid || save.isPending} size="sm" type="submit">
                    {save.isPending ? m.common_loading() : m.common_save()}
                </Button>
            </div>
        </form>
    )
}
