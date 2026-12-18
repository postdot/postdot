import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { ClientShareLinksDialog } from '@/components/client-share-links-dialog'
import { ClientAvatar } from '@/components/identity-visuals'
import {
    SettingsCard,
    SettingsErrorState,
    SettingsRow,
    SettingsSection,
} from '@/components/settings-layout'
import { api, formatApiError, type WorkspaceClient } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** The hues offered for a client mark; the same gradient steps the monogram avatar derives. */
const clientColorHues = [18, 48, 95, 150, 195, 230, 275, 325] as const

function ColorSwatches({
    disabled,
    label,
    onChange,
    value,
}: {
    readonly disabled: boolean
    readonly label: string
    readonly onChange: (color: number | null) => void
    readonly value: number | null
}) {
    return (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={label}>
            <button
                aria-pressed={value === null}
                className="rounded-full px-2 py-1 text-xs font-medium text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-accent aria-pressed:text-accent-foreground"
                disabled={disabled}
                onClick={() => onChange(null)}
                type="button">
                {m.clients_color_automatic()}
            </button>
            {clientColorHues.map(hue => (
                <button
                    key={hue}
                    aria-label={String(hue)}
                    aria-pressed={value === hue}
                    className="size-6 rounded-full outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring aria-pressed:ring-2 aria-pressed:ring-ring aria-pressed:ring-offset-2 aria-pressed:ring-offset-surface-raised"
                    disabled={disabled}
                    onClick={() => onChange(hue)}
                    style={{
                        backgroundImage: `linear-gradient(135deg, oklch(0.64 0.13 ${hue}), oklch(0.5 0.14 ${(hue + 35) % 360}))`,
                    }}
                    type="button"
                />
            ))}
        </div>
    )
}

/**
 * The workspace client list: short labels for the people or brands behind its
 * projects. Managers add, rename and delete them here; assigning one to a
 * project happens in that project's settings.
 */
export function WorkspaceClientsSection({ workspaceId }: { readonly workspaceId: string }) {
    useLanguage()
    const queryClient = useQueryClient()
    const query = useQuery({
        queryKey: ['workspace-clients', workspaceId],
        queryFn: () => api.listWorkspaceClients(workspaceId),
    })
    const [name, setName] = useState('')
    const [color, setColor] = useState<number | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [editing, setEditing] = useState<WorkspaceClient | null>(null)
    const [deleting, setDeleting] = useState<WorkspaceClient | null>(null)
    const [sharing, setSharing] = useState<WorkspaceClient | null>(null)

    const clients = query.data?.clients ?? []

    async function refresh() {
        await queryClient.invalidateQueries({ queryKey: ['workspace-clients', workspaceId] })
    }

    async function handleCreate(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        const trimmed = name.trim()
        if (trimmed === '' || pending) return
        setPending(true)
        setError(null)
        try {
            await api.createWorkspaceClient(workspaceId, trimmed, color)
            setName('')
            setColor(null)
            toast.add({ title: m.clients_saved(), type: 'success' })
            await refresh()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <SettingsSection
            id="workspace-clients-title"
            info={m.clients_description()}
            title={m.clients_title()}>
            <SettingsCard>
                {clients.length === 0 && !query.isPending ? (
                    <p className="px-4 py-3 text-sm text-muted-foreground">{m.clients_empty()}</p>
                ) : null}
                {clients.map(client => (
                    <SettingsRow
                        key={client.id}
                        media={
                            <ClientAvatar
                                color={client.color}
                                name={client.name}
                                seed={client.id}
                            />
                        }
                        title={client.name}
                        control={
                            <span className="flex items-center gap-1">
                                <IconButton
                                    label={m.share_links_title()}
                                    size="icon-sm"
                                    variant="ghost"
                                    onClick={() => setSharing(client)}>
                                    <ShareIcon aria-hidden="true" />
                                </IconButton>
                                <IconButton
                                    label={m.common_edit()}
                                    size="icon-sm"
                                    variant="ghost"
                                    onClick={() => setEditing(client)}>
                                    <PenIcon aria-hidden="true" />
                                </IconButton>
                                <IconButton
                                    label={m.common_delete()}
                                    size="icon-sm"
                                    variant="ghost"
                                    onClick={() => setDeleting(client)}>
                                    <TrashBinMinimalisticIcon aria-hidden="true" />
                                </IconButton>
                            </span>
                        }
                    />
                ))}
                <form onSubmit={event => void handleCreate(event)}>
                    <div className="flex flex-wrap items-end gap-3 border-t border-border px-4 py-3">
                        <Field className="min-w-52 flex-1 gap-1.5">
                            <FieldLabel htmlFor="workspace-client-name">
                                {m.clients_name_placeholder()}
                            </FieldLabel>
                            <Input
                                id="workspace-client-name"
                                maxLength={120}
                                onChange={event => setName(event.target.value)}
                                placeholder={m.clients_name_placeholder()}
                                value={name}
                            />
                        </Field>
                        <div className="space-y-1.5 pb-0.5">
                            <span className="block text-xs font-medium text-muted-foreground">
                                {m.clients_color_label()}
                            </span>
                            <ColorSwatches
                                disabled={pending}
                                label={m.clients_color_label()}
                                onChange={setColor}
                                value={color}
                            />
                        </div>
                        <Button disabled={pending || name.trim() === ''} type="submit">
                            {m.clients_add()}
                        </Button>
                    </div>
                </form>
            </SettingsCard>
            {error ? <SettingsErrorState message={error} /> : null}
            {query.isError ? <SettingsErrorState message={formatApiError(query.error)} /> : null}
            <ClientEditDialog
                client={editing}
                onClose={() => setEditing(null)}
                onSaved={refresh}
                workspaceId={workspaceId}
            />
            <ClientDeleteDialog
                client={deleting}
                onClose={() => setDeleting(null)}
                onDeleted={refresh}
                workspaceId={workspaceId}
            />
            <ClientShareLinksDialog
                client={sharing}
                onOpenChange={open => {
                    if (!open) setSharing(null)
                }}
                open={sharing !== null}
                workspaceId={workspaceId}
            />
        </SettingsSection>
    )
}

function ClientEditDialog({
    client,
    onClose,
    onSaved,
    workspaceId,
}: {
    readonly client: WorkspaceClient | null
    readonly onClose: () => void
    readonly onSaved: () => Promise<void>
    readonly workspaceId: string
}) {
    useLanguage()
    const [name, setName] = useState('')
    const [color, setColor] = useState<number | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [openFor, setOpenFor] = useState<string | null>(null)

    // Seed the draft when the dialog opens for a client.
    if (client !== null && openFor !== client.id) {
        setOpenFor(client.id)
        setName(client.name)
        setColor(client.color)
        setError(null)
    }

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (client === null || pending || name.trim() === '') return
        setPending(true)
        setError(null)
        try {
            await api.updateWorkspaceClient(workspaceId, client.id, {
                name: name.trim(),
                color,
            })
            toast.add({ title: m.clients_saved(), type: 'success' })
            onClose()
            setOpenFor(null)
            await onSaved()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog
            open={client !== null}
            onOpenChange={open => {
                if (!open) {
                    onClose()
                    setOpenFor(null)
                }
            }}>
            <DialogContent aria-describedby={undefined}>
                <form onSubmit={event => void handleSubmit(event)}>
                    <DialogHeader>
                        <DialogTitle>{m.common_edit()}</DialogTitle>
                    </DialogHeader>
                    <div className="space-y-4 py-4">
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor="workspace-client-edit-name">
                                {m.clients_name_placeholder()}
                            </FieldLabel>
                            <Input
                                id="workspace-client-edit-name"
                                maxLength={120}
                                onChange={event => setName(event.target.value)}
                                value={name}
                            />
                        </Field>
                        <div className="space-y-1.5">
                            <span className="block text-xs font-medium text-muted-foreground">
                                {m.clients_color_label()}
                            </span>
                            <ColorSwatches
                                disabled={pending}
                                label={m.clients_color_label()}
                                onChange={setColor}
                                value={color}
                            />
                        </div>
                        {error ? <SettingsErrorState message={error} /> : null}
                    </div>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                onClose()
                                setOpenFor(null)
                            }}>
                            {m.common_cancel()}
                        </Button>
                        <Button disabled={pending || name.trim() === ''} type="submit">
                            <CheckIcon aria-hidden="true" />
                            {m.common_save()}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

function ClientDeleteDialog({
    client,
    onClose,
    onDeleted,
    workspaceId,
}: {
    readonly client: WorkspaceClient | null
    readonly onClose: () => void
    readonly onDeleted: () => Promise<void>
    readonly workspaceId: string
}) {
    useLanguage()
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    async function handleDelete() {
        if (client === null || pending) return
        setPending(true)
        setError(null)
        try {
            await api.deleteWorkspaceClient(workspaceId, client.id)
            toast.add({ title: m.clients_deleted(), type: 'success' })
            onClose()
            await onDeleted()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog
            open={client !== null}
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{m.clients_delete_title()}</DialogTitle>
                    <DialogDescription>{m.clients_delete_description()}</DialogDescription>
                </DialogHeader>
                {error ? <SettingsErrorState message={error} /> : null}
                <DialogFooter>
                    <Button type="button" variant="ghost" onClick={onClose}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        disabled={pending}
                        onClick={() => void handleDelete()}>
                        {m.clients_delete_action()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
