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
import { Field, FieldDescription, FieldLabel } from '@postdot/ui/components/field'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { toast } from '@postdot/ui/components/toast'
import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'

import { api, formatApiError, type Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useChannelSharing } from '@/lib/use-channel-sharing'
import * as m from '@/paraglide/messages.js'

/**
 * The managing project is its own decision, so it gets its own dialog (audit
 * H6): one question, one project to choose, the consequence under the choice
 * (SPEC-010 COH-03), and one action.
 */
export function ChannelManagingProjectDialog({
    channel,
    onChanged,
    onOpenChange,
    open,
    projectId,
    workspaceId,
}: {
    readonly channel: Pick<Channel, 'id' | 'name' | 'revision'> | null
    readonly onChanged: () => Promise<void>
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly projectId?: string
    readonly workspaceId?: string
}) {
    useLanguage()
    const queryClient = useQueryClient()
    const sharing = useChannelSharing({ channel, open, projectId, workspaceId })
    const [projectChoice, setProjectChoice] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string | null>(null)

    if (channel === null) return null
    const view = sharing.data
    const manager = view?.channel.management
    const candidates =
        view?.usages
            .filter(
                usage =>
                    usage.state === 'active' &&
                    usage.canAcceptManagement &&
                    (manager?.kind !== 'project' || manager.project?.id !== usage.projectId)
            )
            .map(usage => ({ id: usage.projectId, name: usage.name })) ?? []
    const selected = candidates.find(candidate => candidate.id === projectChoice)
    const revision = view?.channel.revision ?? channel.revision
    const channelId = channel.id

    async function transfer() {
        if (selected === undefined) return
        setPending(true)
        setError(null)
        try {
            await (workspaceId === undefined
                ? api.transferChannelManagement(projectId!, channelId, selected.id, revision)
                : api.transferWorkspaceChannelManagement(
                      workspaceId,
                      channelId,
                      selected.id,
                      revision
                  ))
            await queryClient.invalidateQueries({ queryKey: ['channel-sharing'] })
            await onChanged()
            toast.add({ title: m.channel_transfer_saved(), type: 'success' })
            setProjectChoice(null)
            onOpenChange(false)
        } catch (caught) {
            setError(formatApiError(caught))
            if (view !== undefined) await sharing.refetch()
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent size="form">
                <DialogHeader>
                    <DialogTitle>
                        {m.channel_managing_project_title({ channel: channel.name })}
                    </DialogTitle>
                    <DialogDescription>{m.channel_transfer_description()}</DialogDescription>
                </DialogHeader>

                <div className="grid gap-4">
                    {sharing.isPending ? (
                        <p className="text-sm text-muted-foreground">{m.channel_share_loading()}</p>
                    ) : null}
                    {sharing.isError ? (
                        <Alert variant="destructive" role="alert">
                            <AlertDescription>{formatApiError(sharing.error)}</AlertDescription>
                        </Alert>
                    ) : null}
                    {view !== undefined && candidates.length === 0 ? (
                        <p className="text-sm text-muted-foreground">
                            {m.channel_managing_project_note()}
                        </p>
                    ) : null}
                    {candidates.length > 0 ? (
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor="channel-managing-project">
                                {m.channel_transfer_project()}
                            </FieldLabel>
                            <Select
                                items={candidates.map(candidate => ({
                                    value: candidate.id,
                                    label: candidate.name,
                                }))}
                                value={projectChoice}
                                onValueChange={setProjectChoice}>
                                <SelectTrigger
                                    className="w-full"
                                    disabled={pending}
                                    id="channel-managing-project">
                                    <SelectValue placeholder={m.channel_transfer_choose()} />
                                </SelectTrigger>
                                <SelectContent>
                                    {candidates.map(candidate => (
                                        <SelectItem key={candidate.id} value={candidate.id}>
                                            {candidate.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            {selected === undefined ? null : (
                                <FieldDescription>
                                    {m.channel_transfer_consequence({ project: selected.name })}
                                </FieldDescription>
                            )}
                        </Field>
                    ) : null}
                    {error ? (
                        <Alert variant="destructive" role="alert">
                            <AlertDescription>{error}</AlertDescription>
                        </Alert>
                    ) : null}
                </div>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        disabled={pending}
                        onClick={() => onOpenChange(false)}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        disabled={pending || selected === undefined}
                        onClick={() => void transfer()}>
                        {m.channel_transfer_confirm()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
