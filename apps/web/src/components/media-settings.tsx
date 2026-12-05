import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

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

const queryKey = ['installation-media-settings'] as const
const bytesPerGigabyte = 1_000_000_000
const minimumDays = 1
const maximumDays = 3650

interface MediaSettingsValue {
    readonly maxSourceBytes: number | null
    readonly temporaryVideoRetentionDays: number
}

/**
 * The media budget and temporary video retention for every project. Runtime configuration:
 * environment values only seed them.
 */
export function MediaSettings() {
    useLanguage()
    const query = useQuery({ queryKey, queryFn: api.getMediaSettings })
    return (
        <SettingsSection id="media-settings" title={m.media_settings_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.media_settings_load_failed()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <MediaSettingsForm initial={query.data} />
            )}
        </SettingsSection>
    )
}

function budgetText(bytes: number | null) {
    return bytes === null ? '' : String(bytes / bytesPerGigabyte)
}

function MediaSettingsForm({ initial }: { readonly initial: MediaSettingsValue }) {
    const client = useQueryClient()
    const [synced, setSynced] = useState(initial)
    const [budget, setBudget] = useState(budgetText(initial.maxSourceBytes))
    const [days, setDays] = useState(String(initial.temporaryVideoRetentionDays))
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)
    if (synced !== initial) {
        setSynced(initial)
        setBudget(budgetText(initial.maxSourceBytes))
        setDays(String(initial.temporaryVideoRetentionDays))
    }
    const gigabytes = Number(budget.trim().replace(',', '.'))
    const maxSourceBytes = budget.trim() === '' ? null : Math.round(gigabytes * bytesPerGigabyte)
    const budgetValid =
        maxSourceBytes === null || (Number.isSafeInteger(maxSourceBytes) && maxSourceBytes > 0)
    const retentionDays = Number(days)
    const daysValid =
        Number.isSafeInteger(retentionDays) &&
        retentionDays >= minimumDays &&
        retentionDays <= maximumDays
    const changed =
        maxSourceBytes !== initial.maxSourceBytes ||
        retentionDays !== initial.temporaryVideoRetentionDays

    async function submit(event: FormEvent) {
        event.preventDefault()
        if (!budgetValid || !daysValid) return
        setPending(true)
        setError(null)
        setNotice(null)
        try {
            const saved = await api.saveMediaSettings({
                maxSourceBytes,
                temporaryVideoRetentionDays: retentionDays,
            })
            client.setQueryData(queryKey, saved)
            setNotice(m.media_settings_saved())
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPending(false)
        }
    }

    return (
        <form onSubmit={event => void submit(event)} data-media-settings="true">
            <SettingsCard>
                <SettingsRow
                    control={
                        <div className="flex items-center gap-2">
                            <Input
                                className="w-28 tabular-nums"
                                id="media-source-budget"
                                inputMode="decimal"
                                onChange={event => setBudget(event.target.value)}
                                value={budget}
                                aria-invalid={!budgetValid}
                            />
                            <span className="text-sm text-muted-foreground">
                                {m.media_settings_budget_unit()}
                            </span>
                        </div>
                    }
                    description={m.media_settings_budget_description()}
                    htmlFor="media-source-budget"
                    title={m.media_settings_budget()}
                />
                <SettingsRow
                    control={
                        <div className="flex items-center gap-2">
                            <Input
                                className="w-24 tabular-nums"
                                id="media-video-retention-days"
                                inputMode="numeric"
                                max={maximumDays}
                                min={minimumDays}
                                onChange={event => setDays(event.target.value)}
                                type="number"
                                value={days}
                                aria-invalid={!daysValid}
                            />
                            <span className="text-sm text-muted-foreground">
                                {m.trash_settings_days_unit()}
                            </span>
                        </div>
                    }
                    description={m.media_settings_retention_description()}
                    htmlFor="media-video-retention-days"
                    title={m.media_settings_retention()}
                />
            </SettingsCard>
            <div className="mt-3 flex justify-end">
                <Button
                    disabled={pending || !budgetValid || !daysValid || !changed}
                    size="sm"
                    type="submit">
                    {pending ? m.common_loading() : m.common_save()}
                </Button>
            </div>
            {!budgetValid ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {m.media_settings_invalid_budget()}
                </p>
            ) : null}
            {!daysValid ? (
                <p className="mt-2 text-sm text-state-failed" role="alert">
                    {m.trash_settings_invalid({ min: minimumDays, max: maximumDays })}
                </p>
            ) : null}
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
        </form>
    )
}
