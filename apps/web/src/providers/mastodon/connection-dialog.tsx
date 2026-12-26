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
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useState } from 'react'

import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import { useConnectionIssues } from '@/lib/use-connection-issues'
import * as m from '@/paraglide/messages.js'
import { ConnectionFieldError, connectionFieldLink } from '@/providers/connection-field'

interface MastodonConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (channelId: string, instanceUrl: string) => Promise<void>
    readonly reconnect?: boolean
}

export function MastodonConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: MastodonConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [instanceUrl, setInstanceUrl] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'instance'>()

    function reset() {
        setInstanceUrl('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedInstanceUrl = instanceUrl.trim()
        let parsed: URL | null = null
        try {
            parsed = new URL(normalizedInstanceUrl)
        } catch {
            parsed = null
        }
        const originAccepted =
            parsed !== null &&
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            (parsed.pathname === '/' || parsed.pathname === '')
        if (
            issues.report({
                instance:
                    normalizedInstanceUrl === ''
                        ? m.provider_instance_required()
                        : parsed === null
                          ? m.provider_instance_invalid()
                          : originAccepted
                            ? undefined
                            : m.provider_instance_origin(),
            })
        )
            return
        if (parsed === null) return

        setError(null)
        await run(() => onConnect(channel.id, parsed.origin))
    }

    return (
        <>
            <Button
                className="self-end sm:self-start"
                size="sm"
                variant="outline"
                onClick={() => setOpen(true)}
                disabled={disabled || submitting}>
                <LinkIcon aria-hidden="true" />
                {reconnect
                    ? m.provider_reconnect_title({ provider: 'Mastodon' })
                    : m.provider_connect_title({ provider: 'Mastodon' })}
            </Button>
            <Dialog
                open={open}
                onOpenChange={nextOpen => {
                    if (submitting) return
                    setOpen(nextOpen)
                    if (!nextOpen) reset()
                }}>
                <DialogContent className="max-h-[min(42rem,calc(100dvh-2rem))] overflow-x-hidden overflow-y-auto bg-background">
                    <form
                        className="grid gap-4"
                        onSubmit={event => {
                            event.preventDefault()
                            void submit()
                        }}
                        aria-busy={submitting}>
                        <DialogHeader>
                            <DialogTitle>
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: channel.name })
                                    : m.provider_connect_title({ provider: channel.name })}
                            </DialogTitle>
                            <DialogDescription>
                                {m.provider_mastodon_description()}
                            </DialogDescription>
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`mastodon-instance-${channel.id}`}>
                                {m.provider_instance()}
                            </FieldLabel>
                            <Input
                                dir="ltr"
                                disabled={disabled || submitting}
                                id={`mastodon-instance-${channel.id}`}
                                autoFocus
                                autoComplete="url"
                                inputMode="url"
                                value={instanceUrl}
                                onChange={event => {
                                    setInstanceUrl(event.target.value)
                                    setError(null)
                                    issues.clear('instance')
                                }}
                                placeholder={m.provider_instance_placeholder()}
                                {...connectionFieldLink(
                                    issues.at('instance'),
                                    undefined,
                                    `mastodon-instance-error-${channel.id}`
                                )}
                            />
                            <ConnectionFieldError
                                id={`mastodon-instance-error-${channel.id}`}
                                message={issues.at('instance')}
                            />
                        </Field>
                        {error === null ? null : (
                            <p className="text-sm text-destructive-foreground" role="alert">
                                {error}
                            </p>
                        )}
                        <DialogFooter className="bg-transparent">
                            <Button
                                type="button"
                                variant="ghost"
                                onClick={() => {
                                    reset()
                                    setOpen(false)
                                }}
                                disabled={disabled || submitting}>
                                {m.common_cancel()}
                            </Button>
                            <Button type="submit" disabled={disabled || submitting}>
                                <LinkIcon aria-hidden="true" />
                                {m.provider_continue_mastodon()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
