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

interface PixelfedConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        instanceUrl: string,
        accessToken: string
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function PixelfedConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: PixelfedConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [instanceUrl, setInstanceUrl] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'instanceUrl' | 'accessToken'>()

    function reset() {
        setInstanceUrl('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedInstanceUrl = instanceUrl.trim()
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_pixelfed_access_token_required()
                        : undefined,
                instanceUrl:
                    normalizedInstanceUrl.length === 0
                        ? m.provider_pixelfed_instance_url_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, normalizedInstanceUrl, normalizedToken)
        )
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
                    ? m.provider_reconnect_title({ provider: 'Pixelfed' })
                    : m.provider_pixelfed_connect_label()}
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
                                {m.provider_pixelfed_description()}
                            </DialogDescription>
                            <SetupGuideLink provider="pixelfed" />
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`pixelfed-instance-url-${channel.id}`}>
                                {m.provider_pixelfed_instance_url()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`pixelfed-instance-url-${channel.id}`}
                                autoFocus
                                type="url"
                                autoComplete="off"
                                placeholder="https://pixelfed.social"
                                value={instanceUrl}
                                onChange={event => {
                                    setInstanceUrl(event.target.value)
                                    setError(null)
                                    issues.clear('instanceUrl')
                                }}
                                {...connectionFieldLink(
                                    issues.at('instanceUrl'),
                                    `pixelfed-instance-url-help-${channel.id}`,
                                    `pixelfed-instance-url-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`pixelfed-instance-url-help-${channel.id}`}>
                                {m.provider_pixelfed_instance_url_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`pixelfed-instance-url-error-${channel.id}`}
                                message={issues.at('instanceUrl')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`pixelfed-access-token-${channel.id}`}>
                                {m.provider_pixelfed_access_token()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`pixelfed-access-token-${channel.id}`}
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
                                    `pixelfed-access-token-help-${channel.id}`,
                                    `pixelfed-access-token-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`pixelfed-access-token-help-${channel.id}`}>
                                {m.provider_pixelfed_access_token_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`pixelfed-access-token-error-${channel.id}`}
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
                                    ? m.provider_reconnect_title({ provider: 'Pixelfed' })
                                    : m.provider_pixelfed_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
