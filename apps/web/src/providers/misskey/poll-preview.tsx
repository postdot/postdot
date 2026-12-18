import { readMisskeyPoll } from '@postdot/misskey'

import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

import { misskeyPollDuration } from './poll-format'

export function MisskeyPollPreview({ poll: value }: { readonly poll: unknown }) {
    const poll = readMisskeyPoll(value)
    if (!poll) return null
    return (
        <div
            data-misskey-poll-preview="true"
            className="mt-4 space-y-2"
            aria-label={m.poll_preview()}>
            {poll.choices.map((choice, index) => (
                <div
                    key={index}
                    className="flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm">
                    <span
                        aria-hidden="true"
                        className={`size-3 shrink-0 border border-muted-foreground ${poll.multiple ? 'rounded-xs' : 'rounded-full'}`}
                    />
                    {choice || m.poll_option({ number: formatMessageNumber(index + 1) })}
                </div>
            ))}
            {poll.expiredAfter !== undefined ? (
                <p className="text-xs text-muted-foreground">
                    {m.poll_closes_after({
                        duration: misskeyPollDuration(poll.expiredAfter),
                    })}
                </p>
            ) : null}
        </div>
    )
}
