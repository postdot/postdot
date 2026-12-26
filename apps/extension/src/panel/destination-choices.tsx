import { Icon } from '@iconify/react'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Skeleton } from '@postdot/ui/components/skeleton'
import { cn } from '@postdot/ui/lib/utils'
import { channelIcons } from '@postdot/web/channel-logos'
import { CheckIcon } from '@solar-icons/react/linear/check'
import { GlobalIcon } from '@solar-icons/react/linear/global'

import type { Channel, Project } from '../api'
import { say } from '../words'

export function ProjectChoice({
    projects,
    value,
    disabled,
    onChange,
}: {
    readonly projects: readonly Project[]
    readonly value: string
    readonly disabled: boolean
    readonly onChange: (projectId: string) => void
}) {
    // One project is no choice: its name says where the post goes.
    if (projects.length < 2)
        return (
            <span className="min-w-0 truncate text-sm font-medium">
                <bdi>{projects[0]?.name}</bdi>
            </span>
        )
    return (
        <Select
            items={projects.map(({ id, name }) => ({ value: id, label: name }))}
            value={value}
            disabled={disabled}
            onValueChange={next => {
                if (next !== null) onChange(next)
            }}>
            <SelectTrigger
                size="sm"
                aria-label={say('project')}
                className="w-auto max-w-[70%] min-w-0 border-transparent bg-transparent px-2 font-medium shadow-none">
                <SelectValue className="block">
                    {() => (
                        <bdi className="block truncate">
                            {projects.find(({ id }) => id === value)?.name}
                        </bdi>
                    )}
                </SelectValue>
            </SelectTrigger>
            <SelectContent>
                {projects.map(({ id, name }) => (
                    <SelectItem key={id} value={id}>
                        <bdi>{name}</bdi>
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

export function ChannelLogo({ profileId }: { readonly profileId: string }) {
    const logo = Object.hasOwn(channelIcons, profileId)
        ? channelIcons[profileId as keyof typeof channelIcons]
        : undefined
    return (
        <span
            aria-hidden="true"
            className={cn(
                'flex size-7 shrink-0 items-center justify-center rounded-md',
                logo === undefined ? 'bg-surface-control' : 'bg-white'
            )}>
            {logo === undefined ? (
                <GlobalIcon className="size-4" />
            ) : (
                <Icon icon={logo} className="size-4" />
            )}
        </span>
    )
}

export function ChannelChoice({
    channels,
    chosen,
    disabled,
    onChange,
}: {
    /** Undefined while they load. */
    readonly channels: readonly Channel[] | undefined
    readonly chosen: readonly string[]
    readonly disabled: boolean
    readonly onChange: (channelIds: readonly string[]) => void
}) {
    return (
        <section aria-labelledby="channels">
            <h2 id="channels" className="text-sm font-medium">
                {say('channels')}
            </h2>
            {channels === undefined ? (
                <Skeleton className="mt-2 h-10 w-full" />
            ) : (
                <div className="mt-2 grid grid-cols-1 gap-0.5">
                    {channels.map(({ id, name, profileId }) => {
                        const checked = chosen.includes(id)
                        return (
                            <button
                                key={id}
                                type="button"
                                role="checkbox"
                                aria-checked={checked}
                                disabled={disabled}
                                className="flex items-center gap-2.5 rounded-md px-1.5 py-1.5 text-start text-sm transition-colors outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 aria-checked:bg-surface-selected"
                                onClick={() =>
                                    onChange(
                                        checked
                                            ? chosen.filter(item => item !== id)
                                            : [...chosen, id]
                                    )
                                }>
                                <ChannelLogo profileId={profileId} />
                                <span className="flex min-w-0 flex-1">
                                    <bdi className="truncate">{name}</bdi>
                                </span>
                                {checked ? (
                                    <CheckIcon aria-hidden="true" className="size-4 shrink-0" />
                                ) : null}
                            </button>
                        )
                    })}
                </div>
            )}
            {channels === undefined || chosen.length > 0 ? null : (
                <p className="mt-2 text-xs text-muted-foreground">
                    {say(channels.length === 0 ? 'channels_none' : 'channels_idea')}
                </p>
            )}
        </section>
    )
}
