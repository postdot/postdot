// cspell:words devdotto
import devIcon from '@iconify-icons/simple-icons/devdotto'
import ghostIcon from '@iconify-icons/simple-icons/ghost'
import lemmyIcon from '@iconify-icons/simple-icons/lemmy'
import matrixIcon from '@iconify-icons/simple-icons/matrix'
import misskeyIcon from '@iconify-icons/simple-icons/misskey'
import pixelfedIcon from '@iconify-icons/simple-icons/pixelfed'
import type { ComponentType, SVGProps } from 'react'
import Bluesky from '~icons/logos/bluesky'
import Discord from '~icons/logos/discord-icon'
import Discourse from '~icons/logos/discourse-icon'
import Facebook from '~icons/logos/facebook'
import Hashnode from '~icons/logos/hashnode-icon'
import Instagram from '~icons/logos/instagram-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'
import Medium from '~icons/logos/medium-icon'
import Pinterest from '~icons/logos/pinterest'
import Reddit from '~icons/logos/reddit-icon'
import Slack from '~icons/logos/slack-icon'
import Telegram from '~icons/logos/telegram'
import Threads from '~icons/logos/threads-icon'
import TikTok from '~icons/logos/tiktok-icon'
import WordPress from '~icons/logos/wordpress-icon'
import X from '~icons/logos/x'
import YouTube from '~icons/logos/youtube-icon'

type Mark = ComponentType<SVGProps<SVGSVGElement>>

export interface NetworkMark {
    readonly name: string
    readonly Icon: Mark
}

/** A mark the colored set lacks, drawn from its one-color artwork. */
function glyph(icon: {
    readonly body: string
    readonly width?: number
    readonly height?: number
}): Mark {
    return function Glyph(props) {
        return (
            <svg
                viewBox={`0 0 ${icon.width ?? 24} ${icon.height ?? 24}`}
                {...props}
                dangerouslySetInnerHTML={{ __html: icon.body }}
            />
        )
    }
}

/** Vendored as Studio does: no installed icon set carries these two. */
const nostr = glyph({
    body: '<path d="M185.3 0v212.2h-25.6c-3.8 0-7-.6-9.5-1.8-2.6-1.2-5.1-3.3-7.6-6.3L42.3 77.5c.4 3.8.7 7.5.8 11 .1 3.5.2 6.9.2 10v113.8H0V0h25.9c2.1 0 3.9.1 5.4.3 1.5.2 2.8.6 3.9 1.1 1.2.5 2.3 1.3 3.4 2.3 1.1 1 2.3 2.3 3.6 3.9l101 127.5c-.5-4.1-.8-8-1-11.9-.2-3.8-.3-7.5-.3-10.9V0z" fill="currentColor"/>',
    width: 186,
    height: 213,
})
const micropub = glyph({
    body: '<path d="M5.5 5.5v13m0-3.25c0 1.933 1.455 3.25 3.25 3.25 1.85 0 3.25-1.35 3.25-3.25V5.5m0 9.75c0 1.933 1.35 3.25 3.1 3.25 1.15 0 2.15-.55 2.9-1.55" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="18.25" cy="6.25" r="2.25" fill="currentColor"/>',
})

/** The twenty-six networks Postdot publishes to by itself. */
export const networkMarks: readonly NetworkMark[] = [
    { name: 'Instagram', Icon: Instagram },
    { name: 'Discord', Icon: Discord },
    { name: 'Ghost', Icon: glyph(ghostIcon) },
    { name: 'Pinterest', Icon: Pinterest },
    { name: 'Telegram', Icon: Telegram },
    { name: 'Matrix', Icon: glyph(matrixIcon) },
    { name: 'Reddit', Icon: Reddit },
    { name: 'YouTube', Icon: YouTube },
    { name: 'Bluesky', Icon: Bluesky },
    { name: 'LinkedIn', Icon: LinkedIn },
    { name: 'Mastodon', Icon: Mastodon },
    { name: 'TikTok', Icon: TikTok },
    { name: 'Lemmy', Icon: glyph(lemmyIcon) },
    { name: 'X', Icon: X },
    { name: 'Facebook', Icon: Facebook },
    { name: 'Threads', Icon: Threads },
    { name: 'Slack', Icon: Slack },
    { name: 'WordPress', Icon: WordPress },
    { name: 'Nostr', Icon: nostr },
    { name: 'Medium', Icon: Medium },
    { name: 'Hashnode', Icon: Hashnode },
    { name: 'Misskey', Icon: glyph(misskeyIcon) },
    { name: 'DEV', Icon: glyph(devIcon) },
    { name: 'Discourse', Icon: Discourse },
    { name: 'Pixelfed', Icon: glyph(pixelfedIcon) },
    { name: 'Micropub', Icon: micropub },
]
