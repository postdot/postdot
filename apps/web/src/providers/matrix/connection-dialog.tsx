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

interface MatrixConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { homeserverUrl: string; roomId: string; accessToken: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

function isMatrixRoomId(value: string): boolean {
    const separator = value.indexOf(':')
    return (
        value.startsWith('!') &&
        value.length > 1 &&
        (separator === -1 || (separator > 1 && separator < value.length - 1)) &&
        !/\s/u.test(value)
    )
}

export function MatrixConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: MatrixConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [homeserverUrl, setHomeserverUrl] = useState('')
    const [roomId, setRoomId] = useState('')
    const [accessToken, setAccessToken] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'homeserver' | 'room' | 'accessToken'>()

    function reset() {
        setHomeserverUrl('')
        setRoomId('')
        setAccessToken('')
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedHomeserverUrl = homeserverUrl.trim()
        const normalizedRoomId = roomId.trim()
        const normalizedToken = accessToken.trim()
        if (
            issues.report({
                accessToken:
                    normalizedToken.length === 0 || /\s/u.test(normalizedToken)
                        ? m.provider_matrix_access_token_required()
                        : undefined,
                homeserver:
                    normalizedHomeserverUrl.length === 0
                        ? m.provider_matrix_homeserver_url_required()
                        : undefined,
                room: isMatrixRoomId(normalizedRoomId)
                    ? undefined
                    : m.provider_matrix_room_invalid(),
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                homeserverUrl: normalizedHomeserverUrl,
                roomId: normalizedRoomId,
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
                    ? m.provider_reconnect_title({ provider: 'Matrix' })
                    : m.provider_matrix_connect_label()}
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
                            <DialogDescription>{m.provider_matrix_description()}</DialogDescription>
                            <SetupGuideLink provider="matrix" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`matrix-homeserver-${channel.id}`}>
                                    {m.provider_matrix_homeserver_url()}
                                </FieldLabel>
                                <Input
                                    dir="ltr"
                                    disabled={disabled || submitting}
                                    id={`matrix-homeserver-${channel.id}`}
                                    autoFocus
                                    type="url"
                                    autoComplete="off"
                                    placeholder="https://matrix.org"
                                    value={homeserverUrl}
                                    onChange={event => {
                                        setHomeserverUrl(event.target.value)
                                        setError(null)
                                        issues.clear('homeserver')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('homeserver'),
                                        `matrix-homeserver-help-${channel.id}`,
                                        `matrix-homeserver-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`matrix-homeserver-help-${channel.id}`}>
                                    {m.provider_matrix_homeserver_url_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`matrix-homeserver-error-${channel.id}`}
                                    message={issues.at('homeserver')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`matrix-room-${channel.id}`}>
                                    {m.provider_matrix_room_id()}
                                </FieldLabel>
                                <Input
                                    dir="ltr"
                                    disabled={disabled || submitting}
                                    id={`matrix-room-${channel.id}`}
                                    autoComplete="off"
                                    value={roomId}
                                    onChange={event => {
                                        setRoomId(event.target.value)
                                        setError(null)
                                        issues.clear('room')
                                    }}
                                    placeholder={m.provider_matrix_room_placeholder()}
                                    {...connectionFieldLink(
                                        issues.at('room'),
                                        `matrix-room-help-${channel.id}`,
                                        `matrix-room-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`matrix-room-help-${channel.id}`}>
                                    {m.provider_matrix_room_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`matrix-room-error-${channel.id}`}
                                    message={issues.at('room')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`matrix-access-token-${channel.id}`}>
                                    {m.provider_matrix_access_token()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`matrix-access-token-${channel.id}`}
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
                                        `matrix-access-token-help-${channel.id}`,
                                        `matrix-access-token-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`matrix-access-token-help-${channel.id}`}>
                                    {m.provider_matrix_access_token_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`matrix-access-token-error-${channel.id}`}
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
                                    ? m.provider_reconnect_title({ provider: 'Matrix' })
                                    : m.provider_matrix_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
