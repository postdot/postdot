import { Button } from '@postdot/ui/components/button'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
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
    const input = () => {
        const { apiKey, searchesPerDay, pageReadsPerDay, ...rest } = form
        return {
            ...rest,
            searchesPerDay: Number(searchesPerDay),
            pageReadsPerDay: Number(pageReadsPerDay),
            ...(apiKey === undefined ? {} : { apiKey }),
        }
    }

    async function save(event: FormEvent) {
        event.preventDefault()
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
                    <fieldset disabled={pending !== null}>
                        <div className="space-y-5 p-4">
                            <Field>
                                <FieldLabel htmlFor="web-search-provider">
                                    {m.web_search_settings_provider()}
                                </FieldLabel>
                                <Select
                                    items={Object.fromEntries(
                                        providers.map(id => [id, providerLabels[id]()])
                                    )}
                                    value={form.provider}
                                    onValueChange={value => {
                                        if (value !== null) update({ provider: value as Provider })
                                    }}>
                                    <SelectTrigger id="web-search-provider">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent align="start">
                                        {providers.map(id => (
                                            <SelectItem key={id} value={id}>
                                                {providerLabels[id]()}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Field>
                            {tinyfish ? (
                                <>
                                    <Field>
                                        <FieldLabel htmlFor="web-search-api-key">
                                            {m.assistant_settings_api_key()}
                                        </FieldLabel>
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
                                        <FieldDescription>
                                            {m.web_search_settings_api_key_hint()}
                                        </FieldDescription>
                                    </Field>
                                    {keyKept ? (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            onClick={() => update({ apiKey: null })}>
                                            {m.assistant_settings_api_key_remove()}
                                        </Button>
                                    ) : null}
                                </>
                            ) : (
                                <Field>
                                    <FieldLabel htmlFor="web-search-searxng-url">
                                        {m.web_search_settings_searxng_url()}
                                    </FieldLabel>
                                    <Input
                                        id="web-search-searxng-url"
                                        type="url"
                                        required
                                        value={form.searxngUrl}
                                        onChange={event =>
                                            update({ searxngUrl: event.target.value })
                                        }
                                        autoComplete="off"
                                        placeholder="http://searxng:8080"
                                    />
                                    <FieldDescription>
                                        {m.web_search_settings_searxng_url_hint()}
                                    </FieldDescription>
                                </Field>
                            )}
                            <div className="grid gap-5 sm:grid-cols-2">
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
                            </div>
                            <div className="space-y-2 text-sm text-muted-foreground">
                                <p>
                                    {tinyfish
                                        ? m.web_search_settings_privacy_tinyfish()
                                        : m.web_search_settings_privacy_searxng()}
                                </p>
                                <p>{m.web_search_settings_pages()}</p>
                            </div>
                        </div>
                        <div className="border-t border-border px-4 py-3">
                            <Button
                                type="button"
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
                    <p role="alert" className="text-sm text-destructive">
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
    return (
        <Field>
            <FieldLabel htmlFor={id}>{label}</FieldLabel>
            <Input
                id={id}
                type="number"
                inputMode="numeric"
                required
                min={1}
                max={budgetMaximum}
                step={1}
                value={value}
                onChange={event => onChange(event.target.value)}
            />
            <FieldDescription>{hint}</FieldDescription>
        </Field>
    )
}
