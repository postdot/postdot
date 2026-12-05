import { BookmarkIcon } from '@solar-icons/react/linear/bookmark'
import { Chart2Icon } from '@solar-icons/react/linear/chart-2'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { HeartIcon } from '@solar-icons/react/linear/heart'
import { RepeatIcon } from '@solar-icons/react/linear/repeat'
import { UploadMinimalisticIcon } from '@solar-icons/react/linear/upload-minimalistic'

/**
 * X's action row in Postdot's own linear icons: reply, repost, like, views, then bookmark and
 * share. It carries no counts, since a preview never invents engagement (ADR-103 §8).
 */
export default function Footer() {
    return (
        <>
            <ChatRoundIcon aria-hidden="true" data-preview-action="reply" />
            <RepeatIcon aria-hidden="true" data-preview-action="repost" />
            <HeartIcon aria-hidden="true" data-preview-action="like" />
            <Chart2Icon aria-hidden="true" data-preview-action="views" />
            <span className="flex items-center gap-4">
                <BookmarkIcon aria-hidden="true" data-preview-action="bookmark" />
                <UploadMinimalisticIcon aria-hidden="true" data-preview-action="share" />
            </span>
        </>
    )
}
