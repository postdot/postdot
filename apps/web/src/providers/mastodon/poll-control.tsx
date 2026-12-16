import {
    MASTODON_POLL_LIMITS,
    mastodonPollOptionLength,
    readMastodonPoll,
} from '@postdot/mastodon/poll'
import { Button } from '@postdot/ui/components/button'
import { Checkbox } from '@postdot/ui/components/checkbox'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'

import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

import { mastodonPollDuration } from './poll-format'

const durations = [300, 1800, 3600, 21600, 86400, 259200, 604800, 2592000]

export function MastodonPollControl({
    value,
    disabled,
    fieldId,
    onChange,
    error,
}: {
    value: unknown
    disabled: boolean
    fieldId: string
    onChange: (value: unknown | undefined) => void
    error?: string
}) {
    const poll = readMastodonPoll(value)
    const enabled = value !== undefined
    const options = poll?.options ?? ['', '']
    const patch = (change: object) =>
        onChange({ ...poll, options, expiresIn: poll?.expiresIn ?? 86400, ...change })
    return (
        <fieldset
            disabled={disabled}
            className="min-w-0 space-y-3 rounded-md bg-surface-inset/35 p-3"
            aria-describedby={error ? `${fieldId}-error` : undefined}>
            <legend className="sr-only">{m.poll_title()}</legend>
            <label
                className="flex items-center gap-2 text-sm font-medium"
                htmlFor={`${fieldId}-enabled`}>
                <Checkbox
                    id={`${fieldId}-enabled`}
                    checked={enabled}
                    disabled={disabled}
                    onCheckedChange={checked =>
                        onChange(
                            checked
                                ? {
                                      options: ['', ''],
                                      expiresIn: 86400,
                                      multiple: false,
                                      hideTotals: false,
                                  }
                                : undefined
                        )
                    }
                />
                {m.poll_add()}
            </label>
            {enabled ? (
                <>
                    <p className="text-xs text-muted-foreground">{m.poll_no_media()}</p>
                    <div className="space-y-3">
                        {options.map((option, index) => (
                            <div key={index} className="space-y-1">
                                <label htmlFor={`${fieldId}-option-${index}`} className="text-xs">
                                    {m.poll_option({ number: formatMessageNumber(index + 1) })}
                                </label>
                                <div className="flex items-center gap-2">
                                    <Input
                                        id={`${fieldId}-option-${index}`}
                                        value={option}
                                        maxLength={3000}
                                        aria-invalid={
                                            mastodonPollOptionLength(option) >
                                                MASTODON_POLL_LIMITS.maxCharactersPerOption ||
                                            undefined
                                        }
                                        onChange={event =>
                                            patch({
                                                options: options.map((text, position) =>
                                                    position === index ? event.target.value : text
                                                ),
                                            })
                                        }
                                    />
                                    {options.length > 2 ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            aria-label={m.poll_remove_option({
                                                number: formatMessageNumber(index + 1),
                                            })}
                                            onClick={() =>
                                                patch({
                                                    options: options.filter(
                                                        (_, position) => position !== index
                                                    ),
                                                })
                                            }>
                                            {m.common_remove()}
                                        </Button>
                                    ) : null}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {mastodonPollOptionLength(option)}/
                                    {MASTODON_POLL_LIMITS.maxCharactersPerOption}
                                </p>
                            </div>
                        ))}
                    </div>
                    {options.length < MASTODON_POLL_LIMITS.maxOptions ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => patch({ options: [...options, ''] })}>
                            {m.poll_add_option()}
                        </Button>
                    ) : null}
                    <div className="space-y-1">
                        <label id={`${fieldId}-duration-label`} className="text-xs">
                            {m.poll_duration()}
                        </label>
                        <Select
                            value={String(poll?.expiresIn ?? 86400)}
                            onValueChange={selected => {
                                if (selected) patch({ expiresIn: Number(selected) })
                            }}>
                            <SelectTrigger aria-labelledby={`${fieldId}-duration-label`}>
                                <SelectValue>
                                    {mastodonPollDuration(poll?.expiresIn ?? 86400)}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                {[...new Set([...durations, poll?.expiresIn ?? 86400])]
                                    .sort((a, b) => a - b)
                                    .map(duration => (
                                        <SelectItem key={duration} value={String(duration)}>
                                            {mastodonPollDuration(duration)}
                                        </SelectItem>
                                    ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                            checked={poll?.multiple ?? false}
                            disabled={disabled}
                            onCheckedChange={checked => patch({ multiple: checked })}
                        />
                        {m.poll_multiple()}
                    </label>
                    <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                            checked={poll?.hideTotals ?? false}
                            disabled={disabled}
                            onCheckedChange={checked => patch({ hideTotals: checked })}
                        />
                        {m.poll_hide_totals()}
                    </label>
                    {!poll ? <p className="text-sm text-state-failed">{m.poll_invalid()}</p> : null}
                </>
            ) : null}
            {error ? (
                <p id={`${fieldId}-error`} role="alert" className="text-sm text-state-failed">
                    {error}
                </p>
            ) : null}
        </fieldset>
    )
}

export { mastodonPollDuration } from './poll-format'
