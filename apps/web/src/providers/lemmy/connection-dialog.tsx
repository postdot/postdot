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

interface LemmyConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { instanceUrl: string; accessToken: string; communityName: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function LemmyConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: LemmyConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [instanceUrl, setInstanceUrl] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const [communityName, setCommunityName] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'installationUrl' | 'accessToken' | 'communityName'>()

    function reset() {
        setInstanceUrl('')
        setAccessToken('')
        setCommunityName('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedInstanceUrl = instanceUrl.trim()
        const normalizedToken = accessToken.trim()
        const normalizedCommunity = communityName.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_lemmy_access_token_required()
                        : undefined,
                communityName:
                    normalizedCommunity.length === 0 ||
                    !/^[a-zA-Z0-9_]+$/u.test(normalizedCommunity)
                        ? m.provider_lemmy_community_name_required()
                        : undefined,
                installationUrl:
                    normalizedInstanceUrl.length === 0
                        ? m.provider_lemmy_installation_url_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                instanceUrl: normalizedInstanceUrl,
                accessToken: normalizedToken,
                communityName: normalizedCommunity,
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
                    ? m.provider_reconnect_title({ provider: 'Lemmy' })
                    : m.provider_lemmy_connect_label()}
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
                            <DialogDescription>{m.provider_lemmy_description()}</DialogDescription>
                            <SetupGuideLink provider="lemmy" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`lemmy-installation-url-${channel.id}`}>
                                    {m.provider_lemmy_installation_url()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`lemmy-installation-url-${channel.id}`}
                                    autoFocus
                                    type="url"
                                    autoComplete="off"
                                    placeholder="https://lemmy.world"
                                    value={instanceUrl}
                                    onChange={event => {
                                        setInstanceUrl(event.target.value)
                                        setError(null)
                                        issues.clear('installationUrl')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('installationUrl'),
                                        `lemmy-installation-url-help-${channel.id}`,
                                        `lemmy-installation-url-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`lemmy-installation-url-help-${channel.id}`}>
                                    {m.provider_lemmy_installation_url_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`lemmy-installation-url-error-${channel.id}`}
                                    message={issues.at('installationUrl')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`lemmy-access-token-${channel.id}`}>
                                    {m.provider_lemmy_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`lemmy-access-token-${channel.id}`}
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
                                        `lemmy-access-token-help-${channel.id}`,
                                        `lemmy-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`lemmy-access-token-help-${channel.id}`}>
                                    {m.provider_lemmy_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`lemmy-access-token-error-${channel.id}`}
                                    message={issues.at('accessToken')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`lemmy-community-name-${channel.id}`}>
                                    {m.provider_lemmy_community_name()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`lemmy-community-name-${channel.id}`}
                                    type="text"
                                    autoComplete="off"
                                    value={communityName}
                                    onChange={event => {
                                        setCommunityName(event.target.value)
                                        setError(null)
                                        issues.clear('communityName')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('communityName'),
                                        `lemmy-community-name-help-${channel.id}`,
                                        `lemmy-community-name-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`lemmy-community-name-help-${channel.id}`}>
                                    {m.provider_lemmy_community_name_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`lemmy-community-name-error-${channel.id}`}
                                    message={issues.at('communityName')}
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
                                    ? m.provider_reconnect_title({ provider: 'Lemmy' })
                                    : m.provider_lemmy_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
