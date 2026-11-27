import { isTelegramChannelId } from '@postdot/telegram'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Input } from '@postdot/ui/components/input'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { InfoCircleIcon } from '@solar-icons/react/linear/info-circle'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useState } from 'react'

import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import * as m from '@/paraglide/messages.js'

interface TelegramConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { botToken: string; chatReference: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function TelegramConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: TelegramConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [botToken, setBotToken] = useState('')
    const [targetChannelId, setTargetChannelId] = useState('')
    const { submitting, error, setError, run } = useConnectionAction()
    const [fieldErrors, setFieldErrors] = useState<{
        channel?: string
        token?: string
    }>({})

    function reset() {
        setBotToken('')
        setTargetChannelId('')
        setError(null)
        setFieldErrors({})
    }

    async function submit() {
        if (disabled || submitting) return
        const nextErrors = {
            channel:
                isTelegramChannelId(targetChannelId.trim()) ||
                /^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(targetChannelId.trim())
                    ? undefined
                    : m.provider_telegram_channel_invalid(),
            token:
                /^\d+:[A-Za-z0-9_-]+$/.test(botToken) && botToken.length <= 512
                    ? undefined
                    : m.provider_bot_token_required(),
        }
        setFieldErrors(nextErrors)
        if (nextErrors.channel || nextErrors.token) {
            setError(null)
            return
        }

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                botToken,
                chatReference: targetChannelId.trim(),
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
                    ? m.provider_reconnect_title({ provider: 'Telegram' })
                    : m.provider_connect_telegram()}
            </Button>
            <Dialog
                open={open}
                onOpenChange={nextOpen => {
                    if (submitting) return
                    setOpen(nextOpen)
                    if (!nextOpen) reset()
                }}>
                <DialogContent
                    aria-describedby={undefined}
                    className="max-h-[min(42rem,calc(100dvh-2rem))] w-[calc(100%-2rem)] max-w-sm overflow-hidden bg-background sm:max-w-sm">
                    <form
                        noValidate
                        className="flex min-h-0 flex-col gap-4"
                        onSubmit={event => {
                            event.preventDefault()
                            void submit()
                        }}
                        aria-busy={submitting}>
                        <DialogHeader className="shrink-0">
                            <DialogTitle>
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: channel.name })
                                    : m.provider_connect_title({ provider: channel.name })}
                            </DialogTitle>
                        </DialogHeader>
                        <div className="grid min-h-0 gap-4 overflow-y-auto">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`telegram-channel-${channel.id}`}>
                                    {m.provider_telegram_channel_id()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`telegram-channel-${channel.id}`}
                                    autoFocus
                                    value={targetChannelId}
                                    aria-invalid={fieldErrors.channel !== undefined}
                                    aria-describedby={
                                        fieldErrors.channel
                                            ? `telegram-channel-${channel.id}-error`
                                            : undefined
                                    }
                                    onChange={event => {
                                        setTargetChannelId(event.target.value)
                                        setError(null)
                                        setFieldErrors(current => ({
                                            ...current,
                                            channel: undefined,
                                        }))
                                    }}
                                    placeholder={m.provider_telegram_channel_placeholder()}
                                />
                                {fieldErrors.channel ? (
                                    <FieldError id={`telegram-channel-${channel.id}-error`}>
                                        {fieldErrors.channel}
                                    </FieldError>
                                ) : null}
                            </Field>
                            <Field className="gap-1.5">
                                <div className="flex items-center gap-1">
                                    <FieldLabel htmlFor={`telegram-token-${channel.id}`}>
                                        {m.provider_bot_token()}
                                    </FieldLabel>
                                    <Popover>
                                        <PopoverTrigger
                                            render={
                                                <IconButton
                                                    label={m.provider_telegram_token_help_label()}
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon-sm"
                                                />
                                            }>
                                            <InfoCircleIcon aria-hidden="true" />
                                        </PopoverTrigger>
                                        <PopoverContent
                                            className="max-w-[calc(100vw-2rem)] text-sm"
                                            side="top">
                                            {m.provider_telegram_token_help()}
                                        </PopoverContent>
                                    </Popover>
                                </div>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`telegram-token-${channel.id}`}
                                    type="password"
                                    autoComplete="off"
                                    value={botToken}
                                    aria-invalid={fieldErrors.token !== undefined}
                                    aria-describedby={
                                        fieldErrors.token
                                            ? `telegram-token-${channel.id}-error`
                                            : undefined
                                    }
                                    onChange={event => {
                                        setBotToken(event.target.value)
                                        setError(null)
                                        setFieldErrors(current => ({
                                            ...current,
                                            token: undefined,
                                        }))
                                    }}
                                />
                                {fieldErrors.token ? (
                                    <FieldError id={`telegram-token-${channel.id}-error`}>
                                        {fieldErrors.token}
                                    </FieldError>
                                ) : null}
                            </Field>
                            {error === null ? null : (
                                <p className="text-sm text-destructive" role="alert">
                                    {error}
                                </p>
                            )}
                        </div>
                        <DialogFooter className="shrink-0 bg-transparent">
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
                                    ? m.provider_reconnect_title({ provider: 'Telegram' })
                                    : m.provider_connect_telegram()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
