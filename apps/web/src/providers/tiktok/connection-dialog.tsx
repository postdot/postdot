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

import type { TikTokConnectInput } from './api'

interface TikTokConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (channelId: string, input: TikTokConnectInput) => Promise<boolean>
    readonly reconnect?: boolean
}

export function TikTokConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: TikTokConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [accessToken, setAccessToken] = useState('')
    const [refreshToken, setRefreshToken] = useState('')
    const [clientKey, setClientKey] = useState('')
    const [clientSecret, setClientSecret] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<
        'accessToken' | 'refreshToken' | 'clientKey' | 'clientSecret'
    >()

    function reset() {
        setAccessToken('')
        setRefreshToken('')
        setClientKey('')
        setClientSecret('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedAccessToken = accessToken.trim()
        const normalizedRefreshToken = refreshToken.trim()
        const normalizedClientKey = clientKey.trim()
        const normalizedClientSecret = clientSecret.trim()
        const clientPairIncomplete =
            (normalizedClientKey.length === 0) !== (normalizedClientSecret.length === 0)
        if (
            issues.report({
                accessToken:
                    normalizedAccessToken.length === 0 || /\s/.test(normalizedAccessToken)
                        ? m.provider_tiktok_access_token_required()
                        : undefined,
                clientKey: clientPairIncomplete ? m.provider_tiktok_client_help() : undefined,
                clientSecret: clientPairIncomplete ? m.provider_tiktok_client_help() : undefined,
                refreshToken:
                    normalizedRefreshToken.length > 0 && /\s/.test(normalizedRefreshToken)
                        ? m.provider_tiktok_access_token_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                accessToken: normalizedAccessToken,
                ...(normalizedRefreshToken.length === 0
                    ? {}
                    : { refreshToken: normalizedRefreshToken }),
                ...(normalizedClientKey.length === 0
                    ? {}
                    : {
                          clientKey: normalizedClientKey,
                          clientSecret: normalizedClientSecret,
                      }),
            })
        )
        if (connected) {
            reset()
            setOpen(false)
        }
    }

    const fields = [
        {
            key: 'accessToken' as const,
            id: `tiktok-access-token-${channel.id}`,
            label: m.provider_tiktok_access_token(),
            help: m.provider_tiktok_access_token_help(),
            value: accessToken,
            setValue: setAccessToken,
        },
        {
            key: 'refreshToken' as const,
            id: `tiktok-refresh-token-${channel.id}`,
            label: m.provider_tiktok_refresh_token(),
            help: m.provider_tiktok_refresh_token_help(),
            value: refreshToken,
            setValue: setRefreshToken,
        },
        {
            key: 'clientKey' as const,
            id: `tiktok-client-key-${channel.id}`,
            label: m.provider_tiktok_client_key(),
            help: m.provider_tiktok_client_help(),
            value: clientKey,
            setValue: setClientKey,
        },
        {
            key: 'clientSecret' as const,
            id: `tiktok-client-secret-${channel.id}`,
            label: m.provider_tiktok_client_secret(),
            help: m.provider_tiktok_client_help(),
            value: clientSecret,
            setValue: setClientSecret,
        },
    ]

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
                    ? m.provider_reconnect_title({ provider: 'TikTok' })
                    : m.provider_tiktok_connect_button()}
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
                            <DialogDescription>{m.provider_tiktok_description()}</DialogDescription>
                            <SetupGuideLink provider="tiktok" />
                        </DialogHeader>
                        {fields.map(field => (
                            <Field className="gap-1.5" key={field.id}>
                                <FieldLabel htmlFor={field.id}>{field.label}</FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={field.id}
                                    autoFocus={field.id.startsWith('tiktok-access-token')}
                                    type="password"
                                    autoComplete="off"
                                    value={field.value}
                                    onChange={event => {
                                        field.setValue(event.target.value)
                                        setError(null)
                                        issues.clear(field.key)
                                    }}
                                    {...connectionFieldLink(
                                        issues.at(field.key),
                                        `${field.id}-help`,
                                        `${field.id}-error`
                                    )}
                                />
                                <FieldDescription id={`${field.id}-help`}>
                                    {field.help}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`${field.id}-error`}
                                    message={issues.at(field.key)}
                                />
                            </Field>
                        ))}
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
                                    ? m.provider_reconnect_title({ provider: 'TikTok' })
                                    : m.provider_tiktok_connect_button()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
