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

interface GhostConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        siteUrl: string,
        adminApiKey: string
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function GhostConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: GhostConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [siteUrl, setSiteUrl] = useState('')
    const [adminApiKey, setAdminApiKey] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'siteUrl' | 'adminApiKey'>()

    function reset() {
        setSiteUrl('')
        setAdminApiKey('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedSiteUrl = siteUrl.trim()
        const normalizedKey = adminApiKey.trim()
        if (
            issues.report({
                adminApiKey:
                    normalizedKey.length === 0 || /\s/.test(normalizedKey)
                        ? m.provider_ghost_admin_api_key_required()
                        : undefined,
                siteUrl:
                    normalizedSiteUrl.length === 0
                        ? m.provider_ghost_site_url_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() => onConnect(channel.id, normalizedSiteUrl, normalizedKey))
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
                    ? m.provider_reconnect_title({ provider: 'Ghost' })
                    : m.provider_ghost_connect_label()}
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
                            <DialogDescription>{m.provider_ghost_description()}</DialogDescription>
                            <SetupGuideLink provider="ghost" />
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`ghost-site-url-${channel.id}`}>
                                {m.provider_ghost_site_url()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`ghost-site-url-${channel.id}`}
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
                                    `ghost-site-url-help-${channel.id}`,
                                    `ghost-site-url-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`ghost-site-url-help-${channel.id}`}>
                                {m.provider_ghost_site_url_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`ghost-site-url-error-${channel.id}`}
                                message={issues.at('siteUrl')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`ghost-admin-api-key-${channel.id}`}>
                                {m.provider_ghost_admin_api_key()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`ghost-admin-api-key-${channel.id}`}
                                type="password"
                                autoComplete="off"
                                value={adminApiKey}
                                onChange={event => {
                                    setAdminApiKey(event.target.value)
                                    setError(null)
                                    issues.clear('adminApiKey')
                                }}
                                {...connectionFieldLink(
                                    issues.at('adminApiKey'),
                                    `ghost-admin-api-key-help-${channel.id}`,
                                    `ghost-admin-api-key-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`ghost-admin-api-key-help-${channel.id}`}>
                                {m.provider_ghost_admin_api_key_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`ghost-admin-api-key-error-${channel.id}`}
                                message={issues.at('adminApiKey')}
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
                                    ? m.provider_reconnect_title({ provider: 'Ghost' })
                                    : m.provider_ghost_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
