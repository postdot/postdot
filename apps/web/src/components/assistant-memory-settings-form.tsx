import { assistantMemoryLimitRanges } from '@postdot/core'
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
import { Field, FieldLabel } from '@postdot/ui/components/field'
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
import { formatNumber } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { parseLocalizedNumber } from '@/lib/localized-number'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

type Settings = Awaited<ReturnType<typeof api.getAssistantSettings>>
type Limit = keyof typeof assistantMemoryLimitRanges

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
                message={m.memory_settings_save_failed()}
                onRetry={() => void query.refetch()}
                retryLabel={m.common_retry()}
            />
        )
    return <MemoryFields key={JSON.stringify(query.data.memory)} settings={query.data} />
}

function MemoryFields({ settings }: { readonly settings: Settings }) {
    const { locale } = useLanguage()
    const client = useQueryClient()
    const saved = settings.memory
    const [form, setForm] = useState(() => ({
        enabled: saved.enabled,
        maxEntriesAllProjects: saved.maxEntriesAllProjects,
        maxEntriesPerProject: saved.maxEntriesPerProject,
        maxCharactersAllProjects: saved.maxCharactersAllProjects,
        maxCharactersPerProject: saved.maxCharactersPerProject,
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

    async function save(event: FormEvent) {
        event.preventDefault()
        const outOfRange = limitFields.some(
            field =>
                form[field.key] < assistantMemoryLimitRanges[field.key].minimum ||
                form[field.key] > assistantMemoryLimitRanges[field.key].maximum
        )
        if (outOfRange) {
            setError(m.memory_settings_save_failed())
            return
        }
        setPending(true)
        setError(null)
        try {
            const value = await api.saveAssistantSettings({
                enabled: settings.enabled,
                limits: settings.limits,
                memory: form,
            })
            client.setQueryData(assistantSettingsQueryKey, value)
            setDirty(false)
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
                    <fieldset disabled={pending}>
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
                        <div className="grid gap-4 px-4 py-3 page-sm:grid-cols-2">
                            {limitFields.map(field => (
                                <Field key={field.key}>
                                    <FieldLabel htmlFor={`assistant-memory-${field.key}`}>
                                        {field.label()}
                                    </FieldLabel>
                                    <Input
                                        id={`assistant-memory-${field.key}`}
                                        type="text"
                                        inputMode="numeric"
                                        aria-invalid={
                                            form[field.key] <
                                                assistantMemoryLimitRanges[field.key].minimum ||
                                            form[field.key] >
                                                assistantMemoryLimitRanges[field.key].maximum
                                        }
                                        value={formatNumber(form[field.key], locale)}
                                        onChange={event => {
                                            const parsed = parseLocalizedNumber(
                                                event.target.value,
                                                locale
                                            )
                                            if (Number.isFinite(parsed))
                                                update({ [field.key]: Math.trunc(parsed) })
                                        }}
                                    />
                                </Field>
                            ))}
                            <p className="text-xs text-muted-foreground page-sm:col-span-2">
                                {m.memory_settings_limits_hint()}
                            </p>
                            {limitFields.some(
                                field =>
                                    form[field.key] <
                                        assistantMemoryLimitRanges[field.key].minimum ||
                                    form[field.key] > assistantMemoryLimitRanges[field.key].maximum
                            ) ? (
                                <p
                                    role="alert"
                                    className="text-sm text-destructive page-sm:col-span-2">
                                    {m.settings_limits_out_of_range()}
                                </p>
                            ) : null}
                        </div>
                        <SettingsRow
                            title={m.memory_settings_count({
                                count: formatMessageNumber(saved.entryCount),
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
                    <p role="alert" className="text-sm text-destructive">
                        {error}
                    </p>
                ) : null}
            </form>
            {dirty ? (
                <UnsavedChangesBar
                    error={error}
                    message={m.common_unsaved_changes()}
                    pending={pending}
                    onSave={() => submitForm('assistant-memory-settings-form')}
                    onDiscard={() => {
                        setForm({
                            enabled: saved.enabled,
                            maxEntriesAllProjects: saved.maxEntriesAllProjects,
                            maxEntriesPerProject: saved.maxEntriesPerProject,
                            maxCharactersAllProjects: saved.maxCharactersAllProjects,
                            maxCharactersPerProject: saved.maxCharactersPerProject,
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
                                count: formatMessageNumber(saved.entryCount),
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
