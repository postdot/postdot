import { Button } from '@postdot/ui/components/button'
import { ArrowRightIcon } from '@solar-icons/react/linear/arrow-right'
import { LinkMinimalisticIcon } from '@solar-icons/react/linear/link-minimalistic'
import { PenIcon } from '@solar-icons/react/linear/pen'
import { ServerIcon } from '@solar-icons/react/linear/server'
import { SparklesIcon } from '@solar-icons/react/linear/sparkles'
import Bluesky from '~icons/logos/bluesky'
import ClaudeIcon from '~icons/logos/claude-icon'
import CodexIcon from '~icons/logos/codex'
import CodexDarkIcon from '~icons/logos/codex-dark'
import CursorIcon from '~icons/logos/cursor-icon'
import Discord from '~icons/logos/discord-icon'
import Instagram from '~icons/logos/instagram-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'
import OpenAIIcon from '~icons/logos/openai-icon'
import Reddit from '~icons/logos/reddit-icon'
import Threads from '~icons/logos/threads-icon'
import TikTok from '~icons/logos/tiktok-icon'
import X from '~icons/logos/x'
import YouTube from '~icons/logos/youtube-icon'

import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { formatReleaseDate, latestRelease } from '@/lib/latest-release'
import { useSiteCopy } from '@/lib/site-copy'

import { PublicFooter } from './public-footer'
import { PublicHeader } from './public-header'
import { PublicMaterial } from './public-material'
import { PublicProduct } from './public-product'
import { PublicScrollControl } from './public-scroll-control'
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

const stepIcons = [ServerIcon, LinkMinimalisticIcon, PenIcon, SparklesIcon]

const channels = [
    { name: 'Bluesky', Icon: Bluesky },
    { name: 'Mastodon', Icon: Mastodon },
    { name: 'X', Icon: X },
    { name: 'LinkedIn', Icon: LinkedIn },
    { name: 'Instagram', Icon: Instagram },
    { name: 'YouTube', Icon: YouTube },
    { name: 'TikTok', Icon: TikTok },
    { name: 'Threads', Icon: Threads },
    { name: 'Reddit', Icon: Reddit },
    { name: 'Discord', Icon: Discord },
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
                            {latestRelease.version ? (
                                <Link
                                    href={docs('/docs/releases')}
                                    className="home-release-pill"
                                    aria-label={copy.hero.releasePillAria(
                                        latestRelease.version,
                                        formatReleaseDate(latestRelease.released, locale)
                                    )}>
                                    <strong>v{latestRelease.version}</strong>
                                    {latestRelease.released ? (
                                        <span>
                                            {formatReleaseDate(latestRelease.released, locale)}
                                        </span>
                                    ) : null}
                                    <ArrowRightIcon size={14} aria-hidden="true" />
                                </Link>
                            ) : null}
                            <h1>
                                {copy.hero.titleFirst}
                                <br />
                                {copy.hero.titleSecond}
                            </h1>
                            <p>{copy.hero.intro}</p>
                            <div className="home-actions">
                                <Action href={docs('/docs/installation')}>
                                    {copy.hero.primaryCta}
                                </Action>
                                <Action secondary href={docs('/docs')}>
                                    {copy.hero.secondaryCta}
                                </Action>
                            </div>
                            <p className="home-release">{copy.hero.releaseSuffix}</p>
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
                                        href={docs('/docs/channels')}
                                        className="home-platforms-more">
                                        {copy.hero.channelsMore}
                                    </Link>
                                </li>
                            </ul>
                        </div>
                        <PublicProduct copy={copy.product} />
                    </section>
                    <section className="home-start" aria-labelledby="start-title">
                        <h2 id="start-title">{copy.steps.heading}</h2>
                        <ol className="home-steps" role="list">
                            {copy.steps.items.map((step, index) => {
                                const Icon = stepIcons[index]
                                if (!Icon) return null
                                return (
                                    <li key={step.title}>
                                        <article className="home-step">
                                            <Icon size={24} aria-hidden="true" />
                                            <h3>{step.title}</h3>
                                            <p>{step.summary}</p>
                                        </article>
                                    </li>
                                )
                            })}
                        </ol>
                    </section>
                    <section className="home-agent-band" aria-labelledby="agent-title">
                        <div className="home-agent-panel">
                            <h2 id="agent-title">{copy.agent.heading}</h2>
                            <ul
                                className="home-agent-logos"
                                role="list"
                                aria-label={copy.agent.logosAria}>
                                <li>
                                    <ClaudeIcon width={26} height={26} aria-hidden="true" />
                                    <span>Claude</span>
                                </li>
                                <li className="home-agent-openai">
                                    <OpenAIIcon width={24} height={24} aria-hidden="true" />
                                    <span>ChatGPT</span>
                                </li>
                                <li>
                                    <span className="home-agent-codex-light" aria-hidden="true">
                                        <CodexIcon width={24} height={24} />
                                    </span>
                                    <span className="home-agent-codex-dark" aria-hidden="true">
                                        <CodexDarkIcon width={24} height={24} />
                                    </span>
                                    <span>Codex</span>
                                </li>
                                <li>
                                    <CursorIcon width={24} height={24} aria-hidden="true" />
                                    <span>Cursor</span>
                                </li>
                                <li className="home-agent-more">
                                    <span>{copy.agent.more}</span>
                                </li>
                            </ul>
                            <p>{copy.agent.description}</p>
                            <Link href={docs('/docs/mcp')} className="home-agent-link">
                                {copy.agent.linkLabel}
                                <ArrowRightIcon size={16} aria-hidden="true" />
                            </Link>
                        </div>
                    </section>
                </div>
                <PublicStory copy={copy} locale={locale} />
            </main>
            <PublicFooter />
            <PublicScrollControl />
        </div>
    )
}
