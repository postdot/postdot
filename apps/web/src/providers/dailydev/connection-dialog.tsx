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
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { LinkIcon } from '@solar-icons/react/linear/link'
import { useState } from 'react'

import { formatApiError, type Channel } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import { useConnectionAction } from '@/lib/use-connection-action'
import { useConnectionIssues } from '@/lib/use-connection-issues'
import * as m from '@/paraglide/messages.js'
import { ConnectionFieldError, connectionFieldLink } from '@/providers/connection-field'

const ownAccount = '__account__'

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
    const [squadId, setSquadId] = useState(ownAccount)
    const [squads, setSquads] = useState<readonly SquadOption[]>([])
    const [loadingSquads, setLoadingSquads] = useState(false)
    const { submitting, error, setError, run } = useConnectionAction()
    const issues = useConnectionIssues<'apiKey'>()

    function reset() {
        setApiKey('')
        setSquadId(ownAccount)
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
            setError(formatApiError(err))
        } finally {
            setLoadingSquads(false)
        }
    }

    async function submit() {
        if (disabled || submitting) return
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
        const connected = await run(() =>
            onConnect(channel.id, {
                apiKey: normalized,
                ...(squadId === ownAccount ? {} : { squadId }),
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
                    : m.provider_dailydev_connect_action()}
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
                                    // Another token has its own squads.
                                    setSquadId(ownAccount)
                                    setSquads([])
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
                        {/* A reconnection keeps the squad or the account of the channel. */}
                        {reconnect ? null : (
                            <Field className="gap-1.5">
                                <div className="flex items-center justify-between gap-2">
                                    <FieldLabel htmlFor={`dailydev-squad-${channel.id}`}>
                                        {m.provider_dailydev_squad_label()}
                                    </FieldLabel>
                                    <Button
                                        type="button"
                                        size="xs"
                                        variant="ghost"
                                        disabled={disabled || submitting || loadingSquads}
                                        onClick={() => void loadSquads()}>
                                        {m.provider_dailydev_load_squads_action()}
                                    </Button>
                                </div>
                                <Select
                                    items={{
                                        [ownAccount]: m.provider_dailydev_profile_option(),
                                        ...Object.fromEntries(
                                            squads.map(squad => [squad.id, squad.name])
                                        ),
                                    }}
                                    value={squadId}
                                    onValueChange={value => {
                                        setSquadId(value ?? ownAccount)
                                        setError(null)
                                    }}>
                                    <SelectTrigger
                                        className="w-full"
                                        disabled={disabled || submitting || squads.length === 0}
                                        id={`dailydev-squad-${channel.id}`}>
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={ownAccount}>
                                            {m.provider_dailydev_profile_option()}
                                        </SelectItem>
                                        {squads.map(squad => (
                                            <SelectItem
                                                key={squad.id}
                                                value={squad.id}
                                                disabled={squad.apiPosting === false}>
                                                {squad.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                                <FieldDescription>
                                    {m.provider_dailydev_squad_help()}
                                </FieldDescription>
                            </Field>
                        )}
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
                                    : m.provider_dailydev_connect_action()}
                            </Button>
                        </DialogFooter>
                    </form>
                </DialogContent>
            </Dialog>
        </>
    )
}
