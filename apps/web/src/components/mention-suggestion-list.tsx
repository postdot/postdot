import type { ComposerMentionSuggestion } from '@/lib/channel-composer'
import * as m from '@/paraglide/messages.js'

/**
 * The mention suggestions a composer editor opens under the caret. Keyboard
 * handling stays with the editor that owns focus; this list only reports
 * hover and pick intent.
 */
export function MentionSuggestionList({
    id,
    suggestions,
    activeIndex,
    settled,
    onActiveIndexChange,
    onSelect,
}: {
    readonly id: string
    readonly suggestions: readonly ComposerMentionSuggestion[]
    readonly activeIndex: number
    /** The search answered, so an empty list is a real result rather than a wait. */
    readonly settled: boolean
    readonly onActiveIndexChange: (index: number) => void
    readonly onSelect: (suggestion: ComposerMentionSuggestion) => void
}) {
    return (
        <div className="overflow-hidden rounded-md border border-border bg-popover text-popover-foreground shadow-md">
            <ul role="listbox" id={id} aria-label={m.publication_mention_suggestions_label()}>
                {suggestions.map((suggestion, index) => (
                    <li
                        key={suggestion.id}
                        role="option"
                        aria-selected={index === activeIndex}
                        className={`flex cursor-pointer items-center gap-2 px-3 py-2 ${
                            index === activeIndex ? 'bg-accent' : ''
                        }`}
                        onMouseEnter={() => onActiveIndexChange(index)}
                        onMouseDown={event => {
                            // Keep focus in the editor: the pick happens on mousedown.
                            event.preventDefault()
                            onSelect(suggestion)
                        }}>
                        {suggestion.avatarUrl !== null ? (
                            <img
                                src={suggestion.avatarUrl}
                                alt=""
                                className="size-7 shrink-0 rounded-full object-cover"
                            />
                        ) : (
                            <span
                                aria-hidden="true"
                                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs text-muted-foreground">
                                {suggestion.displayName.slice(0, 1).toUpperCase()}
                            </span>
                        )}
                        <span className="min-w-0 flex-1 truncate text-sm" dir="auto">
                            {suggestion.displayName}
                        </span>
                        <span
                            className="shrink-0 truncate text-xs text-muted-foreground"
                            dir="auto">
                            @{suggestion.handle}
                        </span>
                    </li>
                ))}
            </ul>
            {suggestions.length === 0 && settled ? (
                <p className="px-3 py-2 text-sm text-muted-foreground">
                    {m.publication_mention_empty()}
                </p>
            ) : null}
        </div>
    )
}
