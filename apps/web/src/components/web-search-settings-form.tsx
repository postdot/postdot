import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import { submitForm, UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, ApiError } from '@/lib/api'
import { useIsLabsFeatureEnabled } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type WebSearchSettings = Awaited<ReturnType<typeof api.getWebSearchSettings>>
type Provider = WebSearchSettings['provider']

const queryKey = ['installation-web-search'] as const

const providerLabels: Record<Provider, () => string> = {
    tinyfish: () => 'TinyFish',
    searxng: m.web_search_settings_provider_searxng,
}
const providers = Object.keys(providerLabels) as Provider[]

const budgetMaximum = 10_000

/**
 * Assistant web search (SPEC-019): shown only while the Labs switch `assistant-web-search` is
 * on. The switch turns the feature on; this section picks the search service and its budgets.
 */
export function WebSearchSettingsForm() {
    if (!useIsLabsFeatureEnabled('assistant-web-search')) return null
    return <WebSearchSettings />
}

function WebSearchSettings() {
    const client = useQueryClient()
    const query = useQuery({ queryKey, queryFn: api.getWebSearchSettings })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.web_search_settings_load_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return (
        <WebSearchFields
            initial={query.data}
            onSaved={value => client.setQueryData(queryKey, value)}
        />
    )
}

function WebSearchFields({
    initial,
    onSaved,
}: {
    readonly initial: WebSearchSettings
    readonly onSaved: (value: WebSearchSettings) => void
}) {
    useLanguage()
    const fromSaved = (value: WebSearchSettings) => ({
        provider: value.provider,
        searxngUrl: value.searxngUrl,
        searchesPerDay: String(value.searchesPerDay),
        pageReadsPerDay: String(value.pageReadsPerDay),
        apiKey: undefined as string | null | undefined,
    })
    const [form, setForm] = useState(() => fromSaved(initial))
    const [saved, setSaved] = useState(initial)
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setDirty(true)
        setNotice(null)
        setError(null)
    }
    const parsedSearches = /^\d+$/.test(form.searchesPerDay.trim())
        ? Number.parseInt(form.searchesPerDay.trim(), 10)
        : Number.NaN
    const parsedPageReads = /^\d+$/.test(form.pageReadsPerDay.trim())
        ? Number.parseInt(form.pageReadsPerDay.trim(), 10)
        : Number.NaN
    const budgetsInvalid =
        !Number.isSafeInteger(parsedSearches) ||
        parsedSearches < 1 ||
        parsedSearches > budgetMaximum ||
        !Number.isSafeInteger(parsedPageReads) ||
        parsedPageReads < 1 ||
        parsedPageReads > budgetMaximum

    const input = () => {
        const { apiKey, searchesPerDay: _s, pageReadsPerDay: _p, ...rest } = form
        return {
            ...rest,
            searchesPerDay: Number.isSafeInteger(parsedSearches)
                ? parsedSearches
                : saved.searchesPerDay,
            pageReadsPerDay: Number.isSafeInteger(parsedPageReads)
                ? parsedPageReads
                : saved.pageReadsPerDay,
            ...(apiKey === undefined ? {} : { apiKey }),
        }
    }

    async function save(event: FormEvent) {
        event.preventDefault()
        if (budgetsInvalid) {
            setError(m.settings_limits_out_of_range())
            return
        }
        setPending('save')
        setError(null)
        setNotice(null)
        try {
            const value = await api.saveWebSearchSettings(input())
            setSaved(value)
            onSaved(value)
            setForm(fromSaved(value))
            setDirty(false)
            setNotice(
                value.ready
                    ? m.web_search_settings_saved()
                    : m.web_search_settings_saved_incomplete()
            )
        } catch (caught) {
            setError(failure(caught))
        } finally {
            setPending(null)
        }
    }

    async function test() {
        setPending('test')
        setError(null)
        setNotice(null)
        try {
            const result = await api.testWebSearchSettings(input())
            if (result.ok)
                setNotice(
                    m.web_search_settings_test_ok({
                        seconds: formatMessageNumber(result.latencyMs / 1000, undefined, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                        }),
                        results: formatMessageNumber(result.results),
                    })
                )
            else setError(m.web_search_settings_test_failed({ detail: result.message }))
        } catch (caught) {
            setError(failure(caught))
        } finally {
            setPending(null)
        }
    }

    const keyKept = saved.hasApiKey && form.apiKey !== null
    const tinyfish = form.provider === 'tinyfish'
    return (
        <SettingsSection
            info={m.web_search_settings_description()}
            id="web-search-settings-title"
            title={m.web_search_settings_title()}>
            {saved.ready ? null : (
                <SettingsStatusLine>{m.web_search_settings_not_ready()}</SettingsStatusLine>
            )}
            {saved.source === 'deployment' ? (
                <SettingsStatusLine>{m.assistant_settings_deployment()}</SettingsStatusLine>
            ) : null}
            <form
                id="web-search-settings-form"
                className="space-y-4"
                onSubmit={event => void save(event)}>
                <SettingsCard>
                    <fieldset className="divide-y divide-border/50" disabled={pending !== null}>
                        <SettingsRow
                            htmlFor="web-search-provider"
                            title={m.web_search_settings_provider()}
                            control={
                                <Select
                                    items={Object.fromEntries(
                                        providers.map(id => [id, providerLabels[id]()])
                                    )}
                                    value={form.provider}
                                    onValueChange={value => {
                                        if (value !== null) update({ provider: value as Provider })
                                    }}>
                                    <SelectTrigger
                                        id="web-search-provider"
                                        className="w-56 max-w-full">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent align="end">
                                        {providers.map(id => (
                                            <SelectItem key={id} value={id}>
                                                {providerLabels[id]()}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            }
                        />
                        {tinyfish ? (
                            <SettingsRow
                                align="start"
                                htmlFor="web-search-api-key"
                                title={m.assistant_settings_api_key()}
                                info={m.web_search_settings_api_key_hint()}
                                control={
                                    <div className="flex w-64 max-w-full flex-col items-end gap-1">
                                        <Input
                                            id="web-search-api-key"
                                            type="password"
                                            value={form.apiKey ?? ''}
                                            onChange={event =>
                                                update({ apiKey: event.target.value || undefined })
                                            }
                                            autoComplete="new-password"
                                            placeholder={
                                                keyKept
                                                    ? m.assistant_settings_api_key_saved()
                                                    : undefined
                                            }
                                        />
                                        {keyKept ? (
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="h-auto px-1.5 py-0.5 text-xs text-muted-foreground"
                                                onClick={() => update({ apiKey: null })}>
                                                {m.assistant_settings_api_key_remove()}
                                            </Button>
                                        ) : null}
                                    </div>
                                }
                            />
                        ) : (
                            <SettingsRow
                                htmlFor="web-search-searxng-url"
                                title={m.web_search_settings_searxng_url()}
                                info={m.web_search_settings_searxng_url_hint()}
                                control={
                                    <Input
                                        id="web-search-searxng-url"
                                        type="url"
                                        required
                                        className="w-64 max-w-full"
                                        value={form.searxngUrl}
                                        onChange={event =>
                                            update({ searxngUrl: event.target.value })
                                        }
                                        autoComplete="off"
                                        placeholder="http://searxng:8080"
                                    />
                                }
                            />
                        )}
                        <Disclosure
                            summary={
                                <span className="text-sm font-medium">
                                    {m.assistant_settings_limits()}
                                </span>
                            }
                            summaryClassName="px-4 py-3">
                            <div className="divide-y divide-border/50 border-t border-border/50">
                                <BudgetField
                                    id="web-search-searches-per-day"
                                    label={m.web_search_settings_searches_per_day()}
                                    hint={m.web_search_settings_searches_per_day_hint()}
                                    value={form.searchesPerDay}
                                    onChange={searchesPerDay => update({ searchesPerDay })}
                                />
                                <BudgetField
                                    id="web-search-page-reads-per-day"
                                    label={m.web_search_settings_page_reads_per_day()}
                                    hint={m.web_search_settings_page_reads_per_day_hint()}
                                    value={form.pageReadsPerDay}
                                    onChange={pageReadsPerDay => update({ pageReadsPerDay })}
                                />
                                <div className="space-y-1.5 px-4 py-3 text-xs text-muted-foreground">
                                    <p>
                                        {tinyfish
                                            ? m.web_search_settings_privacy_tinyfish()
                                            : m.web_search_settings_privacy_searxng()}
                                    </p>
                                    <p>{m.web_search_settings_pages()}</p>
                                </div>
                            </div>
                        </Disclosure>
                        <div className="px-4 py-3">
                            <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={
                                    pending !== null ||
                                    (tinyfish ? !keyKept && !form.apiKey : !form.searxngUrl)
                                }
                                onClick={() => void test()}>
                                {pending === 'test'
                                    ? m.assistant_settings_testing()
                                    : m.assistant_settings_test()}
                            </Button>
                        </div>
                    </fieldset>
                </SettingsCard>

                {error && !dirty && (
                    <p role="alert" className="text-sm text-state-failed">
                        {error}
                    </p>
                )}
                {notice && (
                    <p role="status" className="text-sm">
                        {notice}
                    </p>
                )}
            </form>
            {dirty ? (
                <UnsavedChangesBar
                    canSave={!budgetsInvalid}
                    error={dirty ? error : null}
                    message={m.common_unsaved_changes()}
                    pending={pending !== null}
                    onSave={() => submitForm('web-search-settings-form')}
                    onDiscard={() => {
                        setForm(fromSaved(saved))
                        setDirty(false)
                        setError(null)
                        setNotice(null)
                    }}
                />
            ) : null}
        </SettingsSection>
    )
}

function failure(caught: unknown): string {
    if (caught instanceof ApiError) {
        switch (caught.code) {
            case 'web_search_missing_api_key':
                return m.web_search_settings_error_api_key()
            case 'web_search_invalid_searxng_url':
                return m.web_search_settings_error_searxng_url()
        }
    }
    return m.assistant_settings_save_failed()
}

function BudgetField({
    id,
    label,
    hint,
    value,
    onChange,
}: {
    readonly id: string
    readonly label: string
    readonly hint: string
    readonly value: string
    readonly onChange: (value: string) => void
}) {
    const parsed = /^\d+$/.test(value.trim()) ? Number.parseInt(value.trim(), 10) : Number.NaN
    const invalid = !Number.isSafeInteger(parsed) || parsed < 1 || parsed > budgetMaximum
    return (
        <SettingsRow
            htmlFor={id}
            title={label}
            info={hint}
            control={
                <Input
                    id={id}
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    className="w-24 text-right tabular-nums"
                    aria-invalid={invalid}
                    value={value}
                    onChange={event => onChange(event.target.value)}
                />
            }
        />
    )
}
