import { Alert, AlertDescription } from '@postdot/ui/components/alert'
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
import { Input } from '@postdot/ui/components/input'
import { toast } from '@postdot/ui/components/toast'
import { ArchiveIcon } from '@solar-icons/react/linear/archive'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useEffect, useRef, useState } from 'react'

import {
    IdentityImageSection,
    type IdentityImageEditorHandle,
} from '@/components/identity-image-section'
import { ChannelAvatar, channelHasBrandIcon } from '@/components/identity-visuals'
import type { Channel } from '@/lib/api'
import { useOptionalProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export type ChannelLifecycleAction = 'rename' | 'archive' | 'restore' | 'delete'

export function ChannelLifecycleDialog({
    action,
    channel,
    onAction,
    onOpenChange,
    open,
    pending,
    error,
    projectId: projectIdProp,
}: {
    readonly action: ChannelLifecycleAction | null
    readonly channel: Channel | null
    readonly onAction: (
        action: ChannelLifecycleAction,
        channel: Channel,
        name: string
    ) => Promise<boolean>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly error?: string | null
    readonly pending: boolean
    /** The project an image edit runs through, outside a project route. */
    readonly projectId?: string | undefined
}) {
    useLanguage()
    // The workspace channel list has no project route, so the project arrives as a prop.
    const dashboard = useOptionalProjectDashboard()
    const projectId = projectIdProp ?? dashboard?.project.id
    const canWriteImage = dashboard === null || dashboard.access.canWrite()
    const imageEditor = useRef<IdentityImageEditorHandle>(null)
    const [savingImage, setSavingImage] = useState(false)
    const [name, setName] = useState('')
    const [attempted, setAttempted] = useState(false)

    useEffect(() => {
        setAttempted(false)
        if (open && channel !== null) setName(channel.name)
        // Only another channel or a new opening starts over: a refresh, or a refused rename,
        // leaves the name being typed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [channel?.id, open])

    if (action === null || channel === null) return null

    const isRename = action === 'rename'
    const title =
        action === 'rename'
            ? m.channel_lifecycle_rename_title()
            : action === 'archive'
              ? m.channel_lifecycle_archive_title()
              : action === 'restore'
                ? m.channel_lifecycle_restore_title()
                : m.channel_lifecycle_delete_title()
    const description =
        action === 'rename'
            ? m.channel_lifecycle_rename_description()
            : action === 'archive'
              ? m.channel_lifecycle_archive_description()
              : action === 'restore'
                ? m.channel_lifecycle_restore_description()
                : m.channel_lifecycle_delete_description()
    const destructive = action === 'archive' || action === 'delete'

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden">
                <DialogHeader className="shrink-0">
                    <DialogTitle>{title}</DialogTitle>
                    <DialogDescription>{description}</DialogDescription>
                </DialogHeader>

                <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain">
                    {isRename ? (
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor="rename-channel-name">
                                {m.channel_name()}
                            </FieldLabel>
                            <Input
                                id="rename-channel-name"
                                value={name}
                                onChange={event => setName(event.target.value)}
                                autoFocus
                            />
                        </Field>
                    ) : (
                        <p className="flex min-w-0 items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
                            <ChannelAvatar channel={channel} size="xs" />
                            <span className="min-w-0 break-words">{channel.name}</span>
                        </p>
                    )}

                    {isRename &&
                    !channelHasBrandIcon(channel.profileId) &&
                    projectId !== undefined ? (
                        <IdentityImageSection
                            key={channel.id}
                            editorRef={imageEditor}
                            embedded
                            resource={channel}
                            target={{ kind: 'channel', id: channel.id, projectId }}
                            disabled={pending || savingImage || !canWriteImage}
                            onRefusal={dashboard?.access.reportRefusal}
                        />
                    ) : null}
                    {attempted && error ? (
                        <Alert variant="destructive" role="alert">
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                </div>
                <DialogFooter className="shrink-0">
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending || savingImage}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        variant={destructive ? 'destructive' : 'default'}
                        disabled={pending || savingImage || (isRename && name.trim() === '')}
                        onClick={async () => {
                            setAttempted(false)
                            let updatedChannel = channel
                            if (isRename && imageEditor.current) {
                                setSavingImage(true)
                                try {
                                    const saved = await imageEditor.current.save()
                                    updatedChannel = {
                                        ...channel,
                                        revision: saved.revision ?? channel.revision,
                                    }
                                } catch {
                                    return
                                } finally {
                                    setSavingImage(false)
                                }
                            }
                            const succeeded = await onAction(action, updatedChannel, name.trim())
                            if (!succeeded) {
                                setAttempted(true)
                                return
                            }
                            const title =
                                action === 'rename'
                                    ? m.channel_renamed_success({ channel: name.trim() })
                                    : action === 'archive'
                                      ? m.channel_archived_success({ channel: channel.name })
                                      : action === 'restore'
                                        ? m.channel_restored_success({ channel: channel.name })
                                        : m.channel_deleted_success({ channel: channel.name })
                            toast.add({ title, type: 'success' })
                        }}>
                        {action === 'archive' ? <ArchiveIcon aria-hidden="true" /> : null}
                        {action === 'restore' ? <RestartIcon aria-hidden="true" /> : null}
                        {action === 'delete' ? (
                            <TrashBinMinimalisticIcon aria-hidden="true" />
                        ) : null}
                        {isRename ? m.common_save() : title}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
