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

import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import { useConnectionIssues } from '@/lib/use-connection-issues'
import * as m from '@/paraglide/messages.js'
import { ConnectionFieldError, connectionFieldLink } from '@/providers/connection-field'

interface HashnodeConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        publicationHost: string,
        accessToken: string
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function HashnodeConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: HashnodeConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [publicationHost, setPublicationHost] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'publicationHost' | 'accessToken'>()

    function reset() {
        setPublicationHost('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedHost = publicationHost.trim()
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/.test(normalizedToken)
                        ? m.provider_hashnode_access_token_required()
                        : undefined,
                publicationHost:
                    normalizedHost.length === 0
                        ? m.provider_hashnode_publication_host_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() => onConnect(channel.id, normalizedHost, normalizedToken))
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
                    ? m.provider_reconnect_title({ provider: 'Hashnode' })
                    : m.provider_hashnode_connect_label()}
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
                                {m.provider_hashnode_description()}
                            </DialogDescription>
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`hashnode-publication-host-${channel.id}`}>
                                {m.provider_hashnode_publication_host()}
                            </FieldLabel>
                            <Input
                                dir="ltr"
                                disabled={disabled || submitting}
                                id={`hashnode-publication-host-${channel.id}`}
                                autoFocus
                                type="text"
                                autoComplete="off"
                                placeholder="blog.example.com"
                                value={publicationHost}
                                onChange={event => {
                                    setPublicationHost(event.target.value)
                                    setError(null)
                                    issues.clear('publicationHost')
                                }}
                                {...connectionFieldLink(
                                    issues.at('publicationHost'),
                                    `hashnode-publication-host-help-${channel.id}`,
                                    `hashnode-publication-host-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`hashnode-publication-host-help-${channel.id}`}>
                                {m.provider_hashnode_publication_host_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`hashnode-publication-host-error-${channel.id}`}
                                message={issues.at('publicationHost')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`hashnode-access-token-${channel.id}`}>
                                {m.provider_hashnode_access_token()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`hashnode-access-token-${channel.id}`}
                                type="password"
                                autoComplete="off"
                                value={accessToken}
                                onChange={event => {
                                    setAccessToken(event.target.value)
                                    setError(null)
                                    issues.clear('accessToken')
                                }}
                                {...connectionFieldLink(
                                    issues.at('accessToken'),
                                    `hashnode-access-token-help-${channel.id}`,
                                    `hashnode-access-token-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`hashnode-access-token-help-${channel.id}`}>
                                {m.provider_hashnode_access_token_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`hashnode-access-token-error-${channel.id}`}
                                message={issues.at('accessToken')}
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
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: 'Hashnode' })
                                    : m.provider_hashnode_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
