import type { StructuredTextProposal } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'

import * as m from '@/paraglide/messages.js'

/**
 * What a split produces, before anything changes: the numbered messages, where the reply goes,
 * and the quotes that stay out because they belong to another account.
 */
export default function ThreadSplitDialog({
    proposal,
    replyInThread,
    open,
    onOpenChange,
    onApply,
}: {
    readonly proposal: StructuredTextProposal
    /** The reply was placed at the end of the thread because no first comment is possible. */
    readonly replyInThread: boolean
    readonly open: boolean
    readonly onOpenChange: (open: boolean) => void
    readonly onApply: () => void
}) {
    const messages = replyInThread ? proposal.messages.slice(0, -1) : proposal.messages
    const reply = replyInThread ? proposal.messages.at(-1)!.text : proposal.firstComment
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent
                data-thread-split-dialog
                className="flex max-h-[min(44rem,calc(100dvh-2rem))] min-w-0 max-w-lg flex-col gap-0 overflow-hidden p-0">
                <DialogHeader className="min-w-0 px-5 pb-2 pt-4">
                    <DialogTitle>{m.thread_split_action()}</DialogTitle>
                    <DialogDescription>{m.thread_split_description()}</DialogDescription>
                </DialogHeader>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 pb-5 pt-2">
                    <ol className="space-y-3">
                        {messages.map((message, index) => (
                            <li
                                key={index}
                                data-thread-split-message={index + 1}
                                className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3">
                                <span
                                    aria-hidden="true"
                                    className="grid size-6 place-items-center rounded-full bg-muted text-[0.6875rem] tabular-nums text-muted-foreground">
                                    {index + 1}
                                </span>
                                <div className="min-w-0">
                                    <p className="sr-only">
                                        {m.thread_message({ number: index + 1 })}
                                    </p>
                                    <p className="whitespace-pre-wrap break-words text-sm leading-6">
                                        {message.text}
                                    </p>
                                    {message.note ? (
                                        <p className="mt-1 text-xs text-muted-foreground">
                                            {m.thread_split_note({ note: message.note })}
                                        </p>
                                    ) : null}
                                </div>
                            </li>
                        ))}
                    </ol>
                    {reply ? (
                        <section data-thread-split-reply className="space-y-1">
                            <h3 className="text-xs font-medium text-muted-foreground">
                                {m.thread_split_reply()}
                            </h3>
                            <p className="text-xs text-muted-foreground">
                                {replyInThread
                                    ? m.thread_split_reply_last()
                                    : m.thread_split_reply_comment()}
                            </p>
                            <p className="whitespace-pre-wrap break-words text-sm leading-6">
                                {reply}
                            </p>
                        </section>
                    ) : null}
                    {proposal.separatePosts.length > 0 ? (
                        <section data-thread-split-quote className="space-y-2">
                            <h3 className="text-xs font-medium text-muted-foreground">
                                {m.thread_split_quote()}
                            </h3>
                            {proposal.separatePosts.map((post, index) => (
                                <div key={index} className="space-y-1">
                                    <p className="text-xs text-muted-foreground">
                                        {m.thread_split_quote_help({ label: post.label })}
                                    </p>
                                    <p className="line-clamp-3 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                                        {post.text}
                                    </p>
                                </div>
                            ))}
                        </section>
                    ) : null}
                </div>
                <DialogFooter className="mx-0 mb-0 min-w-0 flex-wrap bg-muted px-5 py-3">
                    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" data-thread-split-apply onClick={onApply}>
                        {m.thread_split_action()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
