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
import { Textarea } from '@postdot/ui/components/textarea'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useState } from 'react'

import { SetupGuideLink } from '@/components/setup-guide-link'
import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import { useConnectionIssues } from '@/lib/use-connection-issues'
import * as m from '@/paraglide/messages.js'
import { ConnectionFieldError, connectionFieldLink } from '@/providers/connection-field'

/**
 * The relays Nostr guides recommend first, so a new channel publishes without
 * researching relay hosts. They mirror `NOSTR_DEFAULT_RELAY_URLS` in
 * `packages/nostr`, kept here so Studio does not ship signing code.
 */
const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net']

interface NostrConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onConnect: (
        channelId: string,
        input: { privateKey: string; relays: string[] }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function NostrConnectionDialog({
    channel,
    disabled,
    onConnect,
    reconnect = false,
}: NostrConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [privateKey, setPrivateKey] = useState('')
    const [relays, setRelays] = useState(DEFAULT_RELAYS.join('\n'))
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'privateKey' | 'relays'>()

    function reset() {
        setPrivateKey('')
        setRelays(DEFAULT_RELAYS.join('\n'))
        setError(null)
        issues.reset()
    }

    async function submit() {
        if (disabled || submitting) return
        const normalizedKey = privateKey.trim()
        const normalizedRelays = relays
            .split(/\r?\n/u)
            .map(line => line.trim())
            .filter(line => line.length > 0)
        if (
            issues.report({
                privateKey:
                    normalizedKey.length === 0 || /\s/u.test(normalizedKey)
                        ? m.provider_nostr_private_key_required()
                        : undefined,
                relays:
                    normalizedRelays.length === 0
                        ? m.provider_nostr_relays_required()
                        : normalizedRelays.length > 10 ||
                            normalizedRelays.some(relay => !/^wss:\/\/[^\s/]+$/u.test(relay))
                          ? m.provider_nostr_relays_invalid()
                          : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, { privateKey: normalizedKey, relays: normalizedRelays })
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
                    ? m.provider_reconnect_title({ provider: 'Nostr' })
                    : m.provider_nostr_connect_label()}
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
                            <DialogDescription>{m.provider_nostr_description()}</DialogDescription>
                            <SetupGuideLink provider="nostr" />
                        </DialogHeader>
                        <div className="grid gap-4">
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`nostr-private-key-${channel.id}`}>
                                    {m.provider_nostr_private_key()}
                                </FieldLabel>
                                <Input
                                    disabled={disabled || submitting}
                                    id={`nostr-private-key-${channel.id}`}
                                    autoFocus
                                    type="password"
                                    autoComplete="off"
                                    spellCheck={false}
                                    placeholder="nsec1…"
                                    value={privateKey}
                                    onChange={event => {
                                        setPrivateKey(event.target.value)
                                        setError(null)
                                        issues.clear('privateKey')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('privateKey'),
                                        `nostr-private-key-help-${channel.id}`,
                                        `nostr-private-key-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`nostr-private-key-help-${channel.id}`}>
                                    {m.provider_nostr_private_key_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`nostr-private-key-error-${channel.id}`}
                                    message={issues.at('privateKey')}
                                />
                            </Field>
                            <Field className="gap-1.5">
                                <FieldLabel htmlFor={`nostr-relays-${channel.id}`}>
                                    {m.provider_nostr_relays_label()}
                                </FieldLabel>
                                <Textarea
                                    disabled={disabled || submitting}
                                    id={`nostr-relays-${channel.id}`}
                                    className="min-h-24 font-mono text-xs"
                                    autoComplete="off"
                                    spellCheck={false}
                                    value={relays}
                                    onChange={event => {
                                        setRelays(event.target.value)
                                        setError(null)
                                        issues.clear('relays')
                                    }}
                                    {...connectionFieldLink(
                                        issues.at('relays'),
                                        `nostr-relays-help-${channel.id}`,
                                        `nostr-relays-error-${channel.id}`
                                    )}
                                />
                                <FieldDescription id={`nostr-relays-help-${channel.id}`}>
                                    {m.provider_nostr_relays_help()}
                                </FieldDescription>
                                <ConnectionFieldError
                                    id={`nostr-relays-error-${channel.id}`}
                                    message={issues.at('relays')}
                                />
                            </Field>
                        </div>
                        {error === null ? null : (
                            <p className="text-sm text-destructive" role="alert">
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
                                    ? m.provider_reconnect_title({ provider: 'Nostr' })
                                    : m.provider_nostr_connect_label()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
