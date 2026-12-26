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
import { Input } from '@postdot/ui/components/input'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useState } from 'react'

import { SetupGuideLink } from '@/components/setup-guide-link'
import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import { useConnectionIssues } from '@/lib/use-connection-issues'
import * as m from '@/paraglide/messages.js'
import { ConnectionFieldError, connectionFieldLink } from '@/providers/connection-field'

interface ThreadsConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (channelId: string, input: { accessToken: string }) => Promise<boolean>
    readonly reconnect?: boolean
}

export function ThreadsConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: ThreadsConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'accessToken'>()

    function reset() {
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_threads_access_token_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() => onConnect(channel.id, { accessToken: normalizedToken }))
        if (connected) {
            reset()
            setOpen(false)
        }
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
                    ? m.provider_reconnect_title({ provider: 'Threads' })
                    : m.provider_threads_connect_label()}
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
                                {m.provider_threads_description()}
                            </DialogDescription>
                            <SetupGuideLink provider="threads" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`threads-access-token-${channel.id}`}>
                                    {m.provider_threads_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`threads-access-token-${channel.id}`}
                                    type="password"
                                    autoComplete="off"
                                    autoFocus
                                    value={accessToken}
                                    onChange={event => {
                                        setAccessToken(event.target.value)
                                        setError(null)
                                        issues.clear('accessToken')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('accessToken'),
                                        `threads-access-token-help-${channel.id}`,
                                        `threads-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`threads-access-token-help-${channel.id}`}>
                                    {m.provider_threads_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`threads-access-token-error-${channel.id}`}
                                    message={issues.at('accessToken')}
                                />
                            </Field>
                        </div>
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
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: 'Threads' })
                                    : m.provider_threads_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
