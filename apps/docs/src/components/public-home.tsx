import { Button } from '@postdot/ui/components/button'
import Bluesky from '~icons/logos/bluesky'
import Instagram from '~icons/logos/instagram-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'
import X from '~icons/logos/x'
import YouTube from '~icons/logos/youtube-icon'

import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { formatReleaseDate, latestRelease } from '@/lib/latest-release'
import { useSiteCopy } from '@/lib/site-copy'

import { PublicClosing } from './public-closing'
import { PublicFooter } from './public-footer'
import { PublicHeader } from './public-header'
import { PublicMaterial } from './public-material'
import { PublicProduct } from './public-product'
import { PublicScrollControl } from './public-scroll-control'
import { PublicStart } from './public-start'
import { PublicStory } from './public-story'
import { Link } from './site-link'

import './public-home.css'

function Action({
    href,
    children,
    secondary = false,
}: {
    href: string
    children: React.ReactNode
    secondary?: boolean
}) {
    return (
        <Button
            nativeButton={false}
            variant={secondary ? 'outline' : 'default'}
            render={<Link href={href} />}
            className={`home-action ${secondary ? 'home-action-secondary' : ''}`}>
            {children}
        </Button>
    )
}

const channels = [
    { name: 'Bluesky', Icon: Bluesky },
    { name: 'Mastodon', Icon: Mastodon },
    { name: 'X', Icon: X },
    { name: 'LinkedIn', Icon: LinkedIn },
    { name: 'Instagram', Icon: Instagram },
    { name: 'YouTube', Icon: YouTube },
]

export function PublicHome({ locale }: { locale: DocsLanguage }) {
    const copy = useSiteCopy(locale)
    const docs = (path: string) => localizePath(path, locale)
    return (
        <div className="public-home">
            <PublicHeader />
            <main id="main-content" tabIndex={-1}>
                <div className="home-opening">
                    <PublicMaterial blendBottom />
                    <section id="product" className="home-hero">
                        <div className="home-intro">
                            <h1>
                                {copy.hero.titleFirst}
                                <br />
                                {copy.hero.titleSecond}
                            </h1>
                            <p className="home-intro-copy">{copy.hero.intro}</p>
                            <div className="home-actions">
                                <Action href={docs('/docs/installation')}>
                                    {copy.hero.primaryCta}
                                </Action>
                                <Action secondary href={docs('/docs')}>
                                    {copy.hero.secondaryCta}
                                </Action>
                            </div>
                            <p className="home-release">
                                {copy.hero.releaseSuffix}{' '}
                                {latestRelease.version ? (
                                    <Link
                                        href={docs('/docs/releases')}
                                        aria-label={copy.hero.releasePillAria(
                                            latestRelease.version,
                                            formatReleaseDate(latestRelease.released, locale)
                                        )}>
                                        {copy.hero.newIn(latestRelease.version)}
                                    </Link>
                                ) : null}
                            </p>
                            <ul
                                className="home-platforms"
                                role="list"
                                aria-label={copy.hero.channelsAria}>
                                {channels.map(channel => (
                                    <li
                                        key={channel.name}
                                        className={
                                            channel.name === 'X'
                                                ? 'home-provider-x'
                                                : channel.name === 'Instagram'
                                                  ? 'home-provider-instagram'
                                                  : undefined
                                        }>
                                        <channel.Icon width={20} height={20} aria-hidden="true" />
                                        <span>{channel.name}</span>
                                    </li>
                                ))}
                                <li>
                                    <Link
                                        href={docs('/docs/providers/provider-capabilities')}
                                        className="home-platforms-more">
                                        {copy.hero.channelsMore}
                                    </Link>
                                </li>
                            </ul>
                        </div>
                        <PublicProduct copy={copy.product} />
                    </section>
                    <PublicStart copy={copy} locale={locale} />
                </div>
                <PublicStory copy={copy} locale={locale} />
                <PublicClosing copy={copy} locale={locale} />
            </main>
            <PublicFooter />
            <PublicScrollControl />
        </div>
    )
}
