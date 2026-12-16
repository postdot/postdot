import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { useEffect, useId, useState } from 'react'

import { api, formatApiError, type PublicationEditorState } from '@/lib/api'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type Publication = PublicationEditorState['publication']

const presetDays = [14, 30, 60]
const editableStates = ['draft', 'scheduled', 'ready', 'failed']

function wholeNumber(value: string): number | null {
    if (!/^\d+$/.test(value.trim())) return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) ? parsed : null
}

/**
 * Evergreen repetition for one publication, kept quiet until it is switched on:
 * the toggle names the capability, the fields appear only when it is on, and a
 * recurring publication elsewhere carries only a small repeat mark.
 */
export function PublicationRecurrencePanel({
    publication,
    readOnly = false,
    onRefresh,
}: {
    readonly publication: Publication
    readonly readOnly?: boolean
    readonly onRefresh: () => Promise<unknown>
}) {
    const recurrence = publication.recurrence ?? null
    const editable = !readOnly && editableStates.includes(publication.state)
    const [enabled, setEnabled] = useState(recurrence?.active ?? false)
    const [intervalDays, setIntervalDays] = useState(String(recurrence?.intervalDays ?? 30))
    const [maxRuns, setMaxRuns] = useState(
        recurrence?.maxRuns === null || recurrence === null ? '' : String(recurrence.maxRuns)
    )
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const inputId = useId()

    useEffect(() => {
        setEnabled(recurrence?.active ?? false)
        setIntervalDays(String(recurrence?.intervalDays ?? 30))
        setMaxRuns(recurrence?.maxRuns == null ? '' : String(recurrence.maxRuns))
        setError(null)
    }, [JSON.stringify(recurrence)])

    if (!editable && recurrence === null) return null

    const parsedInterval = wholeNumber(intervalDays)
    const parsedMaxRuns = maxRuns.trim() === '' ? null : wholeNumber(maxRuns)
    const intervalInvalid =
        enabled && (parsedInterval === null || parsedInterval < 7 || parsedInterval > 365)
    const maxRunsInvalid =
        enabled && maxRuns.trim() !== '' && (parsedMaxRuns === null || parsedMaxRuns < 1)
    const dirty =
        enabled !== (recurrence?.active ?? false) ||
        (enabled &&
            (parsedInterval !== recurrence?.intervalDays ||
                (parsedMaxRuns ?? null) !== (recurrence?.maxRuns ?? null)))

    async function save() {
        if (pending || intervalInvalid || maxRunsInvalid) return
        setPending(true)
        setError(null)
        try {
            await api.setPublicationRecurrence(publication.projectId, publication.id, {
                enabled,
                intervalDays: enabled ? (parsedInterval as number) : undefined,
                maxRuns: enabled ? parsedMaxRuns : undefined,
            })
            await onRefresh()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <section
            className="rounded-lg border border-border bg-surface-raised px-3 py-3"
            data-publication-recurrence={publication.id}>
            <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">{m.publication_recurrence_title()}</p>
                <Switch
                    aria-label={m.publication_recurrence_title()}
                    checked={enabled}
                    disabled={!editable || pending}
                    onCheckedChange={setEnabled}
                />
            </div>
            {enabled ? (
                <div className="mt-3 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <label className="text-sm" htmlFor={`${inputId}-interval`}>
                            {m.publication_recurrence_every_label()}
                        </label>
                        <Input
                            id={`${inputId}-interval`}
                            className="w-20"
                            type="text"
                            inputMode="numeric"
                            disabled={!editable || pending}
                            aria-invalid={intervalInvalid}
                            value={intervalDays}
                            onChange={event => setIntervalDays(event.target.value)}
                        />
                        <span className="text-sm text-muted-foreground">
                            {m.publication_recurrence_days()}
                        </span>
                        <span className="ms-1 inline-flex gap-1" role="group">
                            {presetDays.map(days => (
                                <Button
                                    key={days}
                                    type="button"
                                    size="sm"
                                    variant={parsedInterval === days ? 'secondary' : 'ghost'}
                                    disabled={!editable || pending}
                                    aria-label={m.publication_recurrence_preset_label({
                                        days: formatMessageNumber(days),
                                    })}
                                    aria-pressed={parsedInterval === days}
                                    onClick={() => setIntervalDays(String(days))}>
                                    {days}
                                </Button>
                            ))}
                        </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <label className="text-sm" htmlFor={`${inputId}-max`}>
                            {m.publication_recurrence_max_runs_label()}
                        </label>
                        <Input
                            id={`${inputId}-max`}
                            className="w-20"
                            type="text"
                            inputMode="numeric"
                            placeholder={m.publication_recurrence_max_runs_hint()}
                            disabled={!editable || pending}
                            aria-invalid={maxRunsInvalid}
                            value={maxRuns}
                            onChange={event => setMaxRuns(event.target.value)}
                        />
                    </div>
                    <p className="text-xs text-muted-foreground">
                        {m.publication_recurrence_note()}
                    </p>
                    {intervalInvalid ? (
                        <p role="alert" className="text-sm text-state-failed">
                            {m.publication_recurrence_invalid()}
                        </p>
                    ) : null}
                    {maxRunsInvalid ? (
                        <p role="alert" className="text-sm text-state-failed">
                            {m.publication_recurrence_invalid_max()}
                        </p>
                    ) : null}
                    {error ? (
                        <p role="alert" className="text-sm text-state-failed">
                            {error}
                        </p>
                    ) : null}
                    {editable && dirty ? (
                        <Button size="sm" disabled={pending} onClick={save}>
                            {m.publication_recurrence_save()}
                        </Button>
                    ) : null}
                </div>
            ) : recurrence?.active ? (
                <p className="mt-2 text-sm text-muted-foreground">
                    {recurrence.maxRuns === null
                        ? m.publication_recurrence_summary({
                              days: formatMessageNumber(recurrence.intervalDays),
                          })
                        : m.publication_recurrence_summary_max({
                              days: formatMessageNumber(recurrence.intervalDays),
                              maxRuns: formatMessageNumber(recurrence.maxRuns),
                          })}
                </p>
            ) : null}
        </section>
    )
}
