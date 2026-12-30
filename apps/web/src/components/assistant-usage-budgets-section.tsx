import {
    assistantBudgetsInputFromCaps,
    assistantUsagePersonName,
    budgetCapFieldsFromSaved,
    budgetCapText,
    parseAssistantBudgetCap,
    sortAssistantUsagePeople,
    type AssistantBudgetCapKey,
} from '@postdot/core/assistant-settings-forms'
import { botsPerPersonMost } from '@postdot/core/bots'
import { Button } from '@postdot/ui/components/button'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { toast } from '@postdot/ui/components/toast'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    useTransientStatus,
} from '@/components/settings-layout'
import { api, type AssistantBudgetsInput, type AssistantUsage } from '@/lib/api'
import { assistantUsageQueryKey } from '@/lib/assistant-settings-location'
import { botWords } from '@/lib/dots'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { parseLocalizedNumber } from '@/lib/localized-number'
import * as m from '@/paraglide/messages.js'

type UsageTotals = AssistantUsage['installation']
type CapKey = AssistantBudgetCapKey

const capFields: readonly {
    readonly key: CapKey
    readonly id: string
    readonly label: () => string
}[] = [
    {
        key: 'monthlyInstallationTokenCap',
        id: 'assistant-budgets-installation-cap',
        label: m.assistant_budgets_installation_cap_label,
    },
    {
        key: 'monthlyUserTokenCap',
        id: 'assistant-budgets-person-cap',
        label: m.assistant_budgets_person_cap_label,
    },
    {
        key: 'perRunTokenCap',
        id: 'assistant-budgets-run-cap',
        label: m.assistant_budgets_run_cap_label,
    },
    {
        key: 'monthlyImageGenerationCap',
        id: 'assistant-budgets-image-cap',
        label: m.assistant_budgets_image_cap_label,
    },
]

const botsPerPersonLabel = () => {
    const label = m.assistant_budgets_bots_label({ bots: botWords().bots })
    return label.charAt(0).toLocaleUpperCase() + label.slice(1)
}

/** A blank field means no limit. Anything else must be a whole number of 1 or more. */
export function parseCap(text: string, locale: string): number | null | undefined {
    return parseAssistantBudgetCap(text, locale, parseLocalizedNumber)
}

/** The budgets payload for the typed cap fields, or undefined while any field is invalid. */
export function budgetsInputFromCaps(
    caps: Readonly<Record<CapKey, string>>,
    locale: string
): AssistantBudgetsInput | undefined {
    return assistantBudgetsInputFromCaps(caps, locale, parseLocalizedNumber)
}

/**
 * Installation Assistant settings, usage group (ADR-105 Phase 2): this month's
 * token totals for the installation and per person, the monthly and per-run
 * caps, and the switch that pauses every automation run at once.
 */
export function AssistantUsageBudgetsSection() {
    useLanguage()
    const client = useQueryClient()
    const query = useQuery({
        queryKey: assistantUsageQueryKey,
        queryFn: api.getAssistantUsage,
    })

    async function saveBudgets(input: AssistantBudgetsInput): Promise<AssistantUsage> {
        const value = await api.saveAssistantBudgets(input)
        client.setQueryData(assistantUsageQueryKey, value)
        return value
    }

    async function togglePaused(paused: boolean): Promise<AssistantUsage> {
        const value = await api.saveAssistantBudgets({ automationsPaused: paused })
        client.setQueryData(assistantUsageQueryKey, value)
        toast.add({
            id: 'assistant-budgets-automations',
            title: paused
                ? m.assistant_budgets_paused_message()
                : m.assistant_budgets_resumed_message(),
            type: 'success',
        })
        return value
    }

    return (
        <SettingsSection
            id="assistant-usage-budgets-title"
            info={m.assistant_budgets_description()}
            title={m.assistant_budgets_title()}>
            {query.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : query.isError ? (
                <SettingsErrorState
                    message={m.assistant_budgets_load_failed_message()}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            ) : (
                <AssistantUsageBudgetsForm
                    initial={query.data}
                    onSaveBudgets={saveBudgets}
                    onTogglePaused={togglePaused}
                />
            )}
        </SettingsSection>
    )
}

export function AssistantUsageBudgetsForm({
    initial,
    onSaveBudgets,
    onTogglePaused,
}: {
    readonly initial: AssistantUsage
    readonly onSaveBudgets: (input: AssistantBudgetsInput) => Promise<AssistantUsage>
    readonly onTogglePaused: (paused: boolean) => Promise<AssistantUsage>
}) {
    const { locale } = useLanguage()
    const [saved, setSaved] = useState(initial)
    const [caps, setCaps] = useState(() => budgetCapFieldsFromSaved(initial.budgets))
    const [bots, setBots] = useState(() => String(initial.budgets.botsPerPerson))
    const [paused, setPaused] = useState(initial.budgets.automationsPaused)
    const [capsPending, setCapsPending] = useState(false)
    const [togglePending, setTogglePending] = useState(false)
    const [capsError, setCapsError] = useState<string | null>(null)
    const [toggleError, setToggleError] = useState<string | null>(null)
    const [notice, setNotice] = useTransientStatus()

    const parsedCaps = {
        monthlyInstallationTokenCap: parseCap(caps.monthlyInstallationTokenCap, locale),
        monthlyUserTokenCap: parseCap(caps.monthlyUserTokenCap, locale),
        perRunTokenCap: parseCap(caps.perRunTokenCap, locale),
        monthlyImageGenerationCap: parseCap(caps.monthlyImageGenerationCap, locale),
    }
    const parsedBots = parseCap(bots, locale)
    const botsInvalid = parsedBots == null || parsedBots > botsPerPersonMost
    const capsInvalid = Object.values(parsedCaps).some(value => value === undefined)
    const invalid = capsInvalid || botsInvalid
    const dirty =
        bots !== String(saved.budgets.botsPerPerson) ||
        caps.monthlyInstallationTokenCap !==
            budgetCapText(saved.budgets.monthlyInstallationTokenCap) ||
        caps.monthlyUserTokenCap !== budgetCapText(saved.budgets.monthlyUserTokenCap) ||
        caps.perRunTokenCap !== budgetCapText(saved.budgets.perRunTokenCap) ||
        caps.monthlyImageGenerationCap !== budgetCapText(saved.budgets.monthlyImageGenerationCap)
    const busy = capsPending || togglePending

    function applySaved(value: AssistantUsage) {
        setSaved(value)
        setPaused(value.budgets.automationsPaused)
    }

    async function save(event: FormEvent) {
        event.preventDefault()
        const input = budgetsInputFromCaps(caps, locale)
        if (input === undefined || botsInvalid) return
        setCapsPending(true)
        setCapsError(null)
        setNotice(null)
        try {
            const value = await onSaveBudgets({ ...input, botsPerPerson: parsedBots })
            applySaved(value)
            setCaps(budgetCapFieldsFromSaved(value.budgets))
            setBots(String(value.budgets.botsPerPerson))
            setNotice(m.assistant_budgets_saved_message())
        } catch {
            setCapsError(m.assistant_budgets_save_failed_message())
        } finally {
            setCapsPending(false)
        }
    }

    async function toggle(next: boolean) {
        if (togglePending) return
        const previous = paused
        setPaused(next)
        setToggleError(null)
        setTogglePending(true)
        try {
            applySaved(await onTogglePaused(next))
        } catch {
            setPaused(previous)
            setToggleError(m.assistant_budgets_save_failed_message())
        } finally {
            setTogglePending(false)
        }
    }

    return (
        <div className="space-y-4">
            <AssistantUsageSummary installation={saved.installation} perUser={saved.perUser} />
            <form id="assistant-usage-budgets-form" noValidate onSubmit={event => void save(event)}>
                <SettingsCard>
                    <fieldset className="divide-y divide-border/50" disabled={busy}>
                        {capFields.map(field => (
                            <SettingsRow
                                key={field.key}
                                htmlFor={field.id}
                                title={field.label()}
                                control={
                                    <Input
                                        id={field.id}
                                        type="text"
                                        inputMode="numeric"
                                        autoComplete="off"
                                        placeholder="∞"
                                        className="w-32 text-right tabular-nums"
                                        aria-invalid={parsedCaps[field.key] === undefined}
                                        value={caps[field.key]}
                                        onChange={event => {
                                            setCaps(previous => ({
                                                ...previous,
                                                [field.key]: event.target.value,
                                            }))
                                            setCapsError(null)
                                            setNotice(null)
                                        }}
                                    />
                                }
                            />
                        ))}
                        <SettingsRow
                            className="flex-nowrap [&>span]:min-w-0"
                            htmlFor="assistant-budgets-bots"
                            title={botsPerPersonLabel()}
                            description={m.assistant_budgets_bots_note()}
                            control={
                                <Input
                                    id="assistant-budgets-bots"
                                    type="text"
                                    inputMode="numeric"
                                    autoComplete="off"
                                    className="w-32 text-right tabular-nums"
                                    aria-invalid={botsInvalid}
                                    value={bots}
                                    onChange={event => {
                                        setBots(event.target.value)
                                        setCapsError(null)
                                        setNotice(null)
                                    }}
                                />
                            }
                        />
                    </fieldset>
                    {capsInvalid ? (
                        <p
                            role="alert"
                            className="border-t border-border px-4 py-2.5 text-sm text-state-failed">
                            {m.assistant_budgets_invalid_message()}
                        </p>
                    ) : null}
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-3">
                        <div className="space-y-0.5 text-xs text-muted-foreground">
                            <p>{m.assistant_budgets_unlimited_hint()}</p>
                            {saved.monthlyImageGenerationCount !== undefined ? (
                                <p>
                                    {m.assistant_budgets_image_count_message({
                                        count: formatNumber(
                                            saved.monthlyImageGenerationCount,
                                            locale
                                        ),
                                    })}
                                </p>
                            ) : null}
                        </div>
                        <Button
                            type="submit"
                            size="sm"
                            aria-busy={capsPending}
                            disabled={capsPending || togglePending || !dirty || invalid}>
                            {m.common_save()}
                        </Button>
                    </div>
                </SettingsCard>
                {capsError ? (
                    <p role="alert" className="mt-2 text-sm text-state-failed">
                        {capsError}
                    </p>
                ) : null}
                {notice ? (
                    <p role="status" className="mt-2 text-sm">
                        {notice}
                    </p>
                ) : null}
            </form>
            <AssistantAutomationsPauseRow
                paused={paused}
                pending={togglePending}
                disabled={capsPending}
                error={toggleError}
                onToggle={next => void toggle(next)}
            />
        </div>
    )
}

export function AssistantUsageSummary({
    installation,
    perUser,
}: {
    readonly installation: UsageTotals
    readonly perUser: AssistantUsage['perUser']
}) {
    const { locale } = useLanguage()
    const stats = [
        { label: m.assistant_usage_total(), value: installation.totalTokens },
        { label: m.assistant_usage_input(), value: installation.inputTokens },
        { label: m.assistant_usage_output(), value: installation.outputTokens },
        { label: m.assistant_budgets_calls_label(), value: installation.events },
    ]
    const people = sortAssistantUsagePeople(perUser)
    return (
        <SettingsCard>
            <div className="px-4 py-3">
                <p className="text-sm font-medium">{m.assistant_budgets_month_label()}</p>
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 py-3 page-sm:grid-cols-4">
                    {stats.map(stat => (
                        <div key={stat.label} className="min-w-0">
                            <dd className="text-base font-semibold tabular-nums">
                                {formatNumber(stat.value, locale)}
                            </dd>
                            <dt className="mt-0.5 text-xs text-muted-foreground">{stat.label}</dt>
                        </div>
                    ))}
                </dl>
            </div>
            <div className="border-t border-border px-4 py-3">
                <p className="text-sm font-medium">{m.assistant_budgets_people_title()}</p>
                {people.length === 0 ? (
                    <p className="py-3 text-sm text-muted-foreground">
                        {m.assistant_budgets_empty()}
                    </p>
                ) : (
                    <div className="pt-2">
                        <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-4 text-xs text-muted-foreground">
                            <span aria-hidden="true" />
                            <span className="text-right">{m.assistant_usage_total()}</span>
                            <span className="text-right">{m.assistant_budgets_calls_label()}</span>
                        </div>
                        {people.map(person => (
                            <div
                                key={person.userId}
                                className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-4 border-t border-border/60 py-2 text-sm">
                                <span className="min-w-0 break-words">
                                    {assistantUsagePersonName(
                                        person,
                                        m.shared_former_participant()
                                    )}
                                </span>
                                <span className="text-right font-medium tabular-nums">
                                    {formatNumber(person.totalTokens, locale)}
                                </span>
                                <span className="text-right tabular-nums text-muted-foreground">
                                    {formatNumber(person.events, locale)}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </SettingsCard>
    )
}

/** The automations pause row on its own, so its pending and checked states render without a save. */
export function AssistantAutomationsPauseRow({
    paused,
    pending = false,
    disabled = false,
    error = null,
    onToggle,
}: {
    readonly paused: boolean
    readonly pending?: boolean
    readonly disabled?: boolean
    readonly error?: string | null
    readonly onToggle: (paused: boolean) => void
}) {
    return (
        <>
            <SettingsCard>
                <SettingsRow
                    control={
                        <Switch
                            aria-busy={pending}
                            checked={paused}
                            disabled={pending || disabled}
                            id="assistant-budgets-pause"
                            onCheckedChange={onToggle}
                        />
                    }
                    description={m.assistant_budgets_pause_description()}
                    htmlFor="assistant-budgets-pause"
                    title={m.assistant_budgets_pause_label()}
                />
            </SettingsCard>
            {error ? (
                <p className="mt-2 text-sm text-destructive-foreground" role="alert">
                    {error}
                </p>
            ) : null}
        </>
    )
}
