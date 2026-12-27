import {
    isStudioAssistant,
    summarizeAutonomy,
    type ActedThrough,
    type AgentAutonomy,
    type AutonomySummary,
} from '@postdot/core'
import { Switch } from '@postdot/ui/components/switch'
import { useId, type ReactNode } from 'react'

import * as m from '@/paraglide/messages.js'

function autonomyLabel(autonomy: AutonomySummary['autonomy']): string {
    switch (autonomy) {
        case 'read':
            return m.agent_autonomy_read_label()
        case 'other':
            return m.api_keys_action_access_selected()
        case 'drafts':
            return m.agent_autonomy_drafts_label()
        case 'asks':
            return m.agent_autonomy_asks_label()
        case 'full':
            return m.agent_autonomy_full_label()
    }
}

/** What a key or a connection amounts to, in the words it was chosen with. */
export function rightsLabel(rights: 'all' | readonly string[]): string {
    const { administration, autonomy } = summarizeAutonomy(rights)
    return [
        autonomyLabel(autonomy),
        ...(administration ? [m.agent_administration_label()] : []),
    ].join(' + ')
}

function autonomyDescription(autonomy: AgentAutonomy): string {
    switch (autonomy) {
        case 'drafts':
            return m.agent_autonomy_drafts_description()
        case 'asks':
            return m.agent_autonomy_asks_description()
        case 'full':
            return m.agent_autonomy_full_description()
    }
}

/** A person as history names them: alone, or with the agent that acted for them. */
export function actedByLabel(person: string, via: ActedThrough | null | undefined): string {
    if (via == null) return person
    const agent = isStudioAssistant(via) ? m.assistant_title() : via.name
    return m.activity_agent_for_person_label({ agent, person })
}

function ChoiceRow({
    checked,
    description,
    disabled,
    label,
    name,
    onSelect,
}: {
    readonly checked: boolean
    readonly description?: string
    readonly disabled: boolean
    readonly label: string
    readonly name: string
    readonly onSelect: () => void
}) {
    return (
        <label
            className={`flex cursor-pointer items-start gap-3 rounded-md px-3 py-2.5 text-sm transition-colors focus-within:ring-3 focus-within:ring-ring/50 ${checked ? 'bg-secondary' : 'bg-surface-control hover:bg-muted'}`}>
            <input
                checked={checked}
                className="mt-0.5 size-4 shrink-0 accent-primary"
                disabled={disabled}
                name={name}
                onChange={onSelect}
                type="radio"
            />
            <span className="min-w-0">
                <span className="block font-medium">{label}</span>
                {description === undefined ? null : (
                    <span className="block text-muted-foreground">{description}</span>
                )}
            </span>
        </label>
    )
}

/** How far an agent goes on its own: the same question wherever a key or a connection is made. */
export function AgentAutonomyChoice<Extra extends string = never>({
    children,
    disabled = false,
    extra,
    onChange,
    value,
}: {
    readonly children?: ReactNode
    readonly disabled?: boolean
    /** One more answer, for a page that can also list actions one by one. */
    readonly extra?: { readonly value: Extra; readonly label: string }
    readonly onChange: (value: AgentAutonomy | NoInfer<Extra>) => void
    readonly value: AgentAutonomy | NoInfer<Extra>
}) {
    const name = useId()
    return (
        <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">{m.agent_autonomy_label()}</legend>
            {(['drafts', 'asks', 'full'] as const).map(autonomy => (
                <ChoiceRow
                    key={autonomy}
                    checked={value === autonomy}
                    description={autonomyDescription(autonomy)}
                    disabled={disabled}
                    label={autonomyLabel(autonomy)}
                    name={name}
                    onSelect={() => onChange(autonomy)}
                />
            ))}
            {extra === undefined ? null : (
                <ChoiceRow
                    checked={value === extra.value}
                    disabled={disabled}
                    label={extra.label}
                    name={name}
                    onSelect={() => onChange(extra.value)}
                />
            )}
            {children}
        </fieldset>
    )
}

/** Never comes along with a level: people, keys and the installation are a choice of their own. */
export function AdministrationSwitch({
    checked,
    disabled = false,
    onChange,
}: {
    readonly checked: boolean
    readonly disabled?: boolean
    readonly onChange: (checked: boolean) => void
}) {
    return (
        <label className="flex cursor-pointer items-start justify-between gap-4 px-3 py-2 text-sm">
            <span className="min-w-0">
                <span className="block font-medium">{m.agent_administration_label()}</span>
                <span className="block text-muted-foreground">
                    {m.agent_administration_description()}
                </span>
            </span>
            <Switch
                aria-label={m.agent_administration_label()}
                checked={checked}
                className="mt-0.5 shrink-0"
                disabled={disabled}
                onCheckedChange={onChange}
            />
        </label>
    )
}
