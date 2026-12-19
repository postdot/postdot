import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { useEffect, useState } from 'react'

import { api, formatApiError, type PublicationEditorState } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import {
    recurrenceCadenceSummary,
    recurrenceEndsAtFromDateInput,
    recurrenceEndsDateInput,
    recurrencePreviewInstants,
    recurrenceRepeatDisabled,
    weekdayLongName,
} from '@/lib/recurrence'
import * as m from '@/paraglide/messages.js'

type Publication = PublicationEditorState['publication']

const recurrencePresetDays = [7, 14, 30, 90, 180, 365] as const
const editableStates = ['draft', 'scheduled', 'ready', 'failed']
const weekdayOptions = [1, 2, 3, 4, 5, 6, 0] as const

interface RecurrenceDraft {
    readonly enabled: boolean
    readonly cadenceKind: 'interval' | 'weekday'
    readonly intervalDaysText: string
    readonly weekdayText: string
    readonly timeText: string
    readonly maxRunsText: string
    readonly endsDateText: string
    readonly paused: boolean
    readonly variants: readonly string[]
    readonly rotation: 'ordered' | 'shuffle'
}

function parseRecurrenceDraft(
    recurrence: Publication['recurrence'],
    timeZone: string
): RecurrenceDraft {
    const cadence = recurrence?.cadence
    return {
        enabled: recurrence?.active ?? false,
        cadenceKind: cadence?.kind === 'weekday' ? 'weekday' : 'interval',
        intervalDaysText: cadence?.kind === 'interval' ? String(cadence.intervalDays) : '30',
        weekdayText: cadence?.kind === 'weekday' ? String(cadence.weekday) : '1',
        timeText: cadence?.kind === 'weekday' ? cadence.time : '09:00',
        maxRunsText: recurrence?.maxRuns == null ? '' : String(recurrence.maxRuns),
        endsDateText:
            recurrence?.endsAt == null ? '' : recurrenceEndsDateInput(recurrence.endsAt, timeZone),
        paused: recurrence?.paused ?? false,
        variants: [...(recurrence?.variants ?? [])],
        rotation: recurrence?.rotation ?? 'ordered',
    }
}

function parsePositiveInt(text: string): number | null {
    const trimmed = text.trim()
    if (trimmed === '') return null
    const value = Number(trimmed)
    return Number.isSafeInteger(value) && value > 0 ? value : -1
}

export function PublicationRecurrencePanel({
    publication,
    readOnly = false,
    onRefresh,
}: {
    readonly publication: Publication
    readonly readOnly?: boolean
    readonly onRefresh: () => Promise<unknown>
}) {
    const { locale } = useLanguage()
    const { project } = useProjectDashboard()
    const timeZone = project.timeZone
    const recurrence = publication.recurrence ?? null
    const editable = !readOnly && editableStates.includes(publication.state)
    // Saved state, not the draft: the repeat switch stays locked until a
    // resume is saved, while the pause switch below remains free to use.
    const repeatDisabled = recurrenceRepeatDisabled(publication.state, recurrence)
    const repeatNoteId = `publication-recurrence-repeat-note-${publication.id}`
    const [draft, setDraft] = useState<RecurrenceDraft>(() =>
        parseRecurrenceDraft(recurrence, timeZone)
    )
    const [saving, setSaving] = useState(false)
    const [error, setError] = useState<string | null>(null)

    useEffect(() => {
        setDraft(parseRecurrenceDraft(recurrence, timeZone))
        setError(null)
    }, [JSON.stringify(recurrence), timeZone])

    const intervalDays = parsePositiveInt(draft.intervalDaysText)
    const maxRuns = parsePositiveInt(draft.maxRunsText)
    const endsAt =
        draft.endsDateText === ''
            ? null
            : recurrenceEndsAtFromDateInput(draft.endsDateText, timeZone)
    const cleanedVariants = draft.variants.map(variant => variant.trim()).filter(v => v !== '')
    const invalidEnds = draft.endsDateText !== '' && (endsAt === null || endsAt <= Date.now())
    const invalidVariants = cleanedVariants.length === 1
    const invalidWeekday = draft.cadenceKind === 'weekday' && draft.timeText.trim() === ''
    const invalid =
        (draft.enabled &&
            ((draft.cadenceKind === 'interval' &&
                (intervalDays === null || intervalDays < 7 || intervalDays > 365)) ||
                invalidWeekday ||
                maxRuns === -1 ||
                invalidEnds ||
                invalidVariants)) ||
        (draft.enabled && !editable)

    const initial = parseRecurrenceDraft(recurrence, timeZone)
    const dirty =
        draft.enabled !== initial.enabled ||
        draft.cadenceKind !== initial.cadenceKind ||
        draft.intervalDaysText.trim() !== initial.intervalDaysText ||
        draft.weekdayText !== initial.weekdayText ||
        draft.timeText !== initial.timeText ||
        draft.maxRunsText.trim() !== initial.maxRunsText ||
        draft.endsDateText !== initial.endsDateText ||
        draft.paused !== initial.paused ||
        JSON.stringify(draft.variants) !== JSON.stringify(initial.variants) ||
        draft.rotation !== initial.rotation

    const preview =
        draft.enabled && !draft.paused && !invalid
            ? recurrencePreviewInstants({
                  cadence:
                      draft.cadenceKind === 'interval'
                          ? { kind: 'interval', intervalDays: intervalDays ?? 30 }
                          : {
                                kind: 'weekday',
                                weekday: Number(draft.weekdayText),
                                time: draft.timeText,
                            },
                  anchorAt: publication.scheduledAt ?? Date.now(),
                  timeZone,
                  runCount: recurrence?.runCount ?? 0,
                  maxRuns,
                  endsAt,
              })
            : []

    async function save() {
        setSaving(true)
        setError(null)
        try {
            await api.setPublicationRecurrence(publication.projectId, publication.id, {
                enabled: draft.enabled,
                ...(draft.enabled
                    ? {
                          cadenceKind: draft.cadenceKind,
                          ...(draft.cadenceKind === 'interval' && intervalDays !== null
                              ? { intervalDays }
                              : {}),
                          ...(draft.cadenceKind === 'weekday'
                              ? {
                                    weekday: Number(draft.weekdayText),
                                    time: draft.timeText.trim(),
                                }
                              : {}),
                          maxRuns,
                          endsAt,
                          paused: draft.paused,
                          variants: cleanedVariants,
                          rotation: draft.rotation,
                      }
                    : {}),
            })
            await onRefresh()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setSaving(false)
        }
    }

    if (recurrence === null && !editable) return null

    return (
        <section
            aria-label={m.publication_recurrence_title()}
            className="grid gap-3 rounded-lg border border-border bg-surface-raised px-3 py-3"
            data-publication-recurrence={publication.id}>
            <div className="flex items-center justify-between gap-3">
                <h3 className="text-sm font-medium">{m.publication_recurrence_title()}</h3>
                {editable ? (
                    <Switch
                        checked={draft.enabled}
                        disabled={repeatDisabled}
                        onCheckedChange={checked =>
                            setDraft(current => ({ ...current, enabled: checked }))
                        }
                        aria-label={m.publication_recurrence_title()}
                        aria-describedby={repeatDisabled ? repeatNoteId : undefined}
                    />
                ) : recurrence !== null ? (
                    <span className="text-sm text-muted-foreground">
                        {recurrenceCadenceSummary(recurrence, locale, timeZone)}
                        {recurrence.paused ? `. ${m.publication_recurrence_paused_label()}` : ''}
                    </span>
                ) : null}
            </div>
            {repeatDisabled && editable ? (
                <p id={repeatNoteId} className="text-xs text-muted-foreground">
                    {m.publication_recurrence_paused_scheduled_note()}
                </p>
            ) : null}
            {draft.enabled && editable ? (
                <>
                    <div className="grid gap-2">
                        <span className="text-sm text-muted-foreground">
                            {m.publication_recurrence_cadence_label()}
                        </span>
                        <Select
                            value={draft.cadenceKind}
                            onValueChange={value =>
                                setDraft(current => ({
                                    ...current,
                                    cadenceKind: value === 'weekday' ? 'weekday' : 'interval',
                                }))
                            }>
                            <SelectTrigger
                                aria-label={m.publication_recurrence_cadence_label()}
                                className="w-52">
                                <SelectValue>
                                    {(value: string | null) =>
                                        value === 'weekday'
                                            ? m.publication_recurrence_cadence_weekday_label()
                                            : m.publication_recurrence_cadence_interval_label()
                                    }
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="interval">
                                    {m.publication_recurrence_cadence_interval_label()}
                                </SelectItem>
                                <SelectItem value="weekday">
                                    {m.publication_recurrence_cadence_weekday_label()}
                                </SelectItem>
                            </SelectContent>
                        </Select>
                    </div>
                    {draft.cadenceKind === 'interval' ? (
                        <>
                            <div className="flex flex-wrap items-end gap-2">
                                <label className="grid gap-1 text-sm text-muted-foreground">
                                    {m.publication_recurrence_every_label()}
                                    <span className="flex items-center gap-1.5">
                                        <Input
                                            className="w-20"
                                            inputMode="numeric"
                                            onChange={event =>
                                                setDraft(current => ({
                                                    ...current,
                                                    intervalDaysText: event.target.value,
                                                }))
                                            }
                                            value={draft.intervalDaysText}
                                        />
                                        <span>{m.publication_recurrence_days()}</span>
                                    </span>
                                </label>
                                <Select
                                    value={
                                        intervalDays !== null &&
                                        (recurrencePresetDays as readonly number[]).includes(
                                            intervalDays
                                        )
                                            ? String(intervalDays)
                                            : undefined
                                    }
                                    onValueChange={value =>
                                        setDraft(current => ({
                                            ...current,
                                            intervalDaysText: value ?? current.intervalDaysText,
                                        }))
                                    }>
                                    <SelectTrigger
                                        aria-label={m.publication_recurrence_preset_label({
                                            days: '',
                                        })}
                                        className="w-44">
                                        <SelectValue>
                                            {(value: string | null) =>
                                                value === null
                                                    ? ''
                                                    : m.publication_recurrence_preset_label({
                                                          days: formatMessageNumber(Number(value)),
                                                      })
                                            }
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                        {recurrencePresetDays.map(days => (
                                            <SelectItem key={days} value={String(days)}>
                                                {m.publication_recurrence_preset_label({
                                                    days: formatMessageNumber(days),
                                                })}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </div>
                        </>
                    ) : (
                        <div className="flex flex-wrap items-end gap-2">
                            <label className="grid gap-1 text-sm text-muted-foreground">
                                {m.publication_recurrence_weekday_label()}
                                <Select
                                    value={draft.weekdayText}
                                    onValueChange={value =>
                                        setDraft(current => ({
                                            ...current,
                                            weekdayText: value ?? '1',
                                        }))
                                    }>
                                    <SelectTrigger
                                        aria-label={m.publication_recurrence_weekday_label()}
                                        className="w-44">
                                        <SelectValue>
                                            {(value: string | null) =>
                                                value === null
                                                    ? ''
                                                    : weekdayLongName(Number(value), locale)
                                            }
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                        {weekdayOptions.map(weekday => (
                                            <SelectItem key={weekday} value={String(weekday)}>
                                                {weekdayLongName(weekday, locale)}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </label>
                            <Input
                                aria-label={m.publication_recurrence_time_label()}
                                className="w-28"
                                onChange={event =>
                                    setDraft(current => ({
                                        ...current,
                                        timeText: event.target.value,
                                    }))
                                }
                                type="time"
                                value={draft.timeText}
                            />
                        </div>
                    )}
                    <div className="flex flex-wrap items-end gap-2">
                        <label className="grid gap-1 text-sm text-muted-foreground">
                            {m.publication_recurrence_max_runs_label()}
                            <Input
                                className="w-24"
                                inputMode="numeric"
                                onChange={event =>
                                    setDraft(current => ({
                                        ...current,
                                        maxRunsText: event.target.value,
                                    }))
                                }
                                placeholder={m.publication_recurrence_max_runs_hint()}
                                value={draft.maxRunsText}
                            />
                        </label>
                        <label className="grid gap-1 text-sm text-muted-foreground">
                            {m.publication_recurrence_ends_label()}
                            <Input
                                className="w-40"
                                onChange={event =>
                                    setDraft(current => ({
                                        ...current,
                                        endsDateText: event.target.value,
                                    }))
                                }
                                type="date"
                                value={draft.endsDateText}
                            />
                        </label>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                        <span className="text-sm">{m.publication_recurrence_paused_label()}</span>
                        <Switch
                            checked={draft.paused}
                            onCheckedChange={checked =>
                                setDraft(current => ({ ...current, paused: checked }))
                            }
                            aria-label={m.publication_recurrence_paused_label()}
                        />
                    </div>
                    {draft.paused ? (
                        <p className="text-xs text-muted-foreground">
                            {m.publication_recurrence_paused_note()}
                        </p>
                    ) : null}
                    <div className="grid gap-2">
                        <span className="text-sm text-muted-foreground">
                            {m.publication_recurrence_variants_label()}
                        </span>
                        <p className="text-xs text-muted-foreground">
                            {m.publication_recurrence_variants_hint()}
                        </p>
                        {draft.variants.map((variant, index) => (
                            <div key={index} className="flex items-start gap-2">
                                <textarea
                                    aria-label={`${m.publication_recurrence_variants_label()} ${formatMessageNumber(index + 1)}`}
                                    className="min-h-16 flex-1 rounded-md border bg-transparent px-3 py-2 text-sm"
                                    onChange={event =>
                                        setDraft(current => ({
                                            ...current,
                                            variants: current.variants.map((item, itemIndex) =>
                                                itemIndex === index ? event.target.value : item
                                            ),
                                        }))
                                    }
                                    value={variant}
                                />
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    onClick={() =>
                                        setDraft(current => ({
                                            ...current,
                                            variants: current.variants.filter(
                                                (_, itemIndex) => itemIndex !== index
                                            ),
                                        }))
                                    }>
                                    {m.publication_recurrence_variant_remove_label()}
                                </Button>
                            </div>
                        ))}
                        {draft.variants.length < 5 ? (
                            <div>
                                <Button
                                    type="button"
                                    variant="secondary"
                                    size="sm"
                                    onClick={() =>
                                        setDraft(current => ({
                                            ...current,
                                            variants: [...current.variants, ''],
                                        }))
                                    }>
                                    {m.publication_recurrence_variant_add_label()}
                                </Button>
                            </div>
                        ) : null}
                        {draft.variants.length > 0 ? (
                            <label className="grid gap-1 text-sm text-muted-foreground">
                                {m.publication_recurrence_rotation_label()}
                                <Select
                                    value={draft.rotation}
                                    onValueChange={value =>
                                        setDraft(current => ({
                                            ...current,
                                            rotation: value === 'shuffle' ? 'shuffle' : 'ordered',
                                        }))
                                    }>
                                    <SelectTrigger
                                        aria-label={m.publication_recurrence_rotation_label()}
                                        className="w-64">
                                        <SelectValue>
                                            {(value: string | null) =>
                                                value === 'shuffle'
                                                    ? m.publication_recurrence_rotation_shuffle_label()
                                                    : m.publication_recurrence_rotation_ordered_label()
                                            }
                                        </SelectValue>
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value="ordered">
                                            {m.publication_recurrence_rotation_ordered_label()}
                                        </SelectItem>
                                        <SelectItem value="shuffle">
                                            {m.publication_recurrence_rotation_shuffle_label()}
                                        </SelectItem>
                                    </SelectContent>
                                </Select>
                            </label>
                        ) : null}
                    </div>
                    {preview.length > 0 ? (
                        <p className="text-xs text-muted-foreground">
                            {m.publication_recurrence_next_label()}:{' '}
                            {preview
                                .map(instant => formatProjectDateTime(instant, timeZone, locale))
                                .join(', ')}
                        </p>
                    ) : null}
                    <p className="text-xs text-muted-foreground">
                        {m.publication_recurrence_note()}
                    </p>
                    {error !== null || invalidEnds || invalidVariants ? (
                        <p className="text-sm text-state-failed" role="alert">
                            {error ??
                                (invalidVariants
                                    ? m.publication_recurrence_invalid_variants_message()
                                    : m.publication_recurrence_invalid_ends_message())}
                        </p>
                    ) : null}
                    <div>
                        <Button
                            type="button"
                            disabled={invalid || !dirty || saving}
                            onClick={() => void save()}>
                            {m.publication_recurrence_save()}
                        </Button>
                    </div>
                </>
            ) : null}
        </section>
    )
}
