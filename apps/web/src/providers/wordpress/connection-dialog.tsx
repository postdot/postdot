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

interface WordPressConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        siteUrl: string,
        username: string,
        applicationPassword: string
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function WordPressConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: WordPressConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [siteUrl, setSiteUrl] = useState('')
    const [username, setUsername] = useState('')
    const [applicationPassword, setApplicationPassword] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'siteUrl' | 'username' | 'applicationPassword'>()

    function reset() {
        setSiteUrl('')
        setUsername('')
        setApplicationPassword('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedSiteUrl = siteUrl.trim()
        const normalizedUsername = username.trim()
        const normalizedPassword = applicationPassword.trim()
        if (
            issues.report({
                applicationPassword:
                    normalizedPassword.length === 0
                        ? m.provider_wordpress_application_password_required()
                        : undefined,
                siteUrl:
                    normalizedSiteUrl.length === 0
                        ? m.provider_wordpress_site_url_required()
                        : undefined,
                username:
                    normalizedUsername.length === 0 || normalizedUsername.includes(':')
                        ? m.provider_wordpress_username_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, normalizedSiteUrl, normalizedUsername, normalizedPassword)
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
                    ? m.provider_reconnect_title({ provider: 'WordPress' })
                    : m.provider_wordpress_connect_label()}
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
                                {m.provider_wordpress_description()}
                            </DialogDescription>
                            <SetupGuideLink provider="wordpress" />
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`wordpress-site-url-${channel.id}`}>
                                {m.provider_wordpress_site_url()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`wordpress-site-url-${channel.id}`}
                                autoFocus
                                type="url"
                                autoComplete="off"
                                placeholder="https://blog.example.com"
                                value={siteUrl}
                                onChange={event => {
                                    setSiteUrl(event.target.value)
                                    setError(null)
                                    issues.clear('siteUrl')
                                }}
                                {...connectionFieldLink(
                                    issues.at('siteUrl'),
                                    `wordpress-site-url-help-${channel.id}`,
                                    `wordpress-site-url-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`wordpress-site-url-help-${channel.id}`}>
                                {m.provider_wordpress_site_url_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`wordpress-site-url-error-${channel.id}`}
                                message={issues.at('siteUrl')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`wordpress-username-${channel.id}`}>
                                {m.provider_wordpress_username()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`wordpress-username-${channel.id}`}
                                type="text"
                                autoComplete="off"
                                value={username}
                                onChange={event => {
                                    setUsername(event.target.value)
                                    setError(null)
                                    issues.clear('username')
                                }}
                                {...connectionFieldLink(
                                    issues.at('username'),
                                    `wordpress-username-help-${channel.id}`,
                                    `wordpress-username-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`wordpress-username-help-${channel.id}`}>
                                {m.provider_wordpress_username_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`wordpress-username-error-${channel.id}`}
                                message={issues.at('username')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`wordpress-application-password-${channel.id}`}>
                                {m.provider_wordpress_application_password()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`wordpress-application-password-${channel.id}`}
                                type="password"
                                autoComplete="off"
                                value={applicationPassword}
                                onChange={event => {
                                    setApplicationPassword(event.target.value)
                                    setError(null)
                                    issues.clear('applicationPassword')
                                }}
                                {...connectionFieldLink(
                                    issues.at('applicationPassword'),
                                    `wordpress-application-password-help-${channel.id}`,
                                    `wordpress-application-password-error-${channel.id}`
                                )}
                            />
                            <FieldDescription
                                id={`wordpress-application-password-help-${channel.id}`}>
                                {m.provider_wordpress_application_password_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`wordpress-application-password-error-${channel.id}`}
                                message={issues.at('applicationPassword')}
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
                                    ? m.provider_reconnect_title({ provider: 'WordPress' })
                                    : m.provider_wordpress_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
