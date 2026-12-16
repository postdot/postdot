import * as m from '@/paraglide/messages.js'

import Glyph from './preview-glyph'

/** LinkedIn's own action words: like, comment, repost and send — not the generic share row (QA2A-23). */
export default function Footer() {
    return (
        <>
            <span className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
                <Glyph action="like" />
                {m.publication_preview_linkedin_like()}
            </span>
            <span className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
                <Glyph action="reply" />
                {m.publication_preview_linkedin_comment()}
            </span>
            <span className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
                <Glyph action="repost" />
                {m.publication_preview_linkedin_repost()}
            </span>
            <span className="flex min-w-0 flex-1 flex-col items-center gap-0.5">
                <Glyph action="share" />
                {m.publication_preview_linkedin_send()}
            </span>
        </>
    )
}
