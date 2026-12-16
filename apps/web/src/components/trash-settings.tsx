import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { useQuery, useQueryClient } from '@tanstack/react-query'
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
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

const queryKey = ['installation-trash-settings'] as const
const minimumDays = 1
const maximumDays = 3650

/**
 * How long deleted posts stay in the trash before they are deleted forever, for every project
 * (ADR-107). Runtime configuration: an environment value only seeds it.
 */
export function TrashSettings() {
    useLanguage()
    const query = useQuery({ queryKey, queryFn: api.getTrashSettings })
    return (
        <SettingsSection id="trash-settings" title={m.trash_settings_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.trash_settings_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <TrashSettingsForm initialDays={query.data.postRetentionDays} />
            )}
        </SettingsSection>
    )
}

function TrashSettingsForm({ initialDays }: { readonly initialDays: number }) {
    const client = useQueryClient()
    const [syncedInitialDays, setSyncedInitialDays] = useState(initialDays)
    const [value, setValue] = useState(String(initialDays))
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    if (syncedInitialDays !== initialDays) {
        setSyncedInitialDays(initialDays)
        setValue(String(initialDays))
    }
    const days = Number(value)
    const valid = Number.isSafeInteger(days) && days >= minimumDays && days <= maximumDays
    const dirty = value !== String(initialDays)

    async function submit(event: FormEvent) {
        event.preventDefault()
        if (!valid) return
        setPending(true)
        setError(null)
        try {
            const saved = await api.saveTrashSettings(days)
            client.setQueryData(queryKey, saved)
            toast.add({
                id: 'installation-settings-saved',
                title: m.trash_settings_saved(),
                type: 'success',
            })
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPending(false)
        }
    }

    return (
        <form
            id="trash-settings-form"
            noValidate
            onSubmit={event => void submit(event)}
            data-trash-settings="true">
            <SettingsCard>
                <SettingsRow
                    control={
                        <div className="flex items-center gap-2">
                            <Input
                                className="w-24 tabular-nums"
                                id="trash-retention-days"
                                inputMode="numeric"
                                max={maximumDays}
                                min={minimumDays}
                                onChange={event => setValue(event.target.value)}
                                type="number"
                                value={value}
                                aria-invalid={!valid}
                            />
                            <span className="text-sm text-muted-foreground">
                                {m.trash_settings_days_unit()}
                            </span>
                        </div>
                    }
                    description={m.trash_settings_retention_description()}
                    htmlFor="trash-retention-days"
                    title={m.trash_settings_retention()}
                />
            </SettingsCard>
            {!valid ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {m.trash_settings_invalid({
                        min: formatMessageNumber(minimumDays),
                        max: formatMessageNumber(maximumDays),
                    })}
                </p>
            ) : null}
            {dirty ? (
                <UnsavedChangesBar
                    error={error}
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('trash-settings-form')}
                    onDiscard={() => {
                        setValue(String(initialDays))
                        setError(null)
                    }}
                />
            ) : null}
        </form>
    )
}
