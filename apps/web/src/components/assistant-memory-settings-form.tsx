import {
    assistantMemoryLimitsFromParsed,
    parseAssistantMemoryLimits,
    type AssistantMemoryLimitKey,
} from '@postdot/core/assistant-settings-forms'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { NotebookBookmarkIcon } from '@solar-icons/react/linear/notebook-bookmark'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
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
import { api } from '@/lib/api'
import { assistantSettingsQueryKey } from '@/lib/assistant-settings-location'
import { botWords } from '@/lib/dots'
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { parseLocalizedNumber } from '@/lib/localized-number'
import * as m from '@/paraglide/messages.js'

type Settings = Awaited<ReturnType<typeof api.getAssistantSettings>>
type Limit = AssistantMemoryLimitKey

const limitFields: readonly { readonly key: Limit; readonly label: () => string }[] = [
    { key: 'maxEntriesAllProjects', label: m.memory_settings_entries_all },
    { key: 'maxEntriesPerProject', label: m.memory_settings_entries_project },
    { key: 'maxCharactersAllProjects', label: m.memory_settings_characters_all },
    { key: 'maxCharactersPerProject', label: m.memory_settings_characters_project },
]

/**
 * Settings > Assistant, Memory group (ADR-106 §8): the installation switch, the four limits, the
 * number of saved entries (never their text) and "Delete all memories".
 */
export function AssistantMemorySettingsForm() {
    const query = useQuery({
        queryKey: assistantSettingsQueryKey,
        queryFn: api.getAssistantSettings,
    })
    if (query.isPending) return <SettingsLoadingState label={m.common_loading()} />
    if (query.isError)
        return (
            <SettingsErrorState
                message={m.common_settings_load_error_message()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return <MemoryFields key={JSON.stringify(query.data.memory)} settings={query.data} />
}

function entryText(raw: string, locale: string): string {
    if (raw.trim() === '') return ''
    const parsed = parseLocalizedNumber(raw, locale)
    return Number.isFinite(parsed) ? String(Math.trunc(parsed)) : raw
}

function limitFieldValue(text: string, locale: string): string {
    if (text.trim() === '') return ''
    const parsed = parseLocalizedNumber(text, locale)
    return Number.isFinite(parsed) ? formatNumber(parsed, locale) : text
}

function MemoryFields({ settings }: { readonly settings: Settings }) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const saved = settings.memory
    const [form, setForm] = useState(() => ({
        enabled: saved.enabled,
        maxEntriesAllProjects: String(saved.maxEntriesAllProjects),
        maxEntriesPerProject: String(saved.maxEntriesPerProject),
        maxCharactersAllProjects: String(saved.maxCharactersAllProjects),
        maxCharactersPerProject: String(saved.maxCharactersPerProject),
    }))
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [confirming, setConfirming] = useState(false)

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setDirty(true)
        setError(null)
    }

    const parsedValues = parseAssistantMemoryLimits(form, locale, parseLocalizedNumber)
    const parsedLimits = assistantMemoryLimitsFromParsed(parsedValues)
    const outOfRange = parsedLimits === undefined

    async function save(event: FormEvent) {
        event.preventDefault()
        if (parsedLimits === undefined) {
            setError(m.settings_limits_out_of_range())
            return
        }
        setPending(true)
        setError(null)
        try {
            const value = await api.saveAssistantSettings({
                enabled: settings.enabled,
                limits: settings.limits,
                memory: {
                    enabled: form.enabled,
                    ...parsedLimits,
                },
            })
            client.setQueryData(assistantSettingsQueryKey, value)
            setDirty(false)
        } catch {
            setError(m.memory_settings_save_failed())
        } finally {
            setPending(false)
        }
    }

    /** Memory was never decided on: the Assistant keeps none, and dots do until this. */
    async function turnOffForDots() {
        setPending(true)
        setError(null)
        try {
            const { entryCount: _entryCount, ...memory } = saved
            const value = await api.saveAssistantSettings({
                enabled: settings.enabled,
                limits: settings.limits,
                memory: { ...memory, enabled: false, chosen: true },
            })
            client.setQueryData(assistantSettingsQueryKey, value)
        } catch {
            setError(m.memory_settings_save_failed())
        } finally {
            setPending(false)
        }
    }

    async function eraseAll() {
        setPending(true)
        setError(null)
        try {
            await api.eraseAssistantMemories()
            await client.invalidateQueries({ queryKey: assistantSettingsQueryKey })
            setConfirming(false)
        } catch {
            setError(m.memory_settings_save_failed())
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="assistant-memory-settings-title"
            title={m.memory_settings_title()}
            info={m.memory_settings_description()}>
            <form
                id="assistant-memory-settings-form"
                className="space-y-4"
                noValidate
                onSubmit={event => void save(event)}>
                <SettingsCard>
                    <fieldset className="divide-y divide-border/50" disabled={pending}>
                        <SettingsRow
                            htmlFor="assistant-memory-installation"
                            icon={<NotebookBookmarkIcon />}
                            title={m.memory_settings_switch()}
                            description={m.memory_settings_notice()}
                            control={
                                <Switch
                                    id="assistant-memory-installation"
                                    checked={form.enabled}
                                    onCheckedChange={enabled => update({ enabled })}
                                />
                            }
                        />
                        {saved.enabled || saved.chosen || form.enabled ? null : (
                            <SettingsRow
                                title={m.dot_memory_installation_message({ bots: botWords().bots })}
                                control={
                                    <Button
                                        type="button"
                                        size="sm"
                                        variant="ghost"
                                        onClick={() => void turnOffForDots()}>
                                        {m.dot_memory_installation_button()}
                                    </Button>
                                }
                            />
                        )}
                        <Disclosure
                            open={outOfRange ? true : undefined}
                            summary={
                                <span className="text-sm font-medium">
                                    {m.assistant_settings_limits()}
                                </span>
                            }
                            summaryClassName="px-4 py-3">
                            <div className="divide-y divide-border/50 border-t border-border/50">
                                {limitFields.map(field => (
                                    <SettingsRow
                                        key={field.key}
                                        htmlFor={`assistant-memory-${field.key}`}
                                        title={field.label()}
                                        control={
                                            <Input
                                                id={`assistant-memory-${field.key}`}
                                                type="text"
                                                inputMode="numeric"
                                                autoComplete="off"
                                                className="w-24 text-right tabular-nums"
                                                aria-invalid={parsedValues[field.key] === undefined}
                                                value={limitFieldValue(form[field.key], locale)}
                                                onChange={event =>
                                                    update({
                                                        [field.key]: entryText(
                                                            event.target.value,
                                                            locale
                                                        ),
                                                    })
                                                }
                                            />
                                        }
                                    />
                                ))}
                                <p className="px-4 py-2.5 text-xs text-muted-foreground">
                                    {m.memory_settings_limits_hint()}
                                </p>
                                {outOfRange ? (
                                    <p
                                        role="alert"
                                        className="px-4 py-2.5 text-sm text-state-failed">
                                        {m.settings_limits_out_of_range()}
                                    </p>
                                ) : null}
                            </div>
                        </Disclosure>
                        <SettingsRow
                            title={m.memory_settings_count({
                                count: saved.entryCount,
                            })}
                            control={
                                <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    disabled={saved.entryCount === 0}
                                    onClick={() => setConfirming(true)}>
                                    <TrashBinMinimalisticIcon aria-hidden="true" />
                                    {m.memory_settings_delete_all()}
                                </Button>
                            }
                        />
                    </fieldset>
                </SettingsCard>
                {error && !dirty ? (
                    <p role="alert" className="text-sm text-state-failed">
                        {error}
                    </p>
                ) : null}
            </form>
            {dirty ? (
                <UnsavedChangesBar
                    canSave={!outOfRange}
                    error={error}
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('assistant-memory-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            maxEntriesAllProjects: String(saved.maxEntriesAllProjects),
                            maxEntriesPerProject: String(saved.maxEntriesPerProject),
                            maxCharactersAllProjects: String(saved.maxCharactersAllProjects),
                            maxCharactersPerProject: String(saved.maxCharactersPerProject),
                        })
                        setDirty(false)
                        setError(null)
                    }}
                />
            ) : null}
            <Dialog open={confirming} onOpenChange={open => !open && setConfirming(false)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.memory_settings_delete_all_title()}</DialogTitle>
                        <DialogDescription>
                            {m.memory_settings_delete_all_description({
                                count: saved.entryCount,
                            })}{' '}
                            {m.memory_search_erasure()}
                        </DialogDescription>
                    </DialogHeader>
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={pending}
                            onClick={() => void eraseAll()}>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.memory_settings_delete_all()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </SettingsSection>
    )
}
