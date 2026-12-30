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

import type { Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import { useConnectionIssues } from '@/lib/use-connection-issues'
import * as m from '@/paraglide/messages.js'
import { ConnectionFieldError, connectionFieldLink } from '@/providers/connection-field'

interface SquadOption {
    readonly id: string
    readonly name: string
    readonly handle: string | null
    readonly apiPosting: boolean | null
}

interface DailydevConnectionDialogProps {
    readonly channel: Channel
    readonly disabled: boolean
    readonly onLoadSquads: (channelId: string, apiKey: string) => Promise<readonly SquadOption[]>
    readonly onConnect: (
        channelId: string,
        input: { readonly apiKey: string; readonly squadId?: string }
    ) => Promise<boolean>
    readonly reconnect?: boolean
}

export function DailydevConnectionDialog({
    channel,
    disabled,
    onLoadSquads,
    onConnect,
    reconnect = false,
}: DailydevConnectionDialogProps) {
    useLanguage()
    const [open, setOpen] = useState(false)
    const [apiKey, setApiKey] = useState('')
    const [squadId, setSquadId] = useState('')
    const [squads, setSquads] = useState<readonly SquadOption[]>([])
    const [loadingSquads, setLoadingSquads] = useState(false)
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'apiKey'>()

    function reset() {
        setApiKey('')
        setSquadId('')
        setSquads([])
        setError(null)
        issues.reset()
    }

    async function loadSquads() {
        if (disabled || submitting || loadingSquads) return
        const normalized = apiKey.trim()
        if (
            issues.report({
                apiKey:
                    normalized.length === 0 || /\s/.test(normalized)
                        ? m.provider_dailydev_api_key_required()
                        : undefined,
            })
        )
            return

        setError(null)
        setLoadingSquads(true)
        try {
            const found = await onLoadSquads(channel.id, normalized)
            setSquads(found)
        } catch (err) {
            setError(err instanceof Error ? err.message : m.provider_dailydev_api_key_required())
        } finally {
            setLoadingSquads(false)
        }
    }

    async function submit() {
        if (disabled || submitting) return
        const normalized = apiKey.trim()
        const normalizedSquad = squadId.trim()
        if (
            issues.report({
                apiKey:
                    normalized.length === 0 || /\s/.test(normalized)
                        ? m.provider_dailydev_api_key_required()
                        : undefined,
            })
        )
            return

        setError(null)
        const connected = await run(() =>
            onConnect(channel.id, {
                apiKey: normalized,
                ...(normalizedSquad.length === 0 ? {} : { squadId: normalizedSquad }),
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
                    ? m.provider_reconnect_title({ provider: 'daily.dev' })
                    : m.provider_connect_dailydev()}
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
                        aria-busy={submitting || loadingSquads}>
                        <DialogHeader>
                            <DialogTitle>
                                {reconnect
                                    ? m.provider_reconnect_title({ provider: channel.name })
                                    : m.provider_connect_title({ provider: channel.name })}
                            </DialogTitle>
                            <DialogDescription>
                                {m.provider_dailydev_description()}
                            </DialogDescription>
                        </DialogHeader>
                        <Field className="gap-1.5">
                            <FieldLabel htmlFor={`dailydev-api-key-${channel.id}`}>
                                {m.provider_dailydev_api_key()}
                            </FieldLabel>
                            <Input
                                disabled={disabled || submitting}
                                id={`dailydev-api-key-${channel.id}`}
                                autoFocus
                                type="password"
                                autoComplete="off"
                                value={apiKey}
                                onChange={event => {
                                    setApiKey(event.target.value)
                                    setError(null)
                                    issues.clear('apiKey')
                                }}
                                {...connectionFieldLink(
                                    issues.at('apiKey'),
                                    `dailydev-api-key-help-${channel.id}`,
                                    `dailydev-api-key-error-${channel.id}`
                                )}
                            />
                            <FieldDescription id={`dailydev-api-key-help-${channel.id}`}>
                                {m.provider_dailydev_api_key_help()}
                            </FieldDescription>
                            <ConnectionFieldError
                                id={`dailydev-api-key-error-${channel.id}`}
                                message={issues.at('apiKey')}
                            />
                        </Field>
                        <Field className="gap-1.5">
                            <div className="flex items-center justify-between gap-2">
                                <FieldLabel htmlFor={`dailydev-squad-${channel.id}`}>
                                    {m.provider_dailydev_squad()}
                                </FieldLabel>
                                <Button
                                    type="button"
                                    size="xs"
                                    variant="ghost"
                                    disabled={disabled || submitting || loadingSquads}
                                    onClick={() => void loadSquads()}>
                                    {m.provider_dailydev_load_squads()}
                                </Button>
                            </div>
                            {squads.length > 0 ? (
                                <select
                                    id={`dailydev-squad-${channel.id}`}
                                    disabled={disabled || submitting}
                                    value={squadId}
                                    onChange={event => {
                                        setSquadId(event.target.value)
                                        setError(null)
                                    }}
                                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm">
                                    <option value="">{m.provider_dailydev_profile_option()}</option>
                                    {squads.map(squad => (
                                        <option
                                            key={squad.id}
                                            value={squad.id}
                                            disabled={squad.apiPosting === false}>
                                            {squad.name}
                                            {squad.handle ? ` (@${squad.handle})` : ''}
                                        </option>
                                    ))}
                                </select>
                            ) : (
                                <Input
                                    disabled={disabled || submitting}
                                    id={`dailydev-squad-${channel.id}`}
                                    autoComplete="off"
                                    value={squadId}
                                    onChange={event => {
                                        setSquadId(event.target.value)
                                        setError(null)
                                    }}
                                />
                            )}
                            <FieldDescription>{m.provider_dailydev_squad_help()}</FieldDescription>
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
                                    ? m.provider_reconnect_title({ provider: 'daily.dev' })
                                    : m.provider_connect_dailydev()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
