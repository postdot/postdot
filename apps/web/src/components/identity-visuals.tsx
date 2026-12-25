import { Icon } from '@iconify/react'
import { Avatar, AvatarFallback, AvatarImage } from '@postdot/ui/components/avatar'
import { cn } from '@postdot/ui/lib/utils'
import { GlobalIcon } from '@solar-icons/react/linear/global'
import { PlugIcon } from '@solar-icons/react/linear/plug'
import { useEffect, useState, type HTMLAttributes } from 'react'

import { createDiceBearImage } from '@/components/dicebear-avatar'
import type { Channel } from '@/lib/api'
import { useChannelVariant, useChannelImage } from '@/lib/channel-identity-context'
import { channelIcons } from '@/providers/identity-logos'

type ChannelIdentity = Pick<Channel, 'id' | 'name' | 'profileId' | 'imageUrl'>
type ChannelAvatarSize = '2xs' | 'xs' | 'sm' | 'md' | 'lg'

export function ResourceAvatar({
    imageUrl,
    kind,
    name,
    seed = name,
    size = 'sm',
    tone = 'identity',
}: {
    readonly imageUrl?: string | null
    readonly kind: 'workspace' | 'project'
    readonly name: string
    readonly seed?: string
    readonly size?: 'sm' | 'lg'
    /** `quiet` is a plain initial mark for chrome outside a list, such as the header scope. */
    readonly tone?: MonogramTone
}) {
    return (
        <MonogramAvatar
            data-resource-avatar="true"
            data-resource-kind={kind}
            className={cn(
                size === 'lg' ? 'size-10 text-sm' : 'size-6 text-[10px]',
                kind === 'workspace' ? 'rounded-full' : 'rounded-md'
            )}
            imageUrl={imageUrl}
            name={name}
            seed={`${kind}:${seed}`}
            tone={tone}
        />
    )
}

/** A workspace client's mark: its initials on its chosen hue, or the derived one. */
export function ClientAvatar({
    color,
    name,
    seed,
    size = 'sm',
}: {
    readonly color?: number | null
    readonly name: string
    readonly seed: string
    readonly size?: 'sm' | 'lg'
}) {
    return (
        <MonogramAvatar
            data-client-avatar="true"
            className={cn(size === 'lg' ? 'size-10 text-sm' : 'size-6 text-[10px]', 'rounded-full')}
            colorHue={color}
            name={name}
            seed={`client:${seed}`}
        />
    )
}

/**
 * Identity that helps tell objects apart: an uploaded image when there is one,
 * otherwise the object's initials on a colour derived from its identity.
 */
type MonogramTone = 'identity' | 'quiet'

export function MonogramAvatar({
    className,
    colorHue,
    imageUrl,
    name,
    seed = name,
    tone = 'identity',
    ...props
}: {
    readonly className?: string
    /** An explicit palette hue; null or omitted derives it from the seed. */
    readonly colorHue?: number | null
    readonly imageUrl?: string | null
    readonly name: string
    readonly seed?: string
    readonly tone?: MonogramTone
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) {
    const hue = colorHue ?? identityHue(seed)
    const initials = imageUrl ? undefined : identityInitials(name)
    const quiet = tone === 'quiet' && !imageUrl
    return (
        <span
            aria-hidden="true"
            data-initials={initials}
            className={cn(
                'inline-flex shrink-0 items-center justify-center overflow-hidden font-semibold leading-none tracking-tight select-none',
                imageUrl
                    ? 'bg-white dark:bg-neutral-200'
                    : quiet
                      ? 'bg-foreground/10 text-foreground before:content-[attr(data-initials)]'
                      : 'text-white before:content-[attr(data-initials)]',
                className
            )}
            style={
                imageUrl || quiet
                    ? undefined
                    : {
                          backgroundImage: `linear-gradient(135deg, oklch(0.64 0.13 ${hue}), oklch(0.5 0.14 ${(hue + 35) % 360}))`,
                      }
            }
            {...props}>
            {imageUrl ? <img alt="" className="size-full object-contain" src={imageUrl} /> : null}
        </span>
    )
}

/**
 * "Spring launch" → "SL", "Newsroom" → "N", "X.com (@postdot)" → "XP". Only letters and digits
 * count, so punctuation never becomes an initial (GH #146).
 */
export function identityInitials(name: string): string {
    const words = name
        .trim()
        .split(/\s+/)
        .map(word => Array.from(word).find(character => /[\p{L}\p{N}]/u.test(character)))
        .filter((initial): initial is string => initial !== undefined)
    return words.slice(0, 2).join('').toLocaleUpperCase() || '·'
}

function identityHue(seed: string): number {
    let hash = 2166136261
    for (const character of seed) {
        hash ^= character.codePointAt(0) ?? 0
        hash = Math.imul(hash, 16777619)
    }
    return (hash >>> 0) % 360
}

export function UserAvatar({
    imageUrl,
    name,
    seed = name,
    size = 'sm',
}: {
    readonly imageUrl?: string | null
    readonly name: string
    readonly seed?: string
    readonly size?: 'sm' | 'default' | 'lg'
}) {
    const [generatedImage, setGeneratedImage] = useState<string | undefined>(undefined)
    const needsGenerated = !imageUrl?.trim()
    useEffect(() => {
        if (!needsGenerated) return
        let live = true
        void createDiceBearImage(seed).then(image => {
            if (live) setGeneratedImage(image)
        })

        return () => {
            live = false
        }
    }, [needsGenerated, seed])
    const initial = name.trim().charAt(0).toUpperCase() || 'H'
    const shownImage = imageUrl?.trim() || generatedImage

    return (
        <Avatar size={size}>
            {shownImage ? <AvatarImage alt="" src={shownImage} /> : null}
            <AvatarFallback>
                {generatedImage ? (
                    <img alt="" className="size-full object-cover" src={generatedImage} />
                ) : (
                    // Drawn, not written: a letter standing in for a picture until it is ready is
                    // no part of the words of the button that holds it.
                    <span
                        aria-hidden="true"
                        className="flex size-full items-center justify-center font-semibold before:content-[attr(data-initial)]"
                        data-initial={initial}
                    />
                )}
            </AvatarFallback>
        </Avatar>
    )
}

export function ChannelAvatar({
    channel,
    className,
    size = 'md',
    ...props
}: {
    readonly channel: ChannelIdentity
    readonly className?: string
    readonly size?: ChannelAvatarSize
} & Omit<HTMLAttributes<HTMLSpanElement>, 'children'>) {
    const icon = getChannelIcon(channel.profileId)
    const variant = useChannelVariant(channel.id)
    const storedImage = useChannelImage(channel.id)
    const imageUrl = channel.imageUrl === undefined ? storedImage : channel.imageUrl

    // GH #146: the platform's mark when the channel follows a platform, its own image when it
    // has one, otherwise a neutral mark. A channel name is never cut into initials: names such
    // as "X.com (@postdot)" are made of punctuation.
    return (
        <span
            aria-hidden="true"
            data-channel-avatar="true"
            data-channel-profile={channel.profileId}
            data-channel-fallback={icon === undefined && !imageUrl ? 'neutral' : undefined}
            className={cn(
                'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-md',
                channelAvatarSizeClass[size],
                icon !== undefined
                    ? 'bg-white'
                    : imageUrl
                      ? undefined
                      : 'bg-surface-control text-foreground/80 ring-1 ring-inset ring-border',
                className
            )}
            {...props}>
            {icon !== undefined ? (
                <Icon icon={icon} className={channelLogoSizeClass[size]} />
            ) : imageUrl ? (
                <MonogramAvatar
                    className="size-full"
                    name={channel.name}
                    imageUrl={imageUrl}
                    seed={`channel:${channel.id}`}
                />
            ) : channel.profileId === 'custom' ? (
                <PlugIcon aria-hidden="true" className={channelLogoSizeClass[size]} />
            ) : (
                <GlobalIcon aria-hidden="true" className={channelLogoSizeClass[size]} />
            )}
            {icon !== undefined && variant !== undefined && size !== 'xs' && size !== '2xs' ? (
                <span
                    data-channel-variant={variant}
                    className="absolute bottom-0 end-0 rounded-ss-sm bg-[#171717] px-1 text-[9px] font-semibold leading-3 text-white">
                    {variant}
                </span>
            ) : null}
        </span>
    )
}

export function channelHasBrandIcon(profileId: string) {
    return getChannelIcon(profileId) !== undefined
}

function getChannelIcon(profileId: string) {
    return Object.hasOwn(channelIcons, profileId)
        ? channelIcons[profileId as keyof typeof channelIcons]
        : undefined
}

const channelAvatarSizeClass: Record<ChannelAvatarSize, string> = {
    // A month chip stacks its marks over its title, so it takes the step under xs: two rows
    // fit one lane instead of costing a day another visible entry.
    '2xs': 'size-3.5 rounded-[0.25rem]',
    xs: 'size-4 rounded-[0.25rem]',
    sm: 'size-6',
    md: 'size-8',
    lg: 'size-10',
}

const channelLogoSizeClass: Record<ChannelAvatarSize, string> = {
    '2xs': 'size-2.5',
    xs: 'size-3',
    sm: 'size-4',
    md: 'size-5',
    lg: 'size-6',
}
