import {
    assistantClosedPlans,
    assistantConnectionInput,
    assistantConnectionKeepsKey,
    assistantConnectionStart,
    assistantLocalServers,
    assistantProviders,
    connectionModels,
    hidesOwnFreeModels,
    maxConnectionModels,
    withCatalogModel,
    type AssistantCatalogEntry,
    type AssistantConnectionForm,
} from '@postdot/core/assistant-connection-form'
import {
    assistantProviderDisplayName,
    assistantRegions,
    type AssistantProviderKind,
} from '@postdot/core/assistant-models'
import { foldSearchText } from '@postdot/core/settings-search'
import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'

import { api, ApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

export type AssistantSettings = Awaited<ReturnType<typeof api.getAssistantSettings>>
export type AssistantConnection = AssistantSettings['connections'][number]

export function AssistantConnectionDialog({
    open,
    onOpenChange,
    editing,
    onSaved,
}: {
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly editing: AssistantConnection | null
    readonly onSaved: (settings: AssistantSettings) => void
}) {
    useLanguage()
    const idPrefix = useId()
    const [form, setForm] = useState<AssistantConnectionForm>(() =>
        assistantConnectionStart(editing)
    )
    const [catalogSearch, setCatalogSearch] = useState('')
    const [pending, setPending] = useState<'save' | 'test' | null>(null)
    const [error, setError] = useState<string | null>(null)
    const [notice, setNotice] = useState<string | null>(null)

    useEffect(() => {
        if (!open) return
        setForm(assistantConnectionStart(editing))
        setCatalogSearch('')
        setPending(null)
        setError(null)
        setNotice(null)
    }, [open, editing])

    const catalog = useQuery({
        queryKey: ['assistant-models', form.provider],
        queryFn: () => api.listAssistantModels(form.provider),
        enabled: open && form.provider !== 'openai-compatible',
        staleTime: 60 * 60_000,
    })

    const compatibleLabel = m.assistant_settings_provider_compatible()
    const providerItems = useMemo(
        () =>
            Object.fromEntries(
                assistantProviders.map(kind => [
                    kind,
                    assistantProviderDisplayName(kind, compatibleLabel),
                ])
            ),
        [compatibleLabel]
    )

    const keyKept = assistantConnectionKeepsKey(form, editing)
    const region = assistantRegions[form.provider]
    const closedPlan = assistantClosedPlans[form.provider]
    const regionItems = {
        international: m.assistant_settings_region_international_label(),
        china: m.assistant_settings_region_china_label(),
    }

    const filteredCatalog = useMemo(() => {
        const list = catalog.data?.models ?? []
        const query = foldSearchText(catalogSearch.trim())
        if (query === '') return list.slice(0, 12)
        return list
            .filter(
                item =>
                    foldSearchText(item.id).includes(query) ||
                    foldSearchText(item.name).includes(query)
            )
            .slice(0, 20)
    }, [catalog.data?.models, catalogSearch])

    const existingModelIds = useMemo(
        () => new Set(form.models.map(item => item.id.trim()).filter(Boolean)),
        [form.models]
    )

    function update(patch: Partial<AssistantConnectionForm>) {
        setForm(previous => ({ ...previous, ...patch }))
        setError(null)
        setNotice(null)
    }

    const addCatalogModel = (modelId: string) =>
        update({ models: withCatalogModel(form.models, modelId) })

    async function handleSave(event: FormEvent) {
        event.preventDefault()
        setPending('save')
        setError(null)
        setNotice(null)
        try {
            const payload = assistantConnectionInput(form)
            const result =
                editing === null
                    ? await api.createAssistantConnection(payload)
                    : await api.updateAssistantConnection(editing.id, payload)
            onSaved(result.settings)
            onOpenChange(false)
        } catch (caught) {
            setError(connectionFailure(caught))
        } finally {
            setPending(null)
        }
    }

    async function handleTest() {
        const firstModel = connectionModels(form)[0]?.id ?? ''
        if (firstModel === '') {
            setError(m.assistant_settings_error_model())
            return
        }
        setPending('test')
        setError(null)
        setNotice(null)
        try {
            const { provider, baseUrl, contextWindow } = assistantConnectionInput(form)
            const result = await api.testAssistantConnection({
                ...(editing === null ? {} : { connectionId: editing.id }),
                provider,
                baseUrl,
                model: firstModel,
                contextWindow,
                ...(form.apiKey === undefined ? {} : { apiKey: form.apiKey }),
            })
            if (result.ok) {
                setNotice(
                    m.assistant_settings_test_ok({
                        seconds: formatMessageNumber(result.latencyMs / 1000, undefined, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                        }),
                    })
                )
            } else {
                setError(m.assistant_settings_test_failed({ detail: result.message }))
            }
        } catch (caught) {
            setError(connectionFailure(caught))
        } finally {
            setPending(null)
        }
    }

    const firstModelId = connectionModels(form)[0]?.id ?? ''

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                size="form"
                padding="none"
                className="flex max-h-[85dvh] flex-col gap-0 overflow-hidden">
                <DialogHeader className="shrink-0 border-b border-border px-5 py-4">
                    <DialogTitle>
                        {editing === null
                            ? m.assistant_connection_add()
                            : m.assistant_connection_edit()}
                    </DialogTitle>
                </DialogHeader>
                <form
                    id={`${idPrefix}-form`}
                    className="flex min-h-0 flex-1 flex-col overflow-hidden"
                    onSubmit={event => void handleSave(event)}>
                    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                        <fieldset disabled={pending !== null} className="space-y-4">
                            <Field>
                                <FieldLabel htmlFor={`${idPrefix}-provider`}>
                                    {m.assistant_settings_provider()}
                                </FieldLabel>
                                <Select
                                    items={providerItems}
                                    value={form.provider}
                                    onValueChange={value => {
                                        if (value === null) return
                                        const nextProvider = value as AssistantProviderKind
                                        update({
                                            provider: nextProvider,
                                            ...(nextProvider !== form.provider
                                                ? { models: [{ id: '', note: '' }] }
                                                : {}),
                                        })
                                        setCatalogSearch('')
                                    }}>
                                    <SelectTrigger id={`${idPrefix}-provider`}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent align="start">
                                        {assistantProviders.map(kind => (
                                            <SelectItem key={kind} value={kind}>
                                                {providerItems[kind]}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            </Field>

                            <Field>
                                <FieldLabel htmlFor={`${idPrefix}-label`}>
                                    {m.assistant_connection_label()}
                                </FieldLabel>
                                <Input
                                    id={`${idPrefix}-label`}
                                    maxLength={80}
                                    value={form.label}
                                    onChange={event => update({ label: event.target.value })}
                                    placeholder={m.assistant_connection_label_placeholder()}
                                />
                            </Field>

                            {region ? (
                                <Field>
                                    <FieldLabel htmlFor={`${idPrefix}-region`}>
                                        {m.assistant_settings_region_label()}
                                    </FieldLabel>
                                    <Select
                                        items={regionItems}
                                        value={
                                            form.baseUrl === region.china
                                                ? 'china'
                                                : 'international'
                                        }
                                        onValueChange={value =>
                                            update({
                                                baseUrl: value === 'china' ? region.china : '',
                                            })
                                        }>
                                        <SelectTrigger id={`${idPrefix}-region`}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent align="start">
                                            <SelectItem value="international">
                                                {regionItems.international}
                                            </SelectItem>
                                            <SelectItem value="china">
                                                {regionItems.china}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <FieldDescription>
                                        {m.assistant_settings_region_hint()}
                                    </FieldDescription>
                                </Field>
                            ) : null}

                            {form.provider === 'openai-compatible' ? (
                                <Field>
                                    <FieldLabel htmlFor={`${idPrefix}-base-url`}>
                                        {m.assistant_settings_base_url()}
                                    </FieldLabel>
                                    <Input
                                        id={`${idPrefix}-base-url`}
                                        type="url"
                                        required={form.enabled}
                                        value={form.baseUrl}
                                        onChange={event => update({ baseUrl: event.target.value })}
                                        autoComplete="off"
                                        placeholder="http://ollama:11434/v1"
                                    />
                                    <FieldDescription>
                                        {m.assistant_settings_base_url_hint()}
                                    </FieldDescription>
                                    <div className="flex flex-wrap items-center gap-1 pt-1">
                                        <span className="text-muted-foreground text-xs pe-1">
                                            {m.assistant_settings_local_preset_label()}
                                        </span>
                                        {assistantLocalServers.map(preset => (
                                            <Button
                                                key={preset.name}
                                                type="button"
                                                variant="outline"
                                                size="sm"
                                                onClick={() => update({ baseUrl: preset.url })}>
                                                {preset.name}
                                            </Button>
                                        ))}
                                    </div>
                                    <FieldDescription>
                                        {m.assistant_settings_local_preset_hint()}
                                    </FieldDescription>
                                </Field>
                            ) : null}

                            <div className="space-y-2">
                                <Field>
                                    <FieldLabel htmlFor={`${idPrefix}-api-key`}>
                                        {m.assistant_settings_api_key()}
                                    </FieldLabel>
                                    <Input
                                        id={`${idPrefix}-api-key`}
                                        type="password"
                                        required={
                                            form.enabled &&
                                            form.provider !== 'openai-compatible' &&
                                            !keyKept
                                        }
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
                                        {form.provider === 'openai-compatible'
                                            ? m.assistant_settings_api_key_hint_server()
                                            : m.assistant_settings_api_key_hint()}
                                    </FieldDescription>
                                    {form.provider === 'mistral' || form.provider === 'meta' ? (
                                        <FieldDescription>
                                            {form.provider === 'mistral'
                                                ? m.assistant_settings_mistral_key_hint()
                                                : m.assistant_settings_meta_key_hint()}
                                        </FieldDescription>
                                    ) : null}
                                    {closedPlan ? (
                                        <FieldDescription>
                                            {m.assistant_settings_plan_key_hint({
                                                plan: closedPlan,
                                            })}
                                        </FieldDescription>
                                    ) : null}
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
                            </div>

                            <fieldset className="space-y-2.5">
                                <legend className="text-sm font-medium">
                                    {m.assistant_enabled_models()}
                                </legend>
                                <datalist id={`${idPrefix}-catalog`}>
                                    {(catalog.data?.models ?? []).map(model => (
                                        <option key={model.id} value={model.id}>
                                            {model.name}
                                        </option>
                                    ))}
                                </datalist>

                                {form.provider !== 'openai-compatible' &&
                                (catalog.data?.models.length ?? 0) > 0 ? (
                                    <div className="space-y-2 rounded-md border border-border bg-surface-inset/40 p-2.5">
                                        <Input
                                            type="search"
                                            aria-label={m.assistant_catalog_search()}
                                            placeholder={m.assistant_catalog_search()}
                                            value={catalogSearch}
                                            onChange={event => setCatalogSearch(event.target.value)}
                                        />
                                        <div className="max-h-56 space-y-1 overflow-y-auto">
                                            {filteredCatalog.map(model => {
                                                const added = existingModelIds.has(model.id)
                                                return (
                                                    <div
                                                        key={model.id}
                                                        className="flex items-center justify-between gap-2 rounded-md px-2 py-1 text-xs hover:bg-surface-hover">
                                                        <span className="min-w-0 flex-1">
                                                            <span className="block truncate">
                                                                <span className="font-medium text-foreground">
                                                                    {model.id}
                                                                </span>
                                                                {model.name !== model.id ? (
                                                                    <span className="ms-1.5 text-muted-foreground">
                                                                        {model.name}
                                                                    </span>
                                                                ) : null}
                                                            </span>
                                                            <CatalogFacts model={model} />
                                                        </span>
                                                        <Button
                                                            type="button"
                                                            size="sm"
                                                            variant="ghost"
                                                            disabled={
                                                                added ||
                                                                form.models.length >=
                                                                    maxConnectionModels
                                                            }
                                                            onClick={() =>
                                                                addCatalogModel(model.id)
                                                            }
                                                            className="h-6 px-2 text-xs">
                                                            {added
                                                                ? m.assistant_catalog_added()
                                                                : m.assistant_catalog_add()}
                                                        </Button>
                                                    </div>
                                                )
                                            })}
                                        </div>
                                        {hidesOwnFreeModels(form.provider) ? (
                                            <FieldDescription>
                                                {m.assistant_settings_error_opencode_free()}
                                            </FieldDescription>
                                        ) : null}
                                    </div>
                                ) : null}

                                <div className="space-y-2">
                                    {form.models.map((model, index) => (
                                        <div
                                            key={index}
                                            className="grid gap-2 rounded-md border border-border p-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                                            <Field>
                                                <FieldLabel htmlFor={`${idPrefix}-model-${index}`}>
                                                    {m.assistant_settings_model()}
                                                </FieldLabel>
                                                <Input
                                                    id={`${idPrefix}-model-${index}`}
                                                    list={
                                                        form.provider === 'openai-compatible'
                                                            ? undefined
                                                            : `${idPrefix}-catalog`
                                                    }
                                                    maxLength={200}
                                                    value={model.id}
                                                    onChange={event => {
                                                        const id = event.target.value
                                                        update({
                                                            models: form.models.map(
                                                                (item, position) =>
                                                                    position === index
                                                                        ? { ...item, id }
                                                                        : item
                                                            ),
                                                        })
                                                    }}
                                                />
                                            </Field>
                                            <Field>
                                                <FieldLabel htmlFor={`${idPrefix}-note-${index}`}>
                                                    {m.assistant_model_note()}
                                                </FieldLabel>
                                                <Input
                                                    id={`${idPrefix}-note-${index}`}
                                                    maxLength={120}
                                                    value={model.note ?? ''}
                                                    onChange={event =>
                                                        update({
                                                            models: form.models.map(
                                                                (item, position) =>
                                                                    position === index
                                                                        ? {
                                                                              ...item,
                                                                              note: event.target
                                                                                  .value,
                                                                          }
                                                                        : item
                                                            ),
                                                        })
                                                    }
                                                />
                                            </Field>
                                            <Button
                                                type="button"
                                                variant="ghost"
                                                size="sm"
                                                className="justify-self-end self-end"
                                                disabled={form.models.length <= 1}
                                                onClick={() =>
                                                    update({
                                                        models: form.models.filter(
                                                            (_, position) => position !== index
                                                        ),
                                                    })
                                                }>
                                                {m.common_delete()}
                                            </Button>
                                            {form.provider === 'openai-compatible' ? (
                                                <label className="flex items-center gap-2 text-sm sm:col-span-3">
                                                    <Checkbox
                                                        aria-describedby={`${idPrefix}-images-hint`}
                                                        checked={model.images === true}
                                                        onCheckedChange={checked =>
                                                            update({
                                                                models: form.models.map(
                                                                    (item, position) =>
                                                                        position === index
                                                                            ? {
                                                                                  ...item,
                                                                                  images:
                                                                                      checked ===
                                                                                      true,
                                                                              }
                                                                            : item
                                                                ),
                                                            })
                                                        }
                                                    />
                                                    {m.assistant_model_images()}
                                                </label>
                                            ) : null}
                                        </div>
                                    ))}
                                </div>
                                {form.provider === 'openai-compatible' ? (
                                    <p
                                        id={`${idPrefix}-images-hint`}
                                        className="text-sm text-muted-foreground">
                                        {m.assistant_model_images_hint()}
                                    </p>
                                ) : null}
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    disabled={form.models.length >= maxConnectionModels}
                                    onClick={() =>
                                        update({ models: [...form.models, { id: '', note: '' }] })
                                    }>
                                    {m.assistant_add_model()}
                                </Button>
                            </fieldset>

                            <Field>
                                <FieldLabel htmlFor={`${idPrefix}-context`}>
                                    {m.assistant_settings_context()}
                                </FieldLabel>
                                <Input
                                    id={`${idPrefix}-context`}
                                    type="number"
                                    inputMode="numeric"
                                    min={4000}
                                    max={2000000}
                                    value={form.contextWindow}
                                    onChange={event =>
                                        update({ contextWindow: event.target.value })
                                    }
                                />
                                <FieldDescription>
                                    {form.provider === 'openai-compatible'
                                        ? m.assistant_settings_context_hint()
                                        : m.assistant_settings_context_model_hint()}
                                </FieldDescription>
                            </Field>

                            <div className="flex items-center justify-between gap-4 rounded-md border border-border px-3 py-2.5">
                                <label
                                    htmlFor={`${idPrefix}-enabled`}
                                    className="text-sm font-medium">
                                    {m.assistant_connection_enabled()}
                                </label>
                                <Switch
                                    id={`${idPrefix}-enabled`}
                                    checked={form.enabled}
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            </div>

                            {error ? (
                                <p role="alert" className="text-sm text-destructive-foreground">
                                    {error}
                                </p>
                            ) : null}
                            {notice ? (
                                <p role="status" className="text-sm">
                                    {notice}
                                </p>
                            ) : null}
                        </fieldset>
                    </div>

                    <DialogFooter className="mx-0 mb-0 shrink-0 border-t border-border bg-popover px-5 py-3 sm:items-center sm:justify-between">
                        <Button
                            type="button"
                            variant="outline"
                            disabled={pending !== null || firstModelId === ''}
                            onClick={() => void handleTest()}>
                            {pending === 'test'
                                ? m.assistant_settings_testing()
                                : m.assistant_settings_test()}
                        </Button>
                        <div className="flex flex-col-reverse gap-2 sm:flex-row">
                            <Button
                                type="button"
                                variant="ghost"
                                disabled={pending !== null}
                                onClick={() => onOpenChange(false)}>
                                {m.common_cancel()}
                            </Button>
                            <Button type="submit" disabled={pending !== null}>
                                {m.common_save()}
                            </Button>
                        </div>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

/** What a model costs, in money or in data, when its service tells it. */
function CatalogFacts({ model }: { readonly model: AssistantCatalogEntry }) {
    const facts = [
        model.free
            ? m.assistant_model_free()
            : model.price
              ? m.assistant_model_price_label({
                    input: `$${formatMessageNumber(model.price.input)}`,
                    output: `$${formatMessageNumber(model.price.output)}`,
                })
              : null,
        model.trainsOnData ? m.assistant_model_trains_label() : null,
        model.limitedRegions ? m.assistant_model_regions_label() : null,
    ].filter(fact => fact !== null)
    return facts.length === 0 ? null : (
        <span className="flex flex-wrap gap-x-3 text-muted-foreground">
            {facts.map(fact => (
                <span key={fact}>{fact}</span>
            ))}
        </span>
    )
}

export function connectionFailure(caught: unknown): string {
    if (caught instanceof ApiError) {
        switch (caught.code) {
            case 'assistant_missing_fields':
                return m.assistant_settings_error_model()
            case 'assistant_invalid_base_url':
                return m.assistant_settings_error_base_url()
            case 'assistant_missing_api_key':
                return m.assistant_settings_error_api_key()
            case 'assistant_unsupported_model':
                return m.assistant_model_missing_error()
            case 'assistant_refused_model':
                return m.assistant_settings_error_opencode_free()
            case 'assistant_too_many_connections':
                return m.assistant_connection_error_too_many()
        }
    }
    return m.assistant_settings_save_failed()
}
