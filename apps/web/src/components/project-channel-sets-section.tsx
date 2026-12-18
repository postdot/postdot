import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Input } from '@postdot/ui/components/input'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'

import { ApiError, client, unwrap } from '@/lib/api-transport'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export const projectChannelSetsKey = (projectId: string) =>
    ['project-channel-sets', projectId] as const

function setsRoute(projectId: string) {
    return client.api.projects({ projectId })['channel-sets']
}

async function listSets(projectId: string) {
    return unwrap(await setsRoute(projectId).get())
}

type SetEntry = Awaited<ReturnType<typeof listSets>>['channelSets'][number]

/**
 * Named channel sets, managed on the project channels page. One quiet list: the composer
 * offers the same sets first in its channel picker, and one click there selects the channels
 * a set still reaches.
 */
export function ProjectChannelSetsSection() {
    const { project, activeChannels, access } = useProjectDashboard()
    useLanguage()
    const queryClient = useQueryClient()
    const queryKey = projectChannelSetsKey(project.id)
    const query = useQuery({
        queryKey,
        queryFn: () => listSets(project.id),
        refetchOnMount: 'always',
    })
    const [editing, setEditing] = useState<SetEntry | 'new' | null>(null)
    const [deleting, setDeleting] = useState<SetEntry | null>(null)

    const mutation = useMutation({
        mutationFn: async (
            change:
                | { input: { name: string; channelIds: string[] }; entry?: SetEntry }
                | { remove: SetEntry }
        ) => {
            const route = setsRoute(project.id)
            if ('remove' in change) {
                unwrap(
                    await route({ setId: change.remove.id }).delete(undefined, {
                        query: { revision: change.remove.revision },
                    })
                )
            } else if (change.entry) {
                unwrap(
                    await route({ setId: change.entry.id }).patch({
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
    const sets = query.data?.channelSets ?? []
    const cancel = () => {
        setEditing(null)
        setDeleting(null)
        mutation.reset()
    }
    const error = mutation.error instanceof ApiError ? mutation.error : null

    return (
        <section id="channel-sets" className="mt-8 scroll-mt-20">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                    <h2 className="text-sm font-medium">{m.channel_sets_title()}</h2>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                        {m.channel_sets_description()}
                    </p>
                </div>
                {canManage && editing === null && deleting === null ? (
                    <Button
                        size="sm"
                        variant="ghost"
                        disabled={mutation.isPending}
                        onClick={() => {
                            mutation.reset()
                            setEditing('new')
                        }}>
                        {m.channel_sets_add()}
                    </Button>
                ) : null}
            </div>
            {query.isPending ? (
                <p className="mt-2 text-sm text-muted-foreground">{m.common_loading()}</p>
            ) : null}
            {query.isError ? (
                <p className="mt-2 text-sm text-state-failed">{m.channel_sets_load_error()}</p>
            ) : null}
            {query.isSuccess && sets.length === 0 && editing !== 'new' ? (
                <p className="mt-2 text-sm text-muted-foreground">{m.channel_sets_empty()}</p>
            ) : null}
            {editing === 'new' && canManage ? (
                <SetForm
                    channels={activeChannels}
                    pending={mutation.isPending}
                    onSave={input => mutation.mutate({ input })}
                    onCancel={cancel}
                />
            ) : null}
            <ul className="mt-1 divide-y divide-border/50">
                {sets.map(set => (
                    <li key={set.id} className="py-2">
                        {editing !== null &&
                        typeof editing === 'object' &&
                        editing.id === set.id &&
                        canManage ? (
                            <SetForm
                                entry={set}
                                channels={activeChannels}
                                pending={mutation.isPending}
                                onSave={input => mutation.mutate({ input, entry: set })}
                                onCancel={cancel}
                            />
                        ) : (
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="text-sm break-words">
                                        <bdi>{set.name}</bdi>
                                    </p>
                                    <p className="text-xs text-muted-foreground">
                                        {set.channelIds
                                            .map(
                                                id =>
                                                    activeChannels.find(
                                                        channel => channel.id === id
                                                    )?.name ?? m.channel_sets_unavailable_channel()
                                            )
                                            .join(', ')}
                                    </p>
                                </div>
                                {canManage && editing === null ? (
                                    <div className="flex flex-wrap gap-1">
                                        {deleting?.id === set.id ? (
                                            <>
                                                <Button
                                                    size="sm"
                                                    variant="destructive"
                                                    disabled={mutation.isPending}
                                                    onClick={() =>
                                                        mutation.mutate({ remove: set })
                                                    }>
                                                    {m.channel_sets_delete_confirm()}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    disabled={mutation.isPending}
                                                    onClick={cancel}>
                                                    {m.common_cancel()}
                                                </Button>
                                            </>
                                        ) : deleting === null ? (
                                            <>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        mutation.reset()
                                                        setEditing(set)
                                                    }}>
                                                    {m.common_edit()}
                                                </Button>
                                                <Button
                                                    size="sm"
                                                    variant="ghost"
                                                    onClick={() => {
                                                        mutation.reset()
                                                        setDeleting(set)
                                                    }}>
                                                    {m.common_delete()}
                                                </Button>
                                            </>
                                        ) : null}
                                    </div>
                                ) : null}
                            </div>
                        )}
                    </li>
                ))}
            </ul>
            {mutation.isError ? (
                <p className="mt-2 text-sm text-state-failed">
                    {error?.code === 'channel_sets_full'
                        ? m.channel_sets_full()
                        : error?.code === 'channel_set_changed'
                          ? m.channel_sets_changed()
                          : m.channel_sets_save_error()}
                </p>
            ) : null}
        </section>
    )
}

function SetForm({
    entry,
    channels,
    onSave,
    onCancel,
    pending,
}: {
    entry?: SetEntry
    channels: readonly { readonly id: string; readonly name: string }[]
    onSave: (value: { name: string; channelIds: string[] }) => void
    onCancel: () => void
    pending: boolean
}) {
    const id = useId()
    const [name, setName] = useState(entry?.name ?? '')
    const [selected, setSelected] = useState<string[]>(entry?.channelIds ?? [])
    // A channel that left the project after the set was written stays selectable, so saving
    // the form never silently drops it.
    const options = [
        ...channels,
        ...selected
            .filter(channelId => !channels.some(channel => channel.id === channelId))
            .map(channelId => ({ id: channelId, name: m.channel_sets_unavailable_channel() })),
    ]
    return (
        <form
            className="mt-2 space-y-3 rounded-md border border-border/60 p-3"
            onSubmit={event => {
                event.preventDefault()
                onSave({ name, channelIds: selected })
            }}>
            <div className="space-y-1">
                <label htmlFor={`${id}-name`} className="block text-sm font-medium">
                    {m.channel_sets_name_label()}
                </label>
                <Input
                    id={`${id}-name`}
                    required
                    disabled={pending}
                    value={name}
                    maxLength={60}
                    placeholder={m.channel_sets_name_placeholder()}
                    onChange={event => setName(event.target.value)}
                />
            </div>
            {options.length > 0 ? (
                <fieldset className="space-y-1">
                    <legend className="text-sm font-medium">
                        {m.channel_sets_channels_label()}
                    </legend>
                    <ul className="space-y-1">
                        {options.map(channel => (
                            <li key={channel.id}>
                                <label className="flex items-center gap-2 text-sm">
                                    <Checkbox
                                        checked={selected.includes(channel.id)}
                                        disabled={pending}
                                        onCheckedChange={() =>
                                            setSelected(current =>
                                                current.includes(channel.id)
                                                    ? current.filter(id => id !== channel.id)
                                                    : [...current, channel.id]
                                            )
                                        }
                                    />
                                    <bdi>{channel.name}</bdi>
                                </label>
                            </li>
                        ))}
                    </ul>
                </fieldset>
            ) : null}
            <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={pending || !name.trim()}>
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
