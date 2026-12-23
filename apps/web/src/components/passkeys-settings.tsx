import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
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
import { Field, FieldDescription, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { FingerprintIcon } from '@solar-icons/react/linear/fingerprint'
import { MenuDotsIcon } from '@solar-icons/react/linear/menu-dots'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'

import { ListErrorNote } from '@/components/query-error-state'
import { SettingsRow } from '@/components/settings-layout'
import { api, formatApiError, type PasskeySummary } from '@/lib/api'
import { formatDate } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { isPasskeyPromptDismissed, isPasskeyUnavailable, passkeysSupported } from '@/lib/passkeys'
import * as m from '@/paraglide/messages.js'

const passkeysQueryKey = ['account', 'passkeys'] as const

function passkeyTimestamp(passkey: PasskeySummary): number {
    return typeof passkey.createdAt === 'number'
        ? passkey.createdAt
        : new Date(passkey.createdAt).getTime()
}

/** Passkey rows for the Security card in Personal settings. */
export function PasskeysSettingsRows() {
    const { locale } = useLanguage()
    const queryClient = useQueryClient()
    const passkeys = useQuery({ queryKey: passkeysQueryKey, queryFn: api.listPasskeys })
    const supported = passkeysSupported()
    const [renaming, setRenaming] = useState<PasskeySummary | null>(null)
    const [removing, setRemoving] = useState<PasskeySummary | null>(null)
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
    const list = passkeys.data ?? []

    async function refresh() {
        await queryClient.invalidateQueries({ queryKey: passkeysQueryKey })
    }

    return (
        <>
            <SettingsRow
                description={
                    supported ? m.passkeys_description() : m.passkeys_unsupported_description()
                }
                icon={<FingerprintIcon />}
                title={m.passkeys_title()}
                control={supported ? <AddPasskeyDialog onAdded={refresh} /> : undefined}
            />
            {passkeys.isLoadingError ? (
                <ListErrorNote
                    className="py-2.5 pe-4 ps-15"
                    onRetry={() => void passkeys.refetch()}
                />
            ) : null}
            {list.map(passkey => {
                const label = passkey.name?.trim() || m.passkeys_unnamed()
                return (
                    <div
                        key={passkey.id}
                        className="flex items-center justify-between gap-4 py-2.5 pe-4 ps-15"
                        data-passkey-row="">
                        <div className="min-w-0">
                            <p className="truncate text-sm font-medium">{label}</p>
                            <p className="text-xs text-muted-foreground">
                                {m.passkeys_added_on({
                                    date: formatDate(passkeyTimestamp(passkey), timeZone, locale),
                                })}
                            </p>
                        </div>
                        <DropdownMenu>
                            <DropdownMenuTrigger
                                render={
                                    <IconButton
                                        label={m.passkeys_actions({ name: label })}
                                        size="icon-sm"
                                        variant="ghost"
                                    />
                                }>
                                <MenuDotsIcon aria-hidden="true" />
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end">
                                <DropdownMenuItem onClick={() => setRenaming(passkey)}>
                                    {m.passkeys_rename()}
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                    variant="destructive"
                                    onClick={() => setRemoving(passkey)}>
                                    {m.passkeys_remove()}
                                </DropdownMenuItem>
                            </DropdownMenuContent>
                        </DropdownMenu>
                    </div>
                )
            })}
            <RenamePasskeyDialog
                passkey={renaming}
                onClose={() => setRenaming(null)}
                onRenamed={refresh}
            />
            <RemovePasskeyDialog
                passkey={removing}
                onClose={() => setRemoving(null)}
                onRemoved={refresh}
            />
        </>
    )
}

function AddPasskeyDialog({ onAdded }: { readonly onAdded: () => Promise<void> }) {
    const [open, setOpen] = useState(false)
    const [name, setName] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    function reset(next: boolean) {
        if (pending) return
        setOpen(next)
        setName('')
        setError(null)
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (name.trim() === '') {
            setError(m.passkeys_name_required())
            return
        }
        setPending(true)
        setError(null)
        try {
            await api.addPasskey(name.trim())
            await onAdded()
            toast.add({ title: m.passkeys_added(), type: 'success' })
            setPending(false)
            reset(false)
        } catch (caught) {
            setError(
                isPasskeyPromptDismissed(caught)
                    ? m.passkeys_prompt_dismissed()
                    : isPasskeyUnavailable(caught)
                      ? m.passkeys_no_authenticator_message()
                      : formatApiError(caught)
            )
            setPending(false)
        }
    }

    return (
        <>
            <Button size="sm" variant="secondary" onClick={() => reset(true)}>
                {m.passkeys_add()}
            </Button>
            <Dialog open={open} onOpenChange={reset}>
                <DialogContent>
                    <DialogHeader>
                        <DialogTitle>{m.passkeys_add_title()}</DialogTitle>
                        <DialogDescription>{m.passkeys_add_description()}</DialogDescription>
                    </DialogHeader>
                    <form className="grid gap-4" noValidate onSubmit={event => void submit(event)}>
                        <Field>
                            <FieldLabel htmlFor="passkey-name">
                                {m.passkeys_name_label()}
                            </FieldLabel>
                            <Input
                                id="passkey-name"
                                autoComplete="off"
                                maxLength={60}
                                placeholder={m.passkeys_name_placeholder()}
                                value={name}
                                onChange={event => setName(event.target.value)}
                            />
                            <FieldDescription>{m.passkeys_name_hint()}</FieldDescription>
                            {error ? <FieldError>{error}</FieldError> : null}
                        </Field>
                        <DialogFooter>
                            <Button type="button" variant="ghost" onClick={() => reset(false)}>
                                {m.common_cancel()}
                            </Button>
                            <Button type="submit" disabled={pending}>
                                {pending ? m.passkeys_waiting() : m.common_continue()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}

function RenamePasskeyDialog({
    passkey,
    onClose,
    onRenamed,
}: {
    readonly passkey: PasskeySummary | null
    readonly onClose: () => void
    readonly onRenamed: () => Promise<void>
}) {
    const [name, setName] = useState('')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [openedFor, setOpenedFor] = useState<string | null>(null)
    if (passkey !== null && openedFor !== passkey.id) {
        setOpenedFor(passkey.id)
        setName(passkey.name ?? '')
        setError(null)
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault()
        if (passkey === null) return
        if (name.trim() === '') {
            setError(m.passkeys_name_required())
            return
        }
        setPending(true)
        setError(null)
        try {
            await api.renamePasskey(passkey.id, name.trim())
            await onRenamed()
            setOpenedFor(null)
            onClose()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog
            open={passkey !== null}
            onOpenChange={next => {
                if (!next && !pending) {
                    setOpenedFor(null)
                    onClose()
                }
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.passkeys_rename_title()}</DialogTitle>
                </DialogHeader>
                <form className="grid gap-4" noValidate onSubmit={event => void submit(event)}>
                    <Field>
                        <FieldLabel htmlFor="passkey-rename">{m.passkeys_name_label()}</FieldLabel>
                        <Input
                            id="passkey-rename"
                            autoComplete="off"
                            maxLength={60}
                            value={name}
                            onChange={event => setName(event.target.value)}
                        />
                        {error ? <FieldError>{error}</FieldError> : null}
                    </Field>
                    <DialogFooter>
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={() => {
                                setOpenedFor(null)
                                onClose()
                            }}>
                            {m.common_cancel()}
                        </Button>
                        <Button type="submit" disabled={pending}>
                            {m.common_save()}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    )
}

function RemovePasskeyDialog({
    passkey,
    onClose,
    onRemoved,
}: {
    readonly passkey: PasskeySummary | null
    readonly onClose: () => void
    readonly onRemoved: () => Promise<void>
}) {
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const label = passkey?.name?.trim() || m.passkeys_unnamed()

    async function remove() {
        if (passkey === null) return
        setPending(true)
        setError(null)
        try {
            await api.deletePasskey(passkey.id)
            await onRemoved()
            onClose()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog
            open={passkey !== null}
            onOpenChange={next => {
                if (!next && !pending) {
                    setError(null)
                    onClose()
                }
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.passkeys_remove_title({ name: label })}</DialogTitle>
                    <DialogDescription>{m.passkeys_remove_description()}</DialogDescription>
                </DialogHeader>
                {error ? <p className="text-sm text-state-failed">{error}</p> : null}
                <DialogFooter>
                    <Button type="button" variant="outline" onClick={onClose}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant="destructive"
                        disabled={pending}
                        onClick={() => void remove()}>
                        {m.passkeys_remove()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
