import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { toast } from '@postdot/ui/components/toast'
import { useState } from 'react'

import { ChoiceButton } from '@/components/choice-button'
import { ChannelAvatar } from '@/components/identity-visuals'
import type { Channel, ChannelPlatformProfile } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'
import { installedProviders } from '@/providers/registry'

/**
 * GH #146: a channel published by hand with generic rules takes a platform's rules (limits,
 * thread messages, preview) and stays published by hand. Its drafts keep their text as the
 * first message, so the choice needs no further review unless a post no longer fits.
 */
export function ChannelPlatformDialog({
    channel,
    onClose,
    onConvert,
    pending,
}: {
    readonly channel: Channel
    readonly onClose: () => void
    readonly onConvert: (
        channelId: string,
        profile: ChannelPlatformProfile
    ) => Promise<{ readonly assessment: { readonly hasReviewRequired: boolean } | null }>
    readonly pending: boolean
}) {
    useLanguage()
    const [choice, setChoice] = useState<ChannelPlatformProfile | null>(null)
    const [error, setError] = useState<string | null>(null)
    const platformName = (id: ChannelPlatformProfile | null) =>
        installedProviders.find(provider => provider.id === id)?.name ?? ''

    async function confirm() {
        if (choice === null) return
        setError(null)
        try {
            const result = await onConvert(channel.id, choice)
            toast.add({
                title: m.channel_choose_platform_done({
                    channel: channel.name,
                    platform: platformName(choice),
                }),
                description: result.assessment?.hasReviewRequired
                    ? m.channel_choose_platform_review()
                    : undefined,
                type: 'success',
            })
            onClose()
        } catch {
            setError(m.channel_choose_platform_failed())
        }
    }

    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open && !pending) onClose()
            }}>
            <DialogContent
                size="form"
                className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden">
                <DialogHeader className="shrink-0">
                    <DialogTitle className="pe-6">
                        {m.channel_choose_platform_title({ channel: channel.name })}
                    </DialogTitle>
                    <DialogDescription>{m.channel_choose_platform_description()}</DialogDescription>
                </DialogHeader>
                <div
                    className="grid min-h-0 gap-2 overflow-y-auto overscroll-contain pe-1 sm:grid-cols-2"
                    role="radiogroup"
                    aria-label={m.channel_profile()}
                    data-channel-platform-choices>
                    {installedProviders.map(provider => (
                        <ChoiceButton
                            key={provider.id}
                            label={provider.profileLabel()}
                            selected={choice === provider.id}
                            disabled={pending}
                            onSelect={() => setChoice(provider.id as ChannelPlatformProfile)}
                            mark={
                                <ChannelAvatar
                                    channel={{
                                        id: `profile:${provider.id}`,
                                        name: provider.profileLabel(),
                                        profileId: provider.id,
                                    }}
                                    size="sm"
                                />
                            }
                        />
                    ))}
                </div>
                {error ? (
                    <p role="alert" className="text-sm text-destructive-foreground">
                        {error}
                    </p>
                ) : null}
                <DialogFooter className="shrink-0">
                    <Button type="button" variant="ghost" disabled={pending} onClick={onClose}>
                        {m.common_cancel()}
                    </Button>
                    <Button
                        type="button"
                        disabled={pending || choice === null}
                        onClick={() => void confirm()}>
                        {choice === null
                            ? m.channel_choose_platform()
                            : m.channel_choose_platform_confirm({ platform: platformName(choice) })}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
