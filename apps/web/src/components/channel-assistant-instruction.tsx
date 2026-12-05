import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { Textarea } from '@postdot/ui/components/textarea'
import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'

import { api, formatApiError, type Channel } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export function ChannelAssistantInstruction({
    channel,
    projectId,
    onClose,
}: {
    channel: Channel
    projectId: string
    onClose: () => void
}) {
    const query = useQuery({
        queryKey: ['channel-assistant-instruction', projectId, channel.id],
        queryFn: () => api.getChannelAssistantInstruction(projectId, channel.id),
        staleTime: 0,
    })
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{channel.name}</DialogTitle>
                    <DialogDescription>{m.assistant_due_description()}</DialogDescription>
                </DialogHeader>
                {query.isPending ? <p role="status">{m.common_loading()}</p> : null}
                {query.isError ? <p role="alert">{formatApiError(query.error)}</p> : null}
                {query.data ? (
                    <InstructionForm
                        settings={query.data.settings}
                        onSave={async settings => {
                            await api.setChannelAssistantInstruction(
                                projectId,
                                channel.id,
                                settings
                            )
                            await query.refetch()
                            onClose()
                        }}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

type Settings = { instruction: string; browserProfile: string }

function InstructionForm({
    settings,
    onSave,
}: {
    settings: Settings | null
    onSave: (settings: Settings | null) => Promise<void>
}) {
    const [instruction, setInstruction] = useState(settings?.instruction ?? '')
    const [browserProfile, setBrowserProfile] = useState(settings?.browserProfile ?? 'default')
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string>()
    const instructionId = useId()
    const browserId = useId()
    return (
        <form
            className="grid gap-4"
            onSubmit={async event => {
                event.preventDefault()
                setPending(true)
                setError(undefined)
                try {
                    await onSave(instruction.trim() ? { instruction, browserProfile } : null)
                } catch (error) {
                    setError(formatApiError(error))
                } finally {
                    setPending(false)
                }
            }}>
            <div className="grid gap-2">
                <Label htmlFor={instructionId}>{m.assistant_due_action()}</Label>
                <Textarea
                    id={instructionId}
                    value={instruction}
                    maxLength={4000}
                    disabled={pending}
                    placeholder={m.assistant_due_example()}
                    onChange={event => setInstruction(event.target.value)}
                />
            </div>
            <div className="grid gap-2">
                <Label htmlFor={browserId}>{m.assistant_browser_session()}</Label>
                <Input
                    id={browserId}
                    value={browserProfile}
                    disabled={pending}
                    pattern="[a-z0-9][a-z0-9\-]{0,39}"
                    required
                    onChange={event => setBrowserProfile(event.target.value)}
                />
            </div>
            {error ? <p role="alert">{error}</p> : null}
            <DialogFooter>
                <Button type="submit" disabled={pending}>
                    {m.common_save()}
                </Button>
            </DialogFooter>
        </form>
    )
}
