import { MISSKEY_POLL_LIMITS, readMisskeyPoll } from '@postdot/misskey'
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

import { misskeyPollDuration } from './poll-format'

const durationsMs = [
    300_000, 1_800_000, 3_600_000, 21_600_000, 86_400_000, 259_200_000, 604_800_000, 2_592_000_000,
]

export function MisskeyPollControl({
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
    const poll = readMisskeyPoll(value)
    const enabled = value !== undefined
    const choices = poll?.choices ?? ['', '']
    const patch = (change: object) =>
        onChange({
            ...poll,
            choices,
            expiredAfter: poll?.expiredAfter ?? 86_400_000,
            ...change,
        })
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
                                      choices: ['', ''],
                                      expiredAfter: 86_400_000,
                                      multiple: false,
                                  }
                                : undefined
                        )
                    }
                />
                {m.poll_add()}
            </label>
            {enabled ? (
                <>
                    <div className="space-y-3">
                        {choices.map((choice, index) => (
                            <div key={index} className="space-y-1">
                                <label htmlFor={`${fieldId}-choice-${index}`} className="text-xs">
                                    {m.poll_option({ number: formatMessageNumber(index + 1) })}
                                </label>
                                <div className="flex items-center gap-2">
                                    <Input
                                        id={`${fieldId}-choice-${index}`}
                                        value={choice}
                                        maxLength={3000}
                                        aria-invalid={
                                            choice.length >
                                                MISSKEY_POLL_LIMITS.maxOptionLength || undefined
                                        }
                                        onChange={event =>
                                            patch({
                                                choices: choices.map((text, position) =>
                                                    position === index ? event.target.value : text
                                                ),
                                            })
                                        }
                                    />
                                    {choices.length > MISSKEY_POLL_LIMITS.minOptions ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            aria-label={m.poll_remove_option({
                                                number: formatMessageNumber(index + 1),
                                            })}
                                            onClick={() =>
                                                patch({
                                                    choices: choices.filter(
                                                        (_, position) => position !== index
                                                    ),
                                                })
                                            }>
                                            {m.common_remove()}
                                        </Button>
                                    ) : null}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {choice.length}/{MISSKEY_POLL_LIMITS.maxOptionLength}
                                </p>
                            </div>
                        ))}
                    </div>
                    {choices.length < MISSKEY_POLL_LIMITS.maxOptions ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => patch({ choices: [...choices, ''] })}>
                            {m.poll_add_option()}
                        </Button>
                    ) : null}
                    <div className="space-y-1">
                        <label id={`${fieldId}-duration-label`} className="text-xs">
                            {m.poll_duration()}
                        </label>
                        <Select
                            value={String(poll?.expiredAfter ?? 86_400_000)}
                            onValueChange={selected => {
                                if (selected) patch({ expiredAfter: Number(selected) })
                            }}>
                            <SelectTrigger aria-labelledby={`${fieldId}-duration-label`}>
                                <SelectValue>
                                    {misskeyPollDuration(poll?.expiredAfter ?? 86_400_000)}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                {[...new Set([...durationsMs, poll?.expiredAfter ?? 86_400_000])]
                                    .sort((a, b) => a - b)
                                    .map(duration => (
                                        <SelectItem key={duration} value={String(duration)}>
                                            {misskeyPollDuration(duration)}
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
                    {!poll ? (
                        <p className="text-sm text-state-failed">{m.misskey_poll_invalid()}</p>
                    ) : null}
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

export { misskeyPollDuration } from './poll-format'
