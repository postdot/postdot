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
import * as m from '@/paraglide/messages.js'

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

    function reset() {
        setHomeserverUrl('')
        setRoomId('')
        setAccessToken('')
        setError(null)
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedHomeserverUrl = homeserverUrl.trim()
        if (normalizedHomeserverUrl.length === 0) {
            setError(m.provider_matrix_homeserver_url_required())
            return
        }
        const normalizedRoomId = roomId.trim()
        if (!isMatrixRoomId(normalizedRoomId)) {
            setError(m.provider_matrix_room_invalid())
            return
        }
        const normalizedToken = accessToken.trim()
        if (normalizedToken.length === 0 || /\s/u.test(normalizedToken)) {
            setError(m.provider_matrix_access_token_required())
            return
        }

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
                <DialogContent className="max-h-[min(42rem,calc(100dvh-2rem))] w-[calc(100%-2rem)] max-w-sm overflow-x-hidden overflow-y-auto bg-background sm:max-w-sm">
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
                                    }}
                                    aria-describedby={`matrix-homeserver-help-${channel.id}`}
                                />
                                <FieldDescription id={`matrix-homeserver-help-${channel.id}`}>
                                    {m.provider_matrix_homeserver_url_help()}
                                </FieldDescription>
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`matrix-room-${channel.id}`}>
                                    {m.provider_matrix_room_id()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`matrix-room-${channel.id}`}
                                    autoComplete="off"
                                    value={roomId}
                                    onChange={event => {
                                        setRoomId(event.target.value)
                                        setError(null)
                                    }}
                                    placeholder={m.provider_matrix_room_placeholder()}
                                    aria-describedby={`matrix-room-help-${channel.id}`}
                                />
                                <FieldDescription id={`matrix-room-help-${channel.id}`}>
                                    {m.provider_matrix_room_help()}
                                </FieldDescription>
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
                                    }}
                                    aria-describedby={`matrix-access-token-help-${channel.id}`}
                                />
                                <FieldDescription id={`matrix-access-token-help-${channel.id}`}>
                                    {m.provider_matrix_access_token_help()}
                                </FieldDescription>
                            </Field>
                            {error === null ? null : (
                                <p className="text-sm text-destructive" role="alert">
                                    {error}
                                </p>
                            )}
                        </div>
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
