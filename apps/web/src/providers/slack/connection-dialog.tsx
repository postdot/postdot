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

interface SlackConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { botToken: string; channelId: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function SlackConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: SlackConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [botToken, setBotToken] = useState('')
    const [targetChannelId, setTargetChannelId] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'channel' | 'botToken'>()

    function reset() {
        setBotToken('')
        setTargetChannelId('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedToken = botToken.trim()
        if (
            issues.report({
                botToken:
                    normalizedToken.length === 0 ||
                    !normalizedToken.startsWith('xoxb-') ||
                    /\s/u.test(normalizedToken)
                        ? m.provider_slack_bot_token_required()
                        : undefined,
                channel: /^[CGD][A-Z0-9]{8,}$/.test(targetChannelId.trim())
                    ? undefined
                    : m.provider_slack_channel_invalid(),
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                botToken: normalizedToken,
                channelId: targetChannelId.trim(),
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
                    ? m.provider_reconnect_title({ provider: 'Slack' })
                    : m.provider_slack_connect_label()}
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
                            <DialogDescription>{m.provider_slack_description()}</DialogDescription>
                            <SetupGuideLink provider="slack" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`slack-channel-${channel.id}`}>
                                    {m.provider_slack_channel_id()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`slack-channel-${channel.id}`}
                                    autoFocus
                                    value={targetChannelId}
                                    onChange={event => {
                                        setTargetChannelId(event.target.value)
                                        setError(null)
                                        issues.clear('channel')
                                    }}
                                    placeholder={m.provider_slack_channel_placeholder()}
                                    {...connectionFieldLink(
                                        issues.at('channel'),
                                        `slack-channel-help-${channel.id}`,
                                        `slack-channel-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`slack-channel-help-${channel.id}`}>
                                    {m.provider_slack_channel_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`slack-channel-error-${channel.id}`}
                                    message={issues.at('channel')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`slack-bot-token-${channel.id}`}>
                                    {m.provider_slack_bot_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`slack-bot-token-${channel.id}`}
                                    type="password"
                                    autoComplete="off"
                                    value={botToken}
                                    onChange={event => {
                                        setBotToken(event.target.value)
                                        setError(null)
                                        issues.clear('botToken')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('botToken'),
                                        `slack-bot-token-help-${channel.id}`,
                                        `slack-bot-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`slack-bot-token-help-${channel.id}`}>
                                    {m.provider_slack_bot_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`slack-bot-token-error-${channel.id}`}
                                    message={issues.at('botToken')}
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
                                    ? m.provider_reconnect_title({ provider: 'Slack' })
                                    : m.provider_slack_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
