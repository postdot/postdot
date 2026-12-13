import { useEffect, useRef, useState } from 'react'
import Bluesky from '~icons/logos/bluesky'
import Discord from '~icons/logos/discord-icon'
import Facebook from '~icons/logos/facebook'
import Instagram from '~icons/logos/instagram-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'
import Telegram from '~icons/logos/telegram'
import X from '~icons/logos/x'
import YouTube from '~icons/logos/youtube-icon'

import type { SiteCopy } from '@/lib/site-copy/types'

const providers = [
    { name: 'Bluesky', Icon: Bluesky },
    { name: 'Discord', Icon: Discord },
    { name: 'LinkedIn', Icon: LinkedIn },
    { name: 'Mastodon', Icon: Mastodon },
    { name: 'X', Icon: X },
    { name: 'Telegram', Icon: Telegram },
    { name: 'Facebook', Icon: Facebook },
    { name: 'Instagram', Icon: Instagram },
    { name: 'YouTube', Icon: YouTube },
]

export function PublicDestinations({ copy }: { copy: SiteCopy['destinations'] }) {
    const ref = useRef<HTMLDivElement>(null)
    const [inView, setInView] = useState(true)
    const [visible, setVisible] = useState(true)
    useEffect(() => {
        const node = ref.current
        if (node === null) return
        const observer = new IntersectionObserver(entries =>
            setInView(entries.some(entry => entry.isIntersecting))
        )
        observer.observe(node)
        return () => observer.disconnect()
    }, [])
    useEffect(() => {
        const update = () => setVisible(!document.hidden)
        update()
        document.addEventListener('visibilitychange', update)
        return () => document.removeEventListener('visibilitychange', update)
    }, [])
    return (
        <div id="networks" className="home-connections" aria-label={copy.ariaLabel}>
            <p className="home-connections-caption">{copy.caption}</p>
            <div
                ref={ref}
                className="home-connections-marquee"
                data-paused={!inView || !visible}
                tabIndex={0}
                aria-label={copy.marqueeLabel}>
                <div className="home-connections-track">
                    {[0, 1].map(copyIndex => (
                        <ul
                            key={copyIndex}
                            aria-label={copyIndex === 0 ? copy.groupLabel : undefined}
                            className="home-connections-list"
                            aria-hidden={copyIndex === 1}>
                            {providers.map(provider => (
                                <li
                                    key={provider.name}
                                    className={
                                        provider.name === 'X' ? 'home-provider-x' : undefined
                                    }>
                                    <span className="home-provider-symbol">
                                        <provider.Icon width={28} height={28} aria-hidden="true" />
                                    </span>
                                    <span className="home-provider-name">{provider.name}</span>
                                </li>
                            ))}
                            <li>
                                <span className="home-provider-symbol">
                                    <span className="home-dev-mark" aria-hidden="true">
                                        DEV
                                    </span>
                                </span>
                                <span>DEV.to</span>
                            </li>
                        </ul>
                    ))}
                </div>
            </div>
        </div>
    )
}
