import { normalizeAssistantAllowedDomains, type AssistantBrowserAutonomyMode } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { Textarea } from '@postdot/ui/components/textarea'
import { BotIcon } from '@solar-icons/react/linear/bot'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { ShieldCheckIcon } from '@solar-icons/react/linear/shield-check'
import { useQuery } from '@tanstack/react-query'
import { useId, useRef, useState } from 'react'

import { api, formatApiError, type Channel } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

export function ChannelAssistantInstruction({
    channel,
    projectId,
    onClose,
}: {
    channel: Channel
    projectId: string
    onClose: () => void
}) {
    const query = useQuery({
        queryKey: ['channel-assistant-instruction', projectId, channel.id],
        queryFn: () => api.getChannelAssistantInstruction(projectId, channel.id),
        staleTime: 0,
    })
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{channel.name}</DialogTitle>
                    <DialogDescription>{m.assistant_due_description()}</DialogDescription>
                </DialogHeader>
                {query.isPending ? <p role="status">{m.common_loading()}</p> : null}
                {query.isError ? <p role="alert">{formatApiError(query.error)}</p> : null}
                {query.data ? (
                    <InstructionForm
                        settings={query.data.settings}
                        onSave={async settings => {
                            await api.setChannelAssistantInstruction(
                                projectId,
                                channel.id,
                                settings
                            )
                            await query.refetch()
                            onClose()
                        }}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}

type Settings = {
    instruction: string
    browserProfile: string
    autonomyMode: AssistantBrowserAutonomyMode
    allowedDomains: string[]
}

function parseDomainText(raw: string): string[] {
    return raw
        .split(/[\n,]+/)
        .map(entry => entry.trim())
        .filter(Boolean)
}

function InstructionForm({
    settings,
    onSave,
}: {
    settings: Settings | null
    onSave: (settings: Settings | null) => Promise<void>
}) {
    const [instruction, setInstruction] = useState(settings?.instruction ?? '')
    const [browserProfile, setBrowserProfile] = useState(settings?.browserProfile ?? 'default')
    const [autonomyMode, setAutonomyMode] = useState<AssistantBrowserAutonomyMode>(
        settings?.autonomyMode ?? 'confirm'
    )
    const [allowedDomainsText, setAllowedDomainsText] = useState(
        (settings?.allowedDomains ?? []).join('\n')
    )
    const [domainError, setDomainError] = useState<string>()
    const optionRefs = useRef<(HTMLButtonElement | null)[]>([])
    const [pending, setPending] = useState(false)
    const [error, setError] = useState<string>()
    const instructionId = useId()
    const browserId = useId()
    const autonomyLabelId = useId()
    const domainsId = useId()
    const autonomyOptions = [
        {
            value: 'confirm' as const,
            icon: ShieldCheckIcon,
            title: m.assistant_due_autonomy_confirm(),
            description: m.assistant_due_autonomy_confirm_description(),
        },
        {
            value: 'autonomous' as const,
            icon: BotIcon,
            title: m.assistant_due_autonomy_autonomous(),
            description: m.assistant_due_autonomy_autonomous_description(),
        },
    ] as const

    return (
        <form
            className="grid gap-4"
            onSubmit={async event => {
                event.preventDefault()
                setDomainError(undefined)
                setError(undefined)
                const trimmed = instruction.trim()
                if (!trimmed) {
                    setPending(true)
                    try {
                        await onSave(null)
                    } catch (saveError) {
                        setError(formatApiError(saveError))
                    } finally {
                        setPending(false)
                    }
                    return
                }
                const parsedDomains =
                    autonomyMode === 'autonomous'
                        ? normalizeAssistantAllowedDomains(parseDomainText(allowedDomainsText))
                        : { ok: true as const, domains: [] as string[] }
                if (!parsedDomains.ok) {
                    setDomainError(parsedDomains.message)
                    return
                }
                setPending(true)
                try {
                    await onSave({
                        instruction: trimmed,
                        browserProfile,
                        autonomyMode,
                        allowedDomains: parsedDomains.domains,
                    })
                } catch (saveError) {
                    setError(formatApiError(saveError))
                } finally {
                    setPending(false)
                }
            }}>
            <div className="grid gap-2">
                <Label htmlFor={instructionId}>{m.assistant_due_action()}</Label>
                <Textarea
                    id={instructionId}
                    value={instruction}
                    maxLength={4000}
                    disabled={pending}
                    placeholder={m.assistant_due_example()}
                    onChange={event => setInstruction(event.target.value)}
                />
            </div>
            <div className="grid gap-2">
                <Label htmlFor={browserId}>{m.assistant_browser_session()}</Label>
                <Input
                    id={browserId}
                    value={browserProfile}
                    disabled={pending}
                    pattern="[a-z0-9][a-z0-9\-]{0,39}"
                    required
                    onChange={event => setBrowserProfile(event.target.value)}
                />
            </div>
            <div className="grid gap-2">
                <span id={autonomyLabelId} className="text-sm font-medium text-foreground">
                    {m.assistant_due_autonomy_label()}
                </span>
                <div role="radiogroup" aria-labelledby={autonomyLabelId} className="grid gap-1.5">
                    {autonomyOptions.map((option, index) => {
                        const Icon = option.icon
                        const selected = autonomyMode === option.value
                        const selectOption = (targetIndex: number) => {
                            setAutonomyMode(autonomyOptions[targetIndex]!.value)
                            setDomainError(undefined)
                            optionRefs.current[targetIndex]?.focus()
                        }
                        return (
                            <button
                                key={option.value}
                                ref={element => {
                                    optionRefs.current[index] = element
                                }}
                                type="button"
                                role="radio"
                                aria-checked={selected}
                                tabIndex={selected ? 0 : -1}
                                disabled={pending}
                                onClick={() => {
                                    setAutonomyMode(option.value)
                                    setDomainError(undefined)
                                }}
                                onKeyDown={event => {
                                    if (pending) return
                                    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                                        event.preventDefault()
                                        selectOption((index + 1) % autonomyOptions.length)
                                    } else if (
                                        event.key === 'ArrowUp' ||
                                        event.key === 'ArrowLeft'
                                    ) {
                                        event.preventDefault()
                                        selectOption(
                                            (index - 1 + autonomyOptions.length) %
                                                autonomyOptions.length
                                        )
                                    } else if (event.key === 'Home') {
                                        event.preventDefault()
                                        selectOption(0)
                                    } else if (event.key === 'End') {
                                        event.preventDefault()
                                        selectOption(autonomyOptions.length - 1)
                                    }
                                }}
                                className={[
                                    'flex items-start gap-3 rounded-sm px-3 py-2.5 text-start transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring',
                                    selected
                                        ? 'bg-surface-selected text-foreground ring-1 ring-inset ring-border'
                                        : 'bg-surface-inset/70 text-foreground/85 hover:bg-surface-hover/60',
                                ].join(' ')}>
                                <Icon
                                    className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                                    aria-hidden="true"
                                />
                                <span className="grid min-w-0 gap-0.5">
                                    <span className="text-sm font-medium">{option.title}</span>
                                    <span className="text-xs text-muted-foreground">
                                        {option.description}
                                    </span>
                                </span>
                                {selected ? (
                                    <CheckIcon
                                        className="ms-auto mt-0.5 size-4 shrink-0 text-foreground"
                                        aria-hidden="true"
                                    />
                                ) : null}
                            </button>
                        )
                    })}
                </div>
            </div>
            {autonomyMode === 'autonomous' ? (
                <div className="grid gap-2 rounded-sm bg-surface-inset/60 p-3">
                    <div className="flex items-center gap-2">
                        <GlobalIcon
                            className="size-4 shrink-0 text-muted-foreground"
                            aria-hidden="true"
                        />
                        <Label htmlFor={domainsId}>{m.assistant_due_allowed_domains()}</Label>
                    </div>
                    <Textarea
                        dir="ltr"
                        id={domainsId}
                        value={allowedDomainsText}
                        rows={3}
                        disabled={pending}
                        placeholder="blog.example.com"
                        aria-invalid={domainError ? true : undefined}
                        onChange={event => {
                            setAllowedDomainsText(event.target.value)
                            if (domainError) setDomainError(undefined)
                        }}
                    />
                    <p className="text-xs text-muted-foreground">
                        {m.assistant_due_allowed_domains_hint()}
                    </p>
                    {domainError ? (
                        <p role="alert" className="text-xs text-destructive-foreground">
                            {domainError}
                        </p>
                    ) : null}
                </div>
            ) : null}
            {error ? (
                <p role="alert" className="text-sm text-destructive-foreground">
                    {error}
                </p>
            ) : null}
            <DialogFooter>
                <Button type="submit" disabled={pending}>
                    {m.common_save()}
                </Button>
            </DialogFooter>
        </form>
    )
}
