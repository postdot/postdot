import {
    projectGuidelineMaxLength,
    projectGuidelineTopics,
    type ProjectGuidelineTopic,
    type ProjectMethod,
} from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Disclosure } from '@postdot/ui/components/disclosure'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Textarea } from '@postdot/ui/components/textarea'
import { ArrowRightUpIcon } from '@solar-icons/react/linear/arrow-right-up'
import { Book2Icon } from '@solar-icons/react/linear/book-2'
import { ChatLineIcon } from '@solar-icons/react/linear/chat-line'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useId, useState } from 'react'

import { useAssistantWorkspace } from '@/components/assistant-workspace-context'
import { ChannelAvatar } from '@/components/identity-visuals'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
} from '@/components/settings-layout'
import type { Channel } from '@/lib/api'
import { ApiError, client, unwrap } from '@/lib/api-transport'
import { assistantProjectPath } from '@/lib/assistant-block-navigation'
import { guidelineTopicLabel } from '@/lib/assistant-memory'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatDate } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { methodChanges, methodOrigin, methodsQuery } from '@/lib/methods'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { withFixedSpaces } from '@/lib/typography'
import * as m from '@/paraglide/messages.js'

const quiet = 'px-2 font-normal text-muted-foreground'

export const projectGuidelinesKey = (projectId: string) =>
    ['project-guidelines', projectId] as const

function guidelineRoute(projectId: string) {
    return client.api.projects({ projectId }).guidelines
}

export async function listGuidelines(projectId: string) {
    return unwrap(await guidelineRoute(projectId).get())
}

type Entry = Awaited<ReturnType<typeof listGuidelines>>['guidelines'][number]
type GuidelineInput = {
    topic: ProjectGuidelineTopic
    statement: string
    channelIds: string[] | null
}

export function GuidelineForm({
    entry,
    channels,
    onSave,
    onCancel,
    pending,
}: {
    entry?: Entry
    channels: readonly Pick<Channel, 'id' | 'name' | 'profileId' | 'imageUrl'>[]
    onSave: (value: GuidelineInput) => void
    onCancel: () => void
    pending: boolean
}) {
    const id = useId()
    const [topic, setTopic] = useState<ProjectGuidelineTopic>(entry?.topic ?? 'tone')
    const [statement, setStatement] = useState(entry?.statement ?? '')
    const [selected, setSelected] = useState(entry?.channelIds ?? [])
    const options = [
        ...channels,
        ...(entry?.channelIds ?? [])
            .filter(id => !channels.some(channel => channel.id === id))
            .map(id => ({
                id,
                name: m.guideline_unavailable_channel(),
                profileId: '',
                imageUrl: null,
            })),
    ]
    return (
        <form
            className="space-y-3 px-4 py-3"
            onSubmit={event => {
                event.preventDefault()
                onSave({ topic, statement, channelIds: selected.length === 0 ? null : selected })
            }}>
            <div className="space-y-1">
                <label htmlFor={`${id}-topic`} className="block text-sm font-medium">
                    {m.memory_topic_label()}
                </label>
                <Select
                    value={topic}
                    disabled={pending}
                    items={projectGuidelineTopics.map(topic => ({
                        value: topic,
                        label: guidelineTopicLabel(topic),
                    }))}
                    onValueChange={value => {
                        if (value !== null) setTopic(value as ProjectGuidelineTopic)
                    }}>
                    <SelectTrigger id={`${id}-topic`} aria-label={m.memory_topic_label()}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {projectGuidelineTopics.map(topic => (
                            <SelectItem key={topic} value={topic}>
                                {guidelineTopicLabel(topic)}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            <div className="space-y-1">
                <label htmlFor={id} className="block text-sm font-medium">
                    {m.guideline_statement()}
                </label>
                <Textarea
                    id={id}
                    required
                    disabled={pending}
                    value={statement}
                    maxLength={projectGuidelineMaxLength}
                    placeholder={m.guideline_example()}
                    onChange={event => setStatement(event.target.value)}
                />
            </div>
            {options.length > 0 ? (
                <Disclosure
                    className="text-sm"
                    summary={
                        <>
                            {selected.length
                                ? m.guideline_selected_channels({
                                      count: formatMessageNumber(selected.length),
                                  })
                                : m.guideline_all_channels()}
                        </>
                    }
                    summaryClassName="cursor-pointer">
                    <ul className="mt-2 space-y-1">
                        {options.map(channel => (
                            <li key={channel.id}>
                                <label className="flex items-center gap-2">
                                    <Checkbox
                                        checked={selected.includes(channel.id)}
                                        disabled={
                                            pending ||
                                            (selected.length >= 10 &&
                                                !selected.includes(channel.id))
                                        }
                                        onCheckedChange={() =>
                                            setSelected(current =>
                                                current.includes(channel.id)
                                                    ? current.filter(id => id !== channel.id)
                                                    : [...current, channel.id]
                                            )
                                        }
                                    />
                                    <ChannelAvatar channel={channel} size="xs" />
                                    <bdi>{channel.name}</bdi>
                                </label>
                            </li>
                        ))}
                    </ul>
                </Disclosure>
            ) : null}
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={pending || !statement.trim()}>
                    {m.common_save()}
                </Button>
                <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={pending}
                    onClick={onCancel}>
                    {m.common_cancel()}
                </Button>
            </div>
        </form>
    )
}

/** Where the rule comes from: the posts they chose, the words they said, or who wrote it. */
function origin(entry: Entry, timeZone: string, locale: string) {
    const date = formatDate(entry.updatedAt, timeZone, locale)
    if (entry.origins.length > 0)
        return m.guideline_posts_label({ count: entry.origins.length, date })
    return entry.basis === null
        ? provenance(entry, timeZone, locale)
        : m.guideline_words_label({ basis: entry.basis, date })
}

/**
 * Who added the rule and who last changed it, in one line. An edit keeps the author, so a
 * manager's edit names both people; an entry without a known author names only the editor.
 */
function provenance(entry: Entry, timeZone: string, locale: string) {
    const date = formatDate(entry.updatedAt, timeZone, locale)
    const author = entry.createdByName
    const editor = entry.updatedByName
    if (entry.revision > 1 && editor !== null && editor === author)
        return m.guideline_updated({ name: editor, date })
    if (author === null) return editor === null ? date : m.guideline_updated({ name: editor, date })
    if (editor === null || editor === author) return m.guideline_added({ author, date })
    return m.guideline_added_and_edited({ author, editor, date })
}

/** One rule: the sentence, then where it comes from. What can be done with it is in its menu. */
function GuidelineRow({
    entry,
    channels,
    from,
    people,
    timeZone,
    menu,
    deleting,
    pending,
    onEdit,
    onRemove,
    onConfirm,
    onCancel,
    onSource,
}: {
    readonly entry: Entry
    readonly channels: string
    readonly from: string
    /** Who said it and who changed it, where several people talk. */
    readonly people: string | null
    readonly timeZone: string
    readonly menu: boolean
    readonly deleting: boolean
    readonly pending: boolean
    readonly onEdit: () => void
    readonly onRemove: () => void
    readonly onConfirm: () => void
    readonly onCancel: () => void
    readonly onSource: (() => void) | undefined
}) {
    const { locale } = useLanguage()
    return (
        <div className="flex items-start gap-3 px-4 py-3">
            <ChatLineIcon
                aria-hidden="true"
                className="mt-0.5 size-[18px] shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
                <p className="text-sm font-medium break-words">
                    <bdi>{withFixedSpaces(entry.statement)}</bdi>
                </p>
                <p dir="auto" className="text-[13px] wrap-anywhere text-muted-foreground">
                    {from}
                </p>
                {people === null ? null : (
                    <p className="text-[13px] text-muted-foreground">{people}</p>
                )}
                {channels === '' ? null : (
                    <p className="text-[13px] text-muted-foreground">
                        <bdi>{channels}</bdi>
                    </p>
                )}
                {entry.origins.length === 0 ? null : (
                    <ul className="mt-2 rounded-md bg-surface-inset py-1">
                        {entry.origins.map(post => {
                            const line = (
                                <>
                                    <bdi className="min-w-0 flex-1 truncate">{post.title}</bdi>
                                    <span className="shrink-0 text-[13px] text-muted-foreground">
                                        {formatDate(post.at, timeZone, locale)}
                                    </span>
                                </>
                            )
                            return (
                                <li key={post.at}>
                                    {post.publicationId === null ? (
                                        <span className="flex min-h-9 items-center gap-3 px-3 text-sm">
                                            {line}
                                        </span>
                                    ) : (
                                        <Link
                                            to={assistantProjectPath(
                                                entry.projectId,
                                                `publications/${encodeURIComponent(post.publicationId)}`
                                            )}
                                            className="flex min-h-9 items-center gap-3 rounded-sm px-3 text-sm outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11">
                                            {line}
                                            <ArrowRightUpIcon
                                                aria-hidden="true"
                                                className="size-3.5 shrink-0 text-muted-foreground"
                                            />
                                        </Link>
                                    )}
                                </li>
                            )
                        })}
                    </ul>
                )}
                {deleting ? (
                    <div className="flex flex-wrap gap-2 pt-1">
                        <Button
                            size="sm"
                            variant="destructive"
                            disabled={pending}
                            onClick={onConfirm}>
                            {m.guideline_confirm_delete()}
                        </Button>
                        <Button size="sm" variant="ghost" disabled={pending} onClick={onCancel}>
                            {m.common_cancel()}
                        </Button>
                    </div>
                ) : null}
            </div>
            {!menu && onSource === undefined ? null : (
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <IconButton
                                label={m.guideline_menu_label({ guideline: entry.statement })}
                                variant="ghost"
                                size="icon-sm"
                                className="-me-1.5 shrink-0">
                                <MenuDotsIcon aria-hidden="true" />
                            </IconButton>
                        }
                    />
                    <DropdownMenuContent align="end">
                        {menu ? (
                            <DropdownMenuItem onClick={onEdit}>
                                <PenIcon aria-hidden="true" />
                                {m.voice_correct_button()}
                            </DropdownMenuItem>
                        ) : null}
                        {onSource === undefined ? null : (
                            <DropdownMenuItem onClick={onSource}>
                                <ChatRoundIcon aria-hidden="true" />
                                {m.shared_guideline_source()}
                            </DropdownMenuItem>
                        )}
                        {menu ? (
                            <DropdownMenuItem variant="destructive" onClick={onRemove}>
                                <TrashBinMinimalisticIcon aria-hidden="true" />
                                {m.common_remove()}
                            </DropdownMenuItem>
                        ) : null}
                    </DropdownMenuContent>
                </DropdownMenu>
            )}
        </div>
    )
}

/** One method in use: its name opens it. */
function MethodRow({
    method,
    canManage,
    pending,
    onRemove,
}: {
    readonly method: ProjectMethod
    readonly canManage: boolean
    readonly pending: boolean
    readonly onRemove: () => void
}) {
    const { locale } = useLanguage()
    return (
        <li
            data-method={method.id}
            className="relative flex items-start gap-3 px-4 py-3 hover:bg-surface-hover">
            <Book2Icon
                aria-hidden="true"
                className="mt-0.5 size-[18px] shrink-0 text-muted-foreground"
            />
            <div className="min-w-0 flex-1 space-y-0.5">
                <Link
                    to="/dashboard/projects/$projectId/methods"
                    params={{ projectId: method.projectId }}
                    search={{ method: method.id }}
                    className="rounded-sm text-sm font-medium break-words outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset">
                    <bdi>{method.name}</bdi>
                </Link>
                <p className="text-[13px] break-words text-muted-foreground">
                    {methodOrigin(method, locale)}
                </p>
            </div>
            {canManage ? (
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <IconButton
                                label={`${m.performance_more_actions()}, ${method.name}`}
                                variant="ghost"
                                size="icon-sm"
                                className="relative z-10 -me-1.5 shrink-0">
                                <MenuDotsIcon aria-hidden="true" />
                            </IconButton>
                        }
                    />
                    <DropdownMenuContent align="end">
                        <DropdownMenuItem
                            render={
                                <Link
                                    to="/dashboard/projects/$projectId/methods"
                                    params={{ projectId: method.projectId }}
                                    search={{ method: method.id, correct: true }}
                                />
                            }>
                            <PenIcon aria-hidden="true" />
                            {m.voice_correct_button()}
                        </DropdownMenuItem>
                        <DropdownMenuItem
                            variant="destructive"
                            disabled={pending}
                            onClick={onRemove}>
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                            {m.common_remove()}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            ) : null}
        </li>
    )
}

/** How the Assistant and the bots write for a project: its methods, then its guidelines. */
export function HowTheyWrite() {
    const workspace = useAssistantWorkspace()
    const { project, activeChannels, access } = useProjectDashboard()
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const queryKey = projectGuidelinesKey(project.id)
    const query = useQuery({
        queryKey,
        queryFn: () => listGuidelines(project.id),
        refetchOnMount: 'always',
    })
    const methods = useQuery({ ...methodsQuery(project.id, locale), refetchOnMount: 'always' })
    const [removed, setRemoved] = useState<ProjectMethod[]>([])
    const removal = useMutation({
        mutationFn: async (method: ProjectMethod) => {
            const changes = methodChanges(project.id, locale)
            if (method.state === 'removed') await changes.restore(method.id)
            else await changes.remove(method.id)
        },
        onSuccess: (_, method) =>
            setRemoved(previous => {
                const others = previous.filter(item => item.id !== method.id)
                return method.state === 'removed'
                    ? others
                    : [...others, { ...method, state: 'removed' }]
            }),
        onError: access.reportRefusal,
        onSettled: () =>
            queryClient.invalidateQueries({ queryKey: projectQueryKeys.methods(project.id) }),
    })
    const [editing, setEditing] = useState<Entry | 'new' | null>(null)
    const [deleting, setDeleting] = useState<Entry | null>(null)

    const mutation = useMutation({
        mutationFn: async (
            change: { input: GuidelineInput; entry?: Entry } | { remove: Entry }
        ) => {
            const route = guidelineRoute(project.id)
            if ('remove' in change) {
                unwrap(
                    await route({ guidelineId: change.remove.id }).delete(undefined, {
                        query: { revision: change.remove.revision },
                    })
                )
            } else if (change.entry) {
                unwrap(
                    await route({ guidelineId: change.entry.id }).patch({
                        ...change.input,
                        revision: change.entry.revision,
                    })
                )
            } else {
                unwrap(await route.post(change.input))
            }
        },
        onSuccess: async () => {
            setEditing(null)
            setDeleting(null)
            await queryClient.invalidateQueries({ queryKey })
        },
        onError: error => {
            access.reportRefusal(error)
            void queryClient.invalidateQueries({ queryKey })
        },
    })
    const canManage = query.data?.canManage === true && access.status === 'confirmed'
    const entries = query.data?.guidelines ?? []
    const cancel = () => {
        setEditing(null)
        setDeleting(null)
        mutation.reset()
    }
    const error = mutation.error instanceof ApiError ? mutation.error : null
    const used = methods.data?.methods ?? []
    const idle = editing === null && deleting === null && !mutation.isPending
    const failed = query.isError || methods.isError
    // Those about the same thing stay together.
    const ordered = projectGuidelineTopics.flatMap(topic =>
        entries.filter(entry => entry.topic === topic)
    )
    return (
        <section aria-labelledby="project-guidelines" className="space-y-3">
            <div className="space-y-1">
                <h2 id="project-guidelines" className="text-base font-semibold">
                    {m.project_bots_write_title()}
                </h2>
                <p className="text-sm text-muted-foreground">{m.project_bots_write_note()}</p>
            </div>
            {query.isPending || methods.isPending ? (
                <SettingsLoadingState label={m.common_loading()} />
            ) : null}
            {failed ? (
                <SettingsErrorState
                    message={m.guideline_load_error()}
                    onRetry={() => {
                        void query.refetch()
                        void methods.refetch()
                    }}
                    retryLabel={m.common_retry()}
                />
            ) : null}
            {used.length + removed.length + ordered.length > 0 ? (
                <SettingsCard>
                    <ul>
                        {used.map(method => (
                            <MethodRow
                                key={method.id}
                                method={method}
                                canManage={canManage}
                                pending={removal.isPending}
                                onRemove={() => removal.mutate(method)}
                            />
                        ))}
                        {removed
                            .filter(
                                item =>
                                    item.projectId === project.id &&
                                    !used.some(method => method.id === item.id)
                            )
                            .map(item => (
                                <li
                                    key={item.id}
                                    role="status"
                                    className="flex min-h-14 items-center justify-between gap-3 px-4 py-2 text-sm text-muted-foreground">
                                    <span className="min-w-0 break-words">
                                        {m.method_removed_message({ name: item.name })}
                                    </span>
                                    <Button
                                        variant="ghost"
                                        disabled={removal.isPending}
                                        onClick={() => removal.mutate(item)}>
                                        {m.common_undo()}
                                    </Button>
                                </li>
                            ))}
                        {ordered.map(entry => (
                            <li key={entry.id}>
                                {typeof editing === 'object' &&
                                editing?.id === entry.id &&
                                canManage ? (
                                    <GuidelineForm
                                        entry={editing}
                                        channels={activeChannels}
                                        pending={mutation.isPending}
                                        onSave={input => mutation.mutate({ input, entry: editing })}
                                        onCancel={cancel}
                                    />
                                ) : (
                                    <GuidelineRow
                                        entry={entry}
                                        channels={activeChannels
                                            .filter(channel =>
                                                entry.channelIds?.includes(channel.id)
                                            )
                                            .map(channel => channel.name)
                                            .join(', ')}
                                        from={withFixedSpaces(
                                            origin(entry, project.timeZone, locale)
                                        )}
                                        people={
                                            entry.conversationSource === undefined ||
                                            (entry.basis === null && entry.origins.length === 0)
                                                ? null
                                                : provenance(entry, project.timeZone, locale)
                                        }
                                        timeZone={project.timeZone}
                                        menu={canManage && editing === null}
                                        deleting={deleting?.id === entry.id}
                                        pending={mutation.isPending}
                                        onEdit={() => {
                                            mutation.reset()
                                            setDeleting(null)
                                            setEditing(entry)
                                        }}
                                        onRemove={() => {
                                            mutation.reset()
                                            setDeleting(entry)
                                        }}
                                        onConfirm={() =>
                                            mutation.mutate({ remove: deleting ?? entry })
                                        }
                                        onCancel={cancel}
                                        onSource={
                                            workspace.sharedEnabled && entry.conversationSource
                                                ? () => {
                                                      const source = entry.conversationSource!
                                                      workspace.selectSharedConversation(
                                                          source.conversationId,
                                                          source.messageId
                                                      )
                                                      void workspace.showAssistant()
                                                  }
                                                : undefined
                                        }
                                    />
                                )}
                            </li>
                        ))}
                    </ul>
                </SettingsCard>
            ) : null}
            {editing === 'new' && canManage ? (
                <SettingsCard>
                    <GuidelineForm
                        channels={activeChannels}
                        pending={mutation.isPending}
                        onSave={input => mutation.mutate({ input })}
                        onCancel={cancel}
                    />
                </SettingsCard>
            ) : null}
            {mutation.isError || removal.isError ? (
                <SettingsErrorState
                    message={
                        error?.code === 'guidelines_full'
                            ? m.guideline_full()
                            : error?.code === 'guideline_changed'
                              ? m.guideline_changed()
                              : m.guideline_save_error()
                    }
                />
            ) : null}
            {editing === 'new' ? null : (
                <div className="-mx-2 flex flex-wrap gap-1">
                    <Link
                        to="/dashboard/projects/$projectId/methods"
                        params={{ projectId: project.id }}
                        className={buttonVariants({ variant: 'ghost', className: quiet })}>
                        <Book2Icon aria-hidden="true" />
                        {canManage ? m.method_label() : m.method_library_title()}
                    </Link>
                    {canManage ? (
                        <Button
                            variant="ghost"
                            className={quiet}
                            disabled={!idle}
                            onClick={() => {
                                mutation.reset()
                                setEditing('new')
                            }}>
                            <ChatLineIcon aria-hidden="true" />
                            {m.guideline_label()}
                        </Button>
                    ) : null}
                </div>
            )}
        </section>
    )
}
