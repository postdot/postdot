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

interface RedditConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { accessToken: string; subreddit: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

function normalizeSubredditInput(value: string): string {
    return value
        .trim()
        .replace(/^\/?r\//iu, '')
        .replace(/\/+$/u, '')
}

export function RedditConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: RedditConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [subreddit, setSubreddit] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'subreddit' | 'accessToken'>()

    function reset() {
        setSubreddit('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedSubreddit = normalizeSubredditInput(subreddit)
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_reddit_access_token_required()
                        : undefined,
                subreddit:
                    normalizedSubreddit.length === 0
                        ? m.provider_reddit_subreddit_required()
                        : !/^[A-Za-z0-9_]{3,21}$/u.test(normalizedSubreddit)
                          ? m.provider_reddit_subreddit_invalid()
                          : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                accessToken: normalizedToken,
                subreddit: normalizedSubreddit,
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
                    ? m.provider_reconnect_title({ provider: 'Reddit' })
                    : m.provider_reddit_connect_label()}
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
                            <DialogDescription>{m.provider_reddit_description()}</DialogDescription>
                            <SetupGuideLink provider="reddit" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`reddit-subreddit-${channel.id}`}>
                                    {m.provider_reddit_subreddit_label()}
                                </FieldLabel>
                                <Input
                                    dir="ltr"
                                    disabled={disabled || submitting}
                                    id={`reddit-subreddit-${channel.id}`}
                                    autoFocus
                                    autoComplete="off"
                                    placeholder="AskReddit"
                                    value={subreddit}
                                    onChange={event => {
                                        setSubreddit(event.target.value)
                                        setError(null)
                                        issues.clear('subreddit')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('subreddit'),
                                        `reddit-subreddit-help-${channel.id}`,
                                        `reddit-subreddit-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`reddit-subreddit-help-${channel.id}`}>
                                    {m.provider_reddit_subreddit_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`reddit-subreddit-error-${channel.id}`}
                                    message={issues.at('subreddit')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`reddit-access-token-${channel.id}`}>
                                    {m.provider_reddit_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`reddit-access-token-${channel.id}`}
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
                                        `reddit-access-token-help-${channel.id}`,
                                        `reddit-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`reddit-access-token-help-${channel.id}`}>
                                    {m.provider_reddit_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`reddit-access-token-error-${channel.id}`}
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
                                    ? m.provider_reconnect_title({ provider: 'Reddit' })
                                    : m.provider_reddit_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
