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

interface MisskeyConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        siteUrl: string,
        accessToken: string
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function MisskeyConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: MisskeyConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [siteUrl, setSiteUrl] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'siteUrl' | 'accessToken'>()

    function reset() {
        setSiteUrl('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedSiteUrl = siteUrl.trim()
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_misskey_access_token_required()
                        : undefined,
                siteUrl:
                    normalizedSiteUrl.length === 0
                        ? m.provider_misskey_site_url_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() => onConnect(channel.id, normalizedSiteUrl, normalizedToken))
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
                    ? m.provider_reconnect_title({ provider: 'Misskey' })
                    : m.provider_misskey_connect_label()}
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
                                {m.provider_misskey_description()}
                            </DialogDescription>
                            <SetupGuideLink provider="misskey" />
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`misskey-site-url-${channel.id}`}>
                                {m.provider_misskey_site_url()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`misskey-site-url-${channel.id}`}
                                autoFocus
                                type="url"
                                autoComplete="off"
                                placeholder="https://misskey.io"
                                value={siteUrl}
                                onChange={event => {
                                    setSiteUrl(event.target.value)
                                    setError(null)
                                    issues.clear('siteUrl')
                                }}
                                {...connectionFieldLink(
                                    issues.at('siteUrl'),
                                    `misskey-site-url-help-${channel.id}`,
                                    `misskey-site-url-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`misskey-site-url-help-${channel.id}`}>
                                {m.provider_misskey_site_url_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`misskey-site-url-error-${channel.id}`}
                                message={issues.at('siteUrl')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`misskey-access-token-${channel.id}`}>
                                {m.provider_misskey_access_token()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`misskey-access-token-${channel.id}`}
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
                                    `misskey-access-token-help-${channel.id}`,
                                    `misskey-access-token-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`misskey-access-token-help-${channel.id}`}>
                                {m.provider_misskey_access_token_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`misskey-access-token-error-${channel.id}`}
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
                                    ? m.provider_reconnect_title({ provider: 'Misskey' })
                                    : m.provider_misskey_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
