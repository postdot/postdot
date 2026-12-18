import { inputClassName } from '@postdot/ui/components/input'
import { MagnifierIcon } from '@solar-icons/react/linear/magnifier'
import { EmojiPicker } from 'frimousse'
import { createContext, useContext, useMemo, useState, type ComponentProps } from 'react'

import type { ComposerEmojiItem } from '@/lib/channel-composer'
import { useLanguage } from '@/lib/i18n'
import type { ChannelCustomEmojiSet } from '@/lib/use-channel-composer-emoji'
import * as m from '@/paraglide/messages.js'

import { ActionTooltip } from './action-tooltip'
import { EmojiGridSkeleton } from './publication-emoji-picker-skeleton'

const RemainingCharactersContext = createContext(Infinity)

// Stable component identities preserve focus across background saves.
const emojiComponents: NonNullable<ComponentProps<typeof EmojiPicker.List>['components']> = {
    // Frimousse 0.4.0 exposes zero-based grid indices; ARIA requires one-based indices.
    Row: props => (
        <div
            {...props}
            aria-rowindex={
                props['aria-rowindex'] === undefined ? undefined : props['aria-rowindex'] + 1
            }
        />
    ),
    CategoryHeader: ({ category, ...props }) => (
        <div {...props} className="bg-popover px-1 py-2 text-xs font-medium text-muted-foreground">
            {category.label}
        </div>
    ),
    Emoji: ({ emoji, ...props }) => {
        const remainingCharacters = useContext(RemainingCharactersContext)
        return (
            <button
                {...props}
                aria-colindex={
                    props['aria-colindex'] === undefined ? undefined : props['aria-colindex'] + 1
                }
                type="button"
                disabled={emoji.emoji.length > remainingCharacters}
                className="flex size-9 items-center justify-center rounded-md text-2xl disabled:opacity-30 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-primary">
                {emoji.emoji}
            </button>
        )
    },
}

/** The custom emoji of one server, searchable and grouped by its categories. */
function CustomEmojiPanel({
    set,
    onSelect,
    remainingCharacters,
}: {
    readonly set: ChannelCustomEmojiSet
    readonly onSelect: (emoji: string) => void
    readonly remainingCharacters: number
}) {
    const [query, setQuery] = useState('')
    const groups = useMemo(() => {
        const needle = query.trim().toLowerCase()
        const filtered =
            needle.length === 0
                ? set.emojis
                : set.emojis.filter(emoji => emoji.shortcode.toLowerCase().includes(needle))
        const byCategory = new Map<string | null, ComposerEmojiItem[]>()
        for (const emoji of filtered) {
            const group = byCategory.get(emoji.category)
            if (group === undefined) byCategory.set(emoji.category, [emoji])
            else group.push(emoji)
        }
        return [...byCategory.entries()]
    }, [set, query])
    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="p-2">
                <div className="relative min-w-0 flex-1">
                    <MagnifierIcon
                        aria-hidden="true"
                        className="pointer-events-none absolute start-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
                    />
                    <input
                        type="search"
                        value={query}
                        onChange={event => setQuery(event.target.value)}
                        aria-label={m.publication_emoji_search()}
                        placeholder={m.publication_emoji_search()}
                        className={`${inputClassName} ps-9`}
                    />
                </div>
            </div>
            <div className="min-h-0 flex-1 overflow-auto px-2 pb-2">
                {groups.length === 0 ? (
                    <p className="p-4 text-sm text-muted-foreground">
                        {m.publication_emoji_custom_empty()}
                    </p>
                ) : (
                    groups.map(([category, emojis]) => (
                        <div key={category ?? ''}>
                            {category !== null ? (
                                <div className="bg-popover px-1 py-2 text-xs font-medium text-muted-foreground">
                                    {category}
                                </div>
                            ) : null}
                            <div className="flex flex-wrap gap-1">
                                {emojis.map(emoji => {
                                    const inserted = `:${emoji.shortcode}:`
                                    return (
                                        <button
                                            key={emoji.shortcode}
                                            type="button"
                                            aria-label={inserted}
                                            disabled={inserted.length > remainingCharacters}
                                            onClick={() => onSelect(inserted)}
                                            className="flex size-9 items-center justify-center rounded-md disabled:opacity-30 hover:bg-accent focus-visible:bg-accent focus-visible:outline-2 focus-visible:outline-primary">
                                            <img
                                                src={emoji.staticImageUrl}
                                                alt=""
                                                className="max-h-7 max-w-7 object-contain"
                                            />
                                        </button>
                                    )
                                })}
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    )
}

export default function PublicationEmojiPicker({
    onSelect,
    remainingCharacters = Infinity,
    customSets = [],
}: {
    readonly onSelect: (emoji: string) => void
    readonly remainingCharacters?: number
    /** Custom emoji of the selected fediverse channels, one tab per server. */
    readonly customSets?: readonly ChannelCustomEmojiSet[]
}) {
    const { locale } = useLanguage()
    const [activeTab, setActiveTab] = useState('standard')
    const activeSet = customSets.find(set => set.channelId === activeTab)
    return (
        <EmojiPicker.Root
            locale={locale}
            emojibaseUrl="/emoji-data/17.0.0"
            columns={8}
            onEmojiSelect={({ emoji }) => onSelect(emoji)}
            className="flex h-[312px] max-h-(--available-height) min-w-0 flex-col">
            {customSets.length > 0 ? (
                <div
                    role="tablist"
                    aria-label={m.publication_emoji_insert()}
                    className="flex gap-1 overflow-x-auto border-b border-border px-2 pt-2">
                    <button
                        type="button"
                        role="tab"
                        aria-selected={activeSet === undefined}
                        onClick={() => setActiveTab('standard')}
                        className={`shrink-0 rounded-md px-2 py-1 text-sm ${
                            activeSet === undefined
                                ? 'bg-accent text-foreground'
                                : 'text-muted-foreground hover:bg-accent'
                        }`}>
                        {m.publication_emoji_standard_tab()}
                    </button>
                    {customSets.map(set => (
                        <ActionTooltip key={set.channelId} label={set.channelName}>
                            <button
                                type="button"
                                role="tab"
                                aria-selected={activeSet?.channelId === set.channelId}
                                onClick={() => setActiveTab(set.channelId)}
                                className={`shrink-0 rounded-md px-2 py-1 text-sm ${
                                    activeSet?.channelId === set.channelId
                                        ? 'bg-accent text-foreground'
                                        : 'text-muted-foreground hover:bg-accent'
                                }`}>
                                {set.instance}
                            </button>
                        </ActionTooltip>
                    ))}
                </div>
            ) : null}
            {activeSet === undefined ? (
                <>
                    <div className="flex items-center gap-2 p-2">
                        <div className="relative min-w-0 flex-1">
                            <MagnifierIcon
                                aria-hidden="true"
                                className="pointer-events-none absolute start-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground"
                            />
                            <EmojiPicker.Search
                                data-slot="input"
                                aria-label={m.publication_emoji_search()}
                                placeholder={m.publication_emoji_search()}
                                className={`${inputClassName} ps-9`}
                            />
                        </div>
                        <ActionTooltip label={m.publication_emoji_skin_tone()}>
                            <EmojiPicker.SkinToneSelector
                                aria-label={m.publication_emoji_skin_tone()}
                                className="size-10 shrink-0 rounded-md text-xl hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
                            />
                        </ActionTooltip>
                    </div>
                    <EmojiPicker.Viewport className="min-h-0 flex-1 overflow-auto px-2 pb-2">
                        <EmojiPicker.Loading className="block" role="status">
                            <span className="sr-only">{m.common_loading()}</span>
                            <EmojiGridSkeleton />
                        </EmojiPicker.Loading>
                        <EmojiPicker.Empty className="p-4 text-sm text-muted-foreground">
                            {m.publication_emoji_empty()}
                        </EmojiPicker.Empty>
                        <RemainingCharactersContext value={remainingCharacters}>
                            <EmojiPicker.List components={emojiComponents} />
                        </RemainingCharactersContext>
                    </EmojiPicker.Viewport>
                </>
            ) : (
                <CustomEmojiPanel
                    set={activeSet}
                    onSelect={onSelect}
                    remainingCharacters={remainingCharacters}
                />
            )}
        </EmojiPicker.Root>
    )
}
