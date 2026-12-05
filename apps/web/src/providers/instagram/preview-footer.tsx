import { BookmarkIcon } from '@solar-icons/react/linear/bookmark'
import { ChatRoundIcon } from '@solar-icons/react/linear/chat-round'
import { HeartIcon } from '@solar-icons/react/linear/heart'

import Glyph from '../linkedin/preview-glyph'

/** Instagram's row under the media: like, comment and send, with save on the far side. */
export default function Footer() {
    return (
        <>
            <HeartIcon aria-hidden="true" />
            <ChatRoundIcon aria-hidden="true" />
            <Glyph action="share" />
            <BookmarkIcon aria-hidden="true" className="ms-auto" />
        </>
    )
}
