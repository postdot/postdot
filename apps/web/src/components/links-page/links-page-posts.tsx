import type { LinksPageContent, LinksPagePostCount } from '@postdot/core'
import { linksPagePostCounts } from '@postdot/core'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { IconButton } from '@postdot/ui/components/icon-button'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { cn } from '@postdot/ui/lib/utils'
import { PinIcon as PinnedIcon } from '@solar-icons/react/bold/pin'
import { EyeIcon } from '@solar-icons/react/linear/eye'
import { EyeClosedIcon } from '@solar-icons/react/linear/eye-closed'
import { PinIcon } from '@solar-icons/react/linear/pin'

import { ChannelAvatar } from '@/components/identity-visuals'
import { SettingsRow } from '@/components/settings-layout'
import { useProjectDashboard } from '@/lib/dashboard-context'
import type { LinksPageChannel, LinksPagePostChoice } from '@/lib/links-page'
import * as m from '@/paraglide/messages.js'

/** Which posts feed the page: how many, from which channels, and those kept off or on top. */
export function LinksPagePosts({
    channels,
    content,
    disabled,
    onChange,
    posts,
}: {
    readonly channels: readonly LinksPageChannel[]
    readonly content: LinksPageContent
    readonly disabled: boolean
    readonly onChange: (patch: Partial<LinksPageContent>) => void
    readonly posts: readonly LinksPagePostChoice[]
}) {
    const { channels: known } = useProjectDashboard()
    const counts = linksPagePostCounts.map(count => ({
        value: String(count),
        label: count === 0 ? m.image_filter_none() : String(count),
    }))
    const without = (ids: readonly string[], id: string) => ids.filter(other => other !== id)
    return (
        <>
            <SettingsRow
                title={m.links_page_count_label()}
                description={m.links_page_posts_note()}
                control={
                    <Select
                        items={counts}
                        disabled={disabled}
                        value={String(content.postCount)}
                        onValueChange={value =>
                            onChange({ postCount: Number(value) as LinksPagePostCount })
                        }>
                        <SelectTrigger
                            aria-label={m.links_page_count_label()}
                            className="w-28"
                            size="sm">
                            <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                            {counts.map(count => (
                                <SelectItem key={count.value} value={count.value}>
                                    {count.label}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                }
            />
            {content.postCount === 0 ? null : (
                <>
                    <fieldset className="px-4 py-3" disabled={disabled}>
                        <legend className="float-left mb-2 w-full text-sm font-medium">
                            {m.channels_title()}
                        </legend>
                        {channels.length === 0 ? (
                            <p className="clear-both text-sm text-muted-foreground">
                                {m.links_page_channels_empty()}
                            </p>
                        ) : (
                            <ul className="clear-both">
                                {channels.map(channel => {
                                    const identity = known.find(({ id }) => id === channel.id)
                                    const chosen = content.channelIds.includes(channel.id)
                                    // Out of the project already: nothing to choose.
                                    if (channel.problem === 'archived' && !chosen) return null
                                    return (
                                        <li key={channel.id}>
                                            <label
                                                className={cn(
                                                    'flex min-h-9 items-center gap-2.5 text-sm pointer-coarse:min-h-11',
                                                    channel.problem !== null &&
                                                        'text-muted-foreground'
                                                )}>
                                                <Checkbox
                                                    checked={chosen}
                                                    disabled={
                                                        disabled ||
                                                        channel.problem === 'closed_network'
                                                    }
                                                    onCheckedChange={checked =>
                                                        onChange({
                                                            channelIds: checked
                                                                ? [
                                                                      ...content.channelIds,
                                                                      channel.id,
                                                                  ]
                                                                : without(
                                                                      content.channelIds,
                                                                      channel.id
                                                                  ),
                                                        })
                                                    }
                                                />
                                                {identity ? (
                                                    <ChannelAvatar channel={identity} size="xs" />
                                                ) : null}
                                                <span className="min-w-0 truncate" dir="auto">
                                                    {channel.name}
                                                </span>
                                                {channel.problem === null ? null : (
                                                    <span className="ms-auto shrink-0 text-xs">
                                                        {channel.problem === 'archived'
                                                            ? m.common_archived()
                                                            : m.links_page_closed_note()}
                                                    </span>
                                                )}
                                            </label>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </fieldset>
                    <Disclosure
                        className="px-4 py-3"
                        summary={
                            <span className="text-sm font-medium">
                                {m.links_page_choose_label()}
                            </span>
                        }
                        summaryClassName="rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        {posts.length === 0 ? (
                            <p className="mt-2 text-sm text-muted-foreground">
                                {m.links_page_posts_empty()}
                            </p>
                        ) : (
                            <ul className="mt-2">
                                {posts.map(post => {
                                    const hidden = content.hiddenPostIds.includes(post.id)
                                    const pinned = content.pinnedPostId === post.id
                                    const name = post.label || m.activity_kind_post_label()
                                    return (
                                        <li key={post.id} className="flex items-center gap-1">
                                            <span
                                                className={cn(
                                                    'min-w-0 flex-1 truncate text-sm',
                                                    hidden && 'text-muted-foreground line-through'
                                                )}
                                                dir="auto">
                                                {name}
                                            </span>
                                            <IconButton
                                                aria-pressed={pinned}
                                                label={m.links_page_pin_label({ name })}
                                                tooltip={false}
                                                disabled={disabled || hidden}
                                                size="icon-sm"
                                                variant="ghost"
                                                onClick={() =>
                                                    onChange({
                                                        pinnedPostId: pinned ? null : post.id,
                                                    })
                                                }>
                                                {pinned ? (
                                                    <PinnedIcon aria-hidden="true" />
                                                ) : (
                                                    <PinIcon aria-hidden="true" />
                                                )}
                                            </IconButton>
                                            <IconButton
                                                aria-pressed={hidden}
                                                label={m.links_page_hide_label({ name })}
                                                tooltip={false}
                                                disabled={disabled}
                                                size="icon-sm"
                                                variant="ghost"
                                                onClick={() =>
                                                    onChange({
                                                        hiddenPostIds: hidden
                                                            ? without(
                                                                  content.hiddenPostIds,
                                                                  post.id
                                                              )
                                                            : [...content.hiddenPostIds, post.id],
                                                        ...(pinned ? { pinnedPostId: null } : {}),
                                                    })
                                                }>
                                                {hidden ? (
                                                    <EyeClosedIcon aria-hidden="true" />
                                                ) : (
                                                    <EyeIcon aria-hidden="true" />
                                                )}
                                            </IconButton>
                                        </li>
                                    )
                                })}
                            </ul>
                        )}
                    </Disclosure>
                </>
            )}
        </>
    )
}
