import { readDiscordPoll } from '@postdot/discord'

import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

import { discordPollDuration } from './poll-format'

export function DiscordPollPreview({ poll: value }: { readonly poll: unknown }) {
    const poll = readDiscordPoll(value)
    if (!poll) return null
    return (
        <div
            data-discord-poll-preview="true"
            className="mt-4 space-y-2"
            aria-label={m.poll_preview()}>
            <p className="text-sm font-medium">{poll.question}</p>
            {poll.answers.map((answer, index) => (
                <div
                    key={index}
                    className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                    <span
                        aria-hidden="true"
                        className={`size-3 shrink-0 border border-muted-foreground ${poll.allowMultiselect ? 'rounded-xs' : 'rounded-full'}`}
                    />
                    {answer || m.poll_option({ number: formatMessageNumber(index + 1) })}
                </div>
            ))}
            <p className="text-xs text-muted-foreground">
                {m.poll_closes_after({
                    duration: discordPollDuration(poll.durationHours),
                })}
            </p>
        </div>
    )
}
