import { contentExcerpt, type Channel, type DuePost } from '../api'
import { say } from '../words'
import { ChannelLogo } from './destination-choices'

/** The posts whose time has come and that a person publishes. */
export function DueList({
    posts,
    channels,
    onOpen,
}: {
    readonly posts: readonly DuePost[]
    readonly channels: readonly Channel[]
    readonly onOpen: (post: DuePost) => void
}) {
    if (posts.length === 0)
        return <p className="px-4 pt-2 text-sm text-muted-foreground">{say('due_none')}</p>
    return (
        <ul className="grid gap-0.5 px-2.5 pt-1 pb-4">
            {posts.map(post => (
                <li key={post.id}>
                    <button
                        type="button"
                        className="flex w-full items-center gap-2.5 rounded-md px-1.5 py-2 text-start transition-colors outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50"
                        onClick={() => onOpen(post)}>
                        <ChannelLogo
                            profileId={
                                channels.find(({ id }) => id === post.channelId)?.profileId ?? ''
                            }
                        />
                        <span className="grid min-w-0 flex-1">
                            <bdi className="truncate text-sm font-medium">{post.channelName}</bdi>
                            <span dir="auto" className="truncate text-xs text-muted-foreground">
                                {post.postTitle ?? contentExcerpt(post.targetContent)}
                            </span>
                        </span>
                    </button>
                </li>
            ))}
        </ul>
    )
}
