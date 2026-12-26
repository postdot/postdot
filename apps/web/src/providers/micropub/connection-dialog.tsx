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

interface MicropubConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { endpointUrl: string; accessToken: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function MicropubConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: MicropubConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [endpointUrl, setEndpointUrl] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'endpointUrl' | 'accessToken'>()

    function reset() {
        setEndpointUrl('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedEndpointUrl = endpointUrl.trim()
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_micropub_access_token_required()
                        : undefined,
                endpointUrl:
                    normalizedEndpointUrl.length === 0
                        ? m.provider_micropub_endpoint_url_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                endpointUrl: normalizedEndpointUrl,
                accessToken: normalizedToken,
            })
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
                    ? m.provider_reconnect_title({ provider: 'Micropub' })
                    : m.provider_micropub_connect_label()}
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
                                {m.provider_micropub_description()}
                            </DialogDescription>
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`micropub-endpoint-url-${channel.id}`}>
                                    {m.provider_micropub_endpoint_url()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`micropub-endpoint-url-${channel.id}`}
                                    autoFocus
                                    type="url"
                                    autoComplete="off"
                                    placeholder="https://micro.blog/micropub"
                                    value={endpointUrl}
                                    onChange={event => {
                                        setEndpointUrl(event.target.value)
                                        setError(null)
                                        issues.clear('endpointUrl')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('endpointUrl'),
                                        `micropub-endpoint-url-help-${channel.id}`,
                                        `micropub-endpoint-url-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`micropub-endpoint-url-help-${channel.id}`}>
                                    {m.provider_micropub_endpoint_url_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`micropub-endpoint-url-error-${channel.id}`}
                                    message={issues.at('endpointUrl')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`micropub-access-token-${channel.id}`}>
                                    {m.provider_micropub_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`micropub-access-token-${channel.id}`}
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
                                        `micropub-access-token-help-${channel.id}`,
                                        `micropub-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`micropub-access-token-help-${channel.id}`}>
                                    {m.provider_micropub_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`micropub-access-token-error-${channel.id}`}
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
                                    ? m.provider_reconnect_title({ provider: 'Micropub' })
                                    : m.provider_micropub_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
