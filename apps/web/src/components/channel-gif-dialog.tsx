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
import { Label } from '@postdot/ui/components/label'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { api, formatApiError, type Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * One channel's GIF upload switch.
 *
 * The switch is the key holder's own acceptance of the provider's terms, so the warning is not
 * decoration: it says who is deciding and what may conflict. Off is the default, and a channel
 * whose platform Postdot cannot hand a GIF file to never reaches this dialog.
 */
export function ChannelGifDialog({
    projectId,
    channel,
    onClose,
}: {
    readonly projectId: string
    readonly channel: Channel
    readonly onClose: () => void
}) {
    useLanguage()
    const [reupload, setReupload] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const current = useQuery({
        queryKey: ['channel-gif', projectId, channel.id],
        queryFn: () => api.getChannelGif(projectId, channel.id),
    })

    useEffect(() => {
        if (current.data !== undefined) setReupload(current.data.reupload)
    }, [current.data])

    async function save() {
        setPending(true)
        setError(null)
        try {
            const saved = await api.configureChannelGif(projectId, channel.id, reupload)
            setReupload(saved.reupload)
            onClose()
        } catch (cause) {
            setError(formatApiError(cause))
        } finally {
            setPending(false)
        }
    }

    return (
        <Dialog open onOpenChange={open => (open ? null : onClose())}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.channel_gif_title()}</DialogTitle>
                    <DialogDescription>{m.channel_gif_description()}</DialogDescription>
                </DialogHeader>
                <SkeletonRegion label={m.common_loading()}>
                    <div className={current.isPending ? 'hidden' : 'space-y-4'}>
                        <div className="flex items-start justify-between gap-4">
                            <Label htmlFor="channel-gif-reupload">{m.channel_gif_label()}</Label>
                            <Switch
                                id="channel-gif-reupload"
                                checked={reupload}
                                disabled={pending && !current.isPending}
                                onCheckedChange={setReupload}
                            />
                        </div>
                        <Alert>
                            <AlertDescription>{m.channel_gif_warning()}</AlertDescription>
                        </Alert>
                        {error === null ? null : (
                            <Alert variant="destructive">
                                <AlertDescription>{error}</AlertDescription>
                            </Alert>
                        )}
                    </div>
                    {current.isPending ? <Skeleton className="h-4 w-40" /> : null}
                </SkeletonRegion>
                <DialogFooter>
                    <Button type="button" variant="ghost" onClick={onClose}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" disabled={pending} onClick={() => void save()}>
                        {m.common_save()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
