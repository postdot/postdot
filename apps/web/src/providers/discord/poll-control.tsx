import { DISCORD_POLL_LIMITS, readDiscordPoll } from '@postdot/discord'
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

import { discordPollDuration } from './poll-format'

const durationsHours = [1, 6, 12, 24, 72, 168, 720]

export function DiscordPollControl({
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
    const poll = readDiscordPoll(value)
    const enabled = value !== undefined
    const answers = poll?.answers ?? ['', '']
    const patch = (change: object) =>
        onChange({
            ...poll,
            question: poll?.question ?? '',
            answers,
            durationHours: poll?.durationHours ?? 24,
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
                                      question: '',
                                      answers: ['', ''],
                                      durationHours: 24,
                                      allowMultiselect: false,
                                  }
                                : undefined
                        )
                    }
                />
                {m.poll_add()}
            </label>
            {enabled ? (
                <>
                    <p className="text-xs text-muted-foreground">{m.discord_poll_no_media()}</p>
                    <div className="space-y-1">
                        <label htmlFor={`${fieldId}-question`} className="text-xs">
                            {m.discord_poll_question_label()}
                        </label>
                        <Input
                            id={`${fieldId}-question`}
                            value={poll?.question ?? ''}
                            maxLength={3000}
                            aria-invalid={
                                (poll?.question.length ?? 0) >
                                    DISCORD_POLL_LIMITS.maxQuestionLength || undefined
                            }
                            onChange={event => patch({ question: event.target.value })}
                        />
                        <p className="text-xs text-muted-foreground">
                            {poll?.question.length ?? 0}/{DISCORD_POLL_LIMITS.maxQuestionLength}
                        </p>
                    </div>
                    <div className="space-y-3">
                        {answers.map((answer, index) => (
                            <div key={index} className="space-y-1">
                                <label htmlFor={`${fieldId}-answer-${index}`} className="text-xs">
                                    {m.poll_option({ number: formatMessageNumber(index + 1) })}
                                </label>
                                <div className="flex items-center gap-2">
                                    <Input
                                        id={`${fieldId}-answer-${index}`}
                                        value={answer}
                                        maxLength={3000}
                                        aria-invalid={
                                            answer.length >
                                                DISCORD_POLL_LIMITS.maxAnswerLength || undefined
                                        }
                                        onChange={event =>
                                            patch({
                                                answers: answers.map((text, position) =>
                                                    position === index ? event.target.value : text
                                                ),
                                            })
                                        }
                                    />
                                    {answers.length > DISCORD_POLL_LIMITS.minAnswers ? (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="ghost"
                                            aria-label={m.poll_remove_option({
                                                number: formatMessageNumber(index + 1),
                                            })}
                                            onClick={() =>
                                                patch({
                                                    answers: answers.filter(
                                                        (_, position) => position !== index
                                                    ),
                                                })
                                            }>
                                            {m.common_remove()}
                                        </Button>
                                    ) : null}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    {answer.length}/{DISCORD_POLL_LIMITS.maxAnswerLength}
                                </p>
                            </div>
                        ))}
                    </div>
                    {answers.length < DISCORD_POLL_LIMITS.maxAnswers ? (
                        <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() => patch({ answers: [...answers, ''] })}>
                            {m.poll_add_option()}
                        </Button>
                    ) : null}
                    <div className="space-y-1">
                        <label id={`${fieldId}-duration-label`} className="text-xs">
                            {m.poll_duration()}
                        </label>
                        <Select
                            value={String(poll?.durationHours ?? 24)}
                            onValueChange={selected => {
                                if (selected) patch({ durationHours: Number(selected) })
                            }}>
                            <SelectTrigger aria-labelledby={`${fieldId}-duration-label`}>
                                <SelectValue>
                                    {discordPollDuration(poll?.durationHours ?? 24)}
                                </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                                {[...new Set([...durationsHours, poll?.durationHours ?? 24])]
                                    .sort((a, b) => a - b)
                                    .map(duration => (
                                        <SelectItem key={duration} value={String(duration)}>
                                            {discordPollDuration(duration)}
                                        </SelectItem>
                                    ))}
                            </SelectContent>
                        </Select>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                        <Checkbox
                            checked={poll?.allowMultiselect ?? false}
                            disabled={disabled}
                            onCheckedChange={checked => patch({ allowMultiselect: checked })}
                        />
                        {m.poll_multiple()}
                    </label>
                    {!poll ? (
                        <p className="text-sm text-state-failed">{m.discord_poll_invalid()}</p>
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

export { discordPollDuration } from './poll-format'
