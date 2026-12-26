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

interface MediumConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { accessToken: string; publicationId?: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function MediumConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: MediumConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [publicationId, setPublicationId] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'accessToken' | 'publicationId'>()

    function reset() {
        setPublicationId('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedToken = accessToken.trim()
        const normalizedPublicationId = publicationId.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_medium_access_token_required()
                        : undefined,
                publicationId:
                    normalizedPublicationId.length > 0 && /\s/u.test(normalizedPublicationId)
                        ? m.provider_medium_publication_id_invalid()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                accessToken: normalizedToken,
                ...(normalizedPublicationId.length === 0
                    ? {}
                    : { publicationId: normalizedPublicationId }),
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
                    ? m.provider_reconnect_title({ provider: 'Medium' })
                    : m.provider_medium_connect_label()}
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
                            <DialogDescription>{m.provider_medium_description()}</DialogDescription>
                            <SetupGuideLink provider="medium" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`medium-access-token-${channel.id}`}>
                                    {m.provider_medium_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`medium-access-token-${channel.id}`}
                                    type="password"
                                    autoFocus
                                    autoComplete="off"
                                    value={accessToken}
                                    onChange={event => {
                                        setAccessToken(event.target.value)
                                        setError(null)
                                        issues.clear('accessToken')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('accessToken'),
                                        `medium-access-token-help-${channel.id}`,
                                        `medium-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`medium-access-token-help-${channel.id}`}>
                                    {m.provider_medium_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`medium-access-token-error-${channel.id}`}
                                    message={issues.at('accessToken')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`medium-publication-id-${channel.id}`}>
                                    {m.provider_medium_publication_id_label()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`medium-publication-id-${channel.id}`}
                                    autoComplete="off"
                                    value={publicationId}
                                    onChange={event => {
                                        setPublicationId(event.target.value)
                                        setError(null)
                                        issues.clear('publicationId')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('publicationId'),
                                        `medium-publication-id-help-${channel.id}`,
                                        `medium-publication-id-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`medium-publication-id-help-${channel.id}`}>
                                    {m.provider_medium_publication_id_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`medium-publication-id-error-${channel.id}`}
                                    message={issues.at('publicationId')}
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
                                    ? m.provider_reconnect_title({ provider: 'Medium' })
                                    : m.provider_medium_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
