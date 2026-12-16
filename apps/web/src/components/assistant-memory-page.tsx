import { assistantMemoryStatementMaxLength, type AssistantMemoryTopic } from '@postdot/core'
import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import {
    Dialog,
    DialogClose,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { Textarea } from '@postdot/ui/components/textarea'
import { AddIcon } from '@solar-icons/react/linear/add'
import { DownloadMinimalisticIcon } from '@solar-icons/react/linear/download-minimalistic'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { NotebookBookmarkIcon } from '@solar-icons/react/linear/notebook-bookmark'
import { Pen2Icon } from '@solar-icons/react/linear/pen-2'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useState, type FormEvent } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { EmptyState } from '@/components/empty-state'
import { ChannelAvatar } from '@/components/identity-visuals'
import { InstallationSettingLink } from '@/components/installation-setting-link'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsRow,
    SettingsSection,
    SettingsStatusLine,
} from '@/components/settings-layout'
import { api, ApiError, type AssistantMemory } from '@/lib/api'
import {
    assistantMemoryText,
    memoryInstallationGuidance,
    memoryTopicLabel,
    memoryTopics,
} from '@/lib/assistant-memory'
import { useDashboardGlobal } from '@/lib/dashboard-context'
import { formatDate } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

const memoriesKey = ['assistant-memories'] as const
const settingsKey = ['assistant-memory-settings'] as const
const allProjects = 'all'

interface Draft {
    readonly id: string | null
    readonly scope: string
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channelIds: readonly string[]
    readonly revision?: number
}

function failure(caught: unknown): string {
    if (caught instanceof ApiError) {
        if (caught.code === 'memory_full') return m.memory_error_full()
        if (caught.code === 'memory_credential') return m.memory_error_credential()
        if (caught.code === 'memory_off') return m.memory_error_off()
    }
    return m.memory_error_generic()
}

/**
 * Preferences > Assistant memory (ADR-106 §10): the person's switch and every saved preference,
 * grouped by scope, with edit, delete, add, download and delete all. User vocabulary only.
 */
export function AssistantMemoryPage() {
    const { locale } = useLanguage()
    const { isInstanceAdmin, projects } = useDashboardGlobal()
    const workspace = useAssistantWorkspace()
    const client = useQueryClient()
    const settings = useQuery({ queryKey: settingsKey, queryFn: api.getAssistantMemorySettings })
    const memories = useQuery({
        queryKey: memoriesKey,
        queryFn: () => api.listAssistantMemories(),
    })
    const [draft, setDraft] = useState<Draft | null>(null)
    const [toDelete, setToDelete] = useState<AssistantMemory | 'all' | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    const channels = useQuery({
        queryKey: ['assistant-memory-channels', draft?.scope],
        queryFn: () => api.listChannels(draft!.scope),
        enabled: draft !== null && draft.scope !== allProjects,
    })

    const entries = memories.data?.memories ?? []
    const count = entries.length
    const groups = useMemo(() => {
        const byScope = new Map<string, AssistantMemory[]>()
        for (const entry of entries) {
            const key = entry.projectId ?? allProjects
            byScope.set(key, [...(byScope.get(key) ?? []), entry])
        }
        return [...byScope.entries()].sort(([left], [right]) =>
            left === allProjects ? -1 : right === allProjects ? 1 : 0
        )
    }, [entries])
    const date = (value: number) => formatDate(value, 'UTC', locale)

    async function run(action: () => Promise<unknown>): Promise<boolean> {
        setPending(true)
        setError(null)
        try {
            await action()
            await client.invalidateQueries({ queryKey: memoriesKey })
            await client.invalidateQueries({ queryKey: settingsKey })
            return true
        } catch (caught) {
            setError(failure(caught))
            return false
        } finally {
            setPending(false)
        }
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (draft === null) return
        const projectId = draft.scope === allProjects ? null : draft.scope
        const channelIds =
            projectId === null || draft.channelIds.length === 0 ? null : [...draft.channelIds]
        const saved = await run(() =>
            draft.id === null
                ? api.saveAssistantMemory({
                      projectId,
                      topic: draft.topic,
                      statement: draft.statement,
                      channelIds,
                  })
                : api.updateAssistantMemory(draft.id, {
                      projectId,
                      topic: draft.topic,
                      statement: draft.statement,
                      channelIds,
                      ...(draft.revision === undefined ? {} : { revision: draft.revision }),
                  })
        )
        if (saved) setDraft(null)
    }

    function download() {
        const text = assistantMemoryText(entries, date, Date.now())
        const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }))
        const link = document.createElement('a')
        link.href = url
        link.download = 'assistant-memory.txt'
        link.click()
        URL.revokeObjectURL(url)
    }

    const status = settings.data
    const installationOff = status !== undefined && !status.installation.enabled
    const guidance = memoryInstallationGuidance({ installationOff, isInstanceAdmin })
    const canWrite = status?.active === true

    const editor =
        draft === null ? null : (
            <>
                {error ? (
                    <Alert variant="destructive">
                        <AlertTitle>{m.access_action_failed()}</AlertTitle>
                        <AlertDescription>{error}</AlertDescription>
                    </Alert>
                ) : null}
                <form className="grid gap-4" noValidate onSubmit={event => void submit(event)}>
                    <Field>
                        <FieldLabel htmlFor="assistant-memory-statement">
                            {m.memory_statement_label()}
                        </FieldLabel>
                        <Textarea
                            id="assistant-memory-statement"
                            maxLength={assistantMemoryStatementMaxLength}
                            placeholder={m.memory_statement_placeholder()}
                            value={draft.statement}
                            // Saving closes the form: nothing typed meanwhile could be kept.
                            readOnly={pending}
                            onChange={event =>
                                setDraft({ ...draft, statement: event.target.value })
                            }
                        />
                        <FieldDescription>{m.memory_statement_hint()}</FieldDescription>
                    </Field>
                    <Field>
                        <FieldLabel htmlFor="assistant-memory-topic">
                            {m.memory_topic_label()}
                        </FieldLabel>
                        <Select
                            value={draft.topic}
                            onValueChange={value => {
                                if (value !== null)
                                    setDraft({
                                        ...draft,
                                        topic: value as AssistantMemoryTopic,
                                    })
                            }}>
                            <SelectTrigger id="assistant-memory-topic" disabled={pending}>
                                <SelectValue>
                                    {(value: AssistantMemoryTopic) => memoryTopicLabel(value)}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent align="start">
                                {memoryTopics.map(topic => (
                                    <SelectItem key={topic} value={topic}>
                                        {memoryTopicLabel(topic)}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                    <Field>
                        <FieldLabel htmlFor="assistant-memory-scope">
                            {m.memory_scope_label()}
                        </FieldLabel>
                        <Select
                            value={draft.scope}
                            onValueChange={value => {
                                if (value !== null)
                                    setDraft({ ...draft, scope: value, channelIds: [] })
                            }}>
                            <SelectTrigger id="assistant-memory-scope" disabled={pending}>
                                <SelectValue>
                                    {(value: string) =>
                                        value === allProjects
                                            ? m.memory_scope_all()
                                            : m.memory_scope_project({
                                                  project:
                                                      projects.find(project => project.id === value)
                                                          ?.name ?? value,
                                              })
                                    }
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent align="start">
                                <SelectItem value={allProjects}>{m.memory_scope_all()}</SelectItem>
                                {projects.map(project => (
                                    <SelectItem key={project.id} value={project.id}>
                                        {m.memory_scope_project({ project: project.name })}
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </Field>
                    {draft.scope === allProjects ? null : (
                        <fieldset className="grid gap-1" disabled={pending}>
                            <legend className="text-sm font-medium">
                                {m.memory_channels_label()}
                            </legend>
                            <p className="text-xs text-muted-foreground">
                                {m.memory_channels_hint()}
                            </p>
                            {(channels.data?.channels ?? [])
                                .filter(channel => channel.state === 'active')
                                .map(channel => (
                                    <label
                                        key={channel.id}
                                        className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
                                        <Checkbox
                                            checked={draft.channelIds.includes(channel.id)}
                                            disabled={pending}
                                            onCheckedChange={() =>
                                                setDraft({
                                                    ...draft,
                                                    channelIds: draft.channelIds.includes(
                                                        channel.id
                                                    )
                                                        ? draft.channelIds.filter(
                                                              id => id !== channel.id
                                                          )
                                                        : [...draft.channelIds, channel.id],
                                                })
                                            }
                                        />
                                        <ChannelAvatar channel={channel} size="xs" />
                                        <bdi>{channel.name}</bdi>
                                    </label>
                                ))}
                        </fieldset>
                    )}
                    <div className="flex flex-wrap justify-end gap-2">
                        <Button
                            type="button"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => {
                                setDraft(null)
                                setError(null)
                            }}>
                            {m.common_cancel()}
                        </Button>
                        <Button type="submit" disabled={pending || draft.statement.trim() === ''}>
                            {m.common_save()}
                        </Button>
                    </div>
                </form>
            </>
        )

    return (
        <>
            <SettingsPage
                title={m.nav_preferences_assistant_memory()}
                description={m.memory_page_description()}
                action={
                    canWrite ? (
                        <Button
                            type="button"
                            onClick={() => {
                                setError(null)
                                setDraft({
                                    id: null,
                                    scope: allProjects,
                                    topic: 'tone',
                                    statement: '',
                                    channelIds: [],
                                })
                            }}>
                            <AddIcon aria-hidden="true" />
                            {m.memory_add()}
                        </Button>
                    ) : undefined
                }>
                {settings.isError || memories.isError ? (
                    <SettingsErrorState
                        message={m.memory_load_failed()}
                        onRetry={() => {
                            void settings.refetch()
                            void memories.refetch()
                        }}
                        retryLabel={m.common_retry()}
                    />
                ) : null}
                {error && draft === null && toDelete === null ? (
                    <SettingsErrorState message={error} />
                ) : null}

                <SettingsSection id="assistant-memory-switch" title={m.memory_settings_title()}>
                    <SettingsCard>
                        {status === undefined ? (
                            <SettingsLoadingState inCard label={m.common_loading()} />
                        ) : (
                            <SettingsRow
                                htmlFor="assistant-memory-enabled"
                                icon={<NotebookBookmarkIcon />}
                                title={m.memory_switch_title()}
                                description={
                                    guidance === 'description' ? (
                                        m.memory_switch_description()
                                    ) : guidance === 'installation-admin-link' ? (
                                        <>
                                            {m.memory_installation_off_admin()}{' '}
                                            <InstallationSettingLink
                                                hash="assistant-memory-settings-title"
                                                to="/dashboard/settings/assistant">
                                                {m.memory_installation_off_admin_link()}
                                            </InstallationSettingLink>
                                        </>
                                    ) : (
                                        m.memory_installation_off_short()
                                    )
                                }
                                info={
                                    guidance === 'installation-short'
                                        ? m.memory_installation_off()
                                        : undefined
                                }
                                control={
                                    <Switch
                                        id="assistant-memory-enabled"
                                        checked={status.enabled && !installationOff}
                                        disabled={pending || installationOff}
                                        onCheckedChange={checked =>
                                            void run(() => api.saveAssistantMemorySettings(checked))
                                        }
                                    />
                                }
                            />
                        )}
                    </SettingsCard>
                </SettingsSection>

                {memories.data === undefined ? (
                    memories.isError ? null : (
                        <SettingsLoadingState label={m.common_loading()} />
                    )
                ) : count === 0 ? (
                    <EmptyState
                        illustration="data"
                        title={m.memory_empty_title()}
                        description={m.memory_empty_description()}
                    />
                ) : (
                    <SettingsSection
                        id="assistant-memory-entries"
                        title={m.memory_section_title()}
                        action={
                            <div className="flex flex-wrap gap-2">
                                <Button size="sm" variant="ghost" type="button" onClick={download}>
                                    <DownloadMinimalisticIcon aria-hidden="true" />
                                    {m.memory_download()}
                                </Button>
                                <Button
                                    size="sm"
                                    variant="ghost"
                                    type="button"
                                    onClick={() => {
                                        setError(null)
                                        setToDelete('all')
                                    }}>
                                    <TrashBinMinimalisticIcon aria-hidden="true" />
                                    {m.memory_delete_all()}
                                </Button>
                            </div>
                        }>
                        <SettingsStatusLine>{m.memory_retention()}</SettingsStatusLine>
                        <div className="space-y-6">
                            {groups.map(([key, group]) => (
                                <div key={key} className="space-y-2" data-memory-group={key}>
                                    <h3 className="text-sm text-muted-foreground">
                                        <bdi>
                                            {key === allProjects
                                                ? m.memory_scope_all()
                                                : (group[0]?.projectName ?? m.nav_project())}
                                        </bdi>
                                    </h3>
                                    <SettingsCard>
                                        <ul aria-label={m.memory_section_title()}>
                                            {group.map(entry =>
                                                draft?.id === entry.id ? (
                                                    <li
                                                        key={entry.id}
                                                        className="space-y-3 px-4 py-3">
                                                        {editor}
                                                    </li>
                                                ) : (
                                                    <li key={entry.id}>
                                                        <SettingsRow
                                                            title={
                                                                <bdi className="block break-words">
                                                                    {entry.statement}
                                                                </bdi>
                                                            }
                                                            description={
                                                                <>
                                                                    {[
                                                                        memoryTopicLabel(
                                                                            entry.topic
                                                                        ),
                                                                        ...(entry.channels ===
                                                                            null ||
                                                                        entry.channels.length === 0
                                                                            ? []
                                                                            : [
                                                                                  entry.channels
                                                                                      .map(
                                                                                          channel =>
                                                                                              channel.name
                                                                                      )
                                                                                      .join(', '),
                                                                              ]),
                                                                        ...(entry.expiresAt === null
                                                                            ? []
                                                                            : [
                                                                                  m.memory_until({
                                                                                      date: date(
                                                                                          entry.expiresAt -
                                                                                              1
                                                                                      ),
                                                                                  }),
                                                                              ]),
                                                                        ...(entry.basis === null
                                                                            ? []
                                                                            : [
                                                                                  m.memory_basis({
                                                                                      text: entry.basis,
                                                                                  }),
                                                                              ]),
                                                                    ].join(' · ')}
                                                                    {' · '}
                                                                    {entry.source ===
                                                                    'assistant' ? (
                                                                        entry.sourceRef !== null &&
                                                                        workspace.hasConversationId(
                                                                            entry.sourceRef
                                                                        ) ? (
                                                                            <button
                                                                                type="button"
                                                                                className="underline underline-offset-2"
                                                                                onClick={() => {
                                                                                    workspace.selectConversation(
                                                                                        entry.sourceRef!
                                                                                    )
                                                                                    workspace.showAssistant()
                                                                                }}>
                                                                                {m.memory_from_conversation(
                                                                                    {
                                                                                        date: date(
                                                                                            entry.createdAt
                                                                                        ),
                                                                                    }
                                                                                )}
                                                                            </button>
                                                                        ) : (
                                                                            m.memory_from_conversation(
                                                                                {
                                                                                    date: date(
                                                                                        entry.createdAt
                                                                                    ),
                                                                                }
                                                                            )
                                                                        )
                                                                    ) : (
                                                                        m.memory_added_on({
                                                                            date: date(
                                                                                entry.createdAt
                                                                            ),
                                                                        })
                                                                    )}
                                                                </>
                                                            }
                                                            control={
                                                                <DropdownMenu>
                                                                    <DropdownMenuTrigger
                                                                        render={
                                                                            <IconButton
                                                                                type="button"
                                                                                size="icon-sm"
                                                                                variant="ghost"
                                                                                disabled={pending}
                                                                                label={m.memory_manage()}>
                                                                                <MenuDotsVerticalIcon aria-hidden="true" />
                                                                            </IconButton>
                                                                        }
                                                                    />
                                                                    <DropdownMenuContent align="end">
                                                                        <DropdownMenuItem
                                                                            disabled={!canWrite}
                                                                            onClick={() => {
                                                                                setError(null)
                                                                                setDraft({
                                                                                    id: entry.id,
                                                                                    scope:
                                                                                        entry.projectId ??
                                                                                        allProjects,
                                                                                    topic: entry.topic,
                                                                                    statement:
                                                                                        entry.statement,
                                                                                    channelIds:
                                                                                        entry.channelIds ??
                                                                                        [],
                                                                                    revision:
                                                                                        entry.revision,
                                                                                })
                                                                            }}>
                                                                            <Pen2Icon aria-hidden="true" />
                                                                            {m.common_edit()}
                                                                        </DropdownMenuItem>
                                                                        <DropdownMenuItem
                                                                            variant="destructive"
                                                                            onClick={() => {
                                                                                setError(null)
                                                                                setToDelete(entry)
                                                                            }}>
                                                                            <TrashBinMinimalisticIcon aria-hidden="true" />
                                                                            {m.common_delete()}
                                                                        </DropdownMenuItem>
                                                                    </DropdownMenuContent>
                                                                </DropdownMenu>
                                                            }
                                                        />
                                                    </li>
                                                )
                                            )}
                                        </ul>
                                    </SettingsCard>
                                </div>
                            ))}
                        </div>
                    </SettingsSection>
                )}
            </SettingsPage>

            <Dialog
                open={draft?.id === null}
                onOpenChange={open => {
                    if (!open && !pending && draft?.id === null) {
                        setDraft(null)
                        setError(null)
                    }
                }}>
                <DialogContent size="form">
                    <DialogHeader>
                        <DialogTitle>{m.memory_add()}</DialogTitle>
                        <DialogDescription className="sr-only">
                            {m.memory_statement_hint()}
                        </DialogDescription>
                    </DialogHeader>
                    {draft?.id === null ? editor : null}
                </DialogContent>
            </Dialog>

            <Dialog open={toDelete !== null} onOpenChange={open => !open && setToDelete(null)}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>
                            {toDelete === 'all'
                                ? m.memory_delete_all_title()
                                : m.memory_delete_title()}
                        </DialogTitle>
                        <DialogDescription>
                            {toDelete === 'all' ? (
                                <>
                                    {m.memory_delete_all_description({
                                        count: formatMessageNumber(count),
                                    })}{' '}
                                    {m.memory_search_erasure()}
                                </>
                            ) : (
                                <bdi>{toDelete?.statement}</bdi>
                            )}
                        </DialogDescription>
                    </DialogHeader>
                    {error ? (
                        <Alert variant="destructive">
                            <AlertTitle>{m.access_action_failed()}</AlertTitle>
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                    <DialogFooter>
                        <DialogClose render={<Button type="button" variant="ghost" />}>
                            {m.common_cancel()}
                        </DialogClose>
                        <Button
                            type="button"
                            variant="destructive"
                            disabled={pending}
                            onClick={() =>
                                void run(async () => {
                                    if (toDelete === 'all') {
                                        await api.clearAssistantMemories()
                                        await client.invalidateQueries({
                                            queryKey: ['assistant-history-search'],
                                        })
                                    } else {
                                        await api.deleteAssistantMemory(toDelete!.id)
                                    }
                                }).then(done => {
                                    if (done) setToDelete(null)
                                })
                            }>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {toDelete === 'all' ? m.memory_delete_all() : m.common_delete()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
        </>
    )
}
