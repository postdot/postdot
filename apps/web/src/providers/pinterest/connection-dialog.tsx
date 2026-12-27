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

interface PinterestConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { accessToken: string; boardId: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function PinterestConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: PinterestConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [accessToken, setAccessToken] = useState('')
    const [boardId, setBoardId] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'accessToken' | 'boardId'>()

    function reset() {
        setAccessToken('')
        setBoardId('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedToken = accessToken.trim()
        const normalizedBoardId = boardId.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_pinterest_access_token_required()
                        : undefined,
                boardId:
                    normalizedBoardId.length === 0 || !/^[A-Za-z0-9_-]+$/u.test(normalizedBoardId)
                        ? m.provider_pinterest_board_id_invalid()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                accessToken: normalizedToken,
                boardId: normalizedBoardId,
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
                    ? m.provider_reconnect_title({ provider: 'Pinterest' })
                    : m.provider_pinterest_connect_label()}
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
                                {m.provider_pinterest_description()}
                            </DialogDescription>
                            <SetupGuideLink provider="pinterest" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`pinterest-access-token-${channel.id}`}>
                                    {m.provider_pinterest_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`pinterest-access-token-${channel.id}`}
                                    autoFocus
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
                                        `pinterest-access-token-help-${channel.id}`,
                                        `pinterest-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`pinterest-access-token-help-${channel.id}`}>
                                    {m.provider_pinterest_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`pinterest-access-token-error-${channel.id}`}
                                    message={issues.at('accessToken')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`pinterest-board-id-${channel.id}`}>
                                    {m.provider_pinterest_board_id()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`pinterest-board-id-${channel.id}`}
                                    type="text"
                                    autoComplete="off"
                                    value={boardId}
                                    onChange={event => {
                                        setBoardId(event.target.value)
                                        setError(null)
                                        issues.clear('boardId')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('boardId'),
                                        `pinterest-board-id-help-${channel.id}`,
                                        `pinterest-board-id-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`pinterest-board-id-help-${channel.id}`}>
                                    {m.provider_pinterest_board_id_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`pinterest-board-id-error-${channel.id}`}
                                    message={issues.at('boardId')}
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
                                    ? m.provider_reconnect_title({ provider: 'Pinterest' })
                                    : m.provider_pinterest_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
