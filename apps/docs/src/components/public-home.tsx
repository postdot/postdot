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
import Discord from '~icons/logos/discord-icon'
import Facebook from '~icons/logos/facebook'
import Instagram from '~icons/logos/instagram-icon'
import LinkedIn from '~icons/logos/linkedin-icon'
import Mastodon from '~icons/logos/mastodon-icon'
import OpenAIIcon from '~icons/logos/openai-icon'
import Telegram from '~icons/logos/telegram'
import X from '~icons/logos/x'
import YouTube from '~icons/logos/youtube-icon'

import { latestRelease } from '@/lib/latest-release'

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

const platforms = [
    { name: 'Bluesky', Icon: Bluesky },
    { name: 'Mastodon', Icon: Mastodon },
    { name: 'X', Icon: X },
    { name: 'LinkedIn', Icon: LinkedIn },
    { name: 'Facebook', Icon: Facebook },
    { name: 'Instagram', Icon: Instagram },
    { name: 'YouTube', Icon: YouTube },
    { name: 'Telegram', Icon: Telegram },
    { name: 'Discord', Icon: Discord },
]

const steps = [
    {
        title: 'Install',
        summary: 'Run one Docker image. Your posts and media stay in a volume you back up.',
        Icon: ServerIcon,
    },
    {
        title: 'Connect channels',
        summary: 'Ten built-in networks, plus manual and custom HTTP channels.',
        Icon: LinkMinimalisticIcon,
    },
    {
        title: 'Write and schedule',
        summary: 'Adapt text, media and time for each channel, then follow the calendar and queue.',
        Icon: PenIcon,
    },
    {
        title: 'Let agents draft',
        summary: 'Give your agent a scoped key to prepare drafts for your review.',
        Icon: SparklesIcon,
    },
]

export function PublicHome() {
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
                                    href="/docs/releases"
                                    className="home-release-pill"
                                    aria-label={`Postdot ${latestRelease.version} release notes${
                                        latestRelease.released
                                            ? `, released ${latestRelease.released}`
                                            : ''
                                    }`}>
                                    <strong>v{latestRelease.version}</strong>
                                    {latestRelease.released ? (
                                        <span>{latestRelease.released}</span>
                                    ) : null}
                                    <ArrowRightIcon size={14} aria-hidden="true" />
                                </Link>
                            ) : null}
                            <h1>
                                Social publishing.
                                <br />
                                For you and your agents.
                            </h1>
                            <p>
                                Self-hosted social publishing: write once, adapt for each channel,
                                and schedule from one place.
                            </p>
                            <div className="home-actions">
                                <Action href="/docs/installation">Self-host Postdot</Action>
                                <Action secondary href="/docs">
                                    Explore the docs
                                </Action>
                            </div>
                            <ul
                                className="home-platforms"
                                role="list"
                                aria-label="Supported channels">
                                {platforms.map(provider => (
                                    <li
                                        key={provider.name}
                                        className={
                                            provider.name === 'X'
                                                ? 'home-provider-x'
                                                : provider.name === 'Instagram'
                                                  ? 'home-provider-instagram'
                                                  : undefined
                                        }>
                                        <provider.Icon width={20} height={20} aria-hidden="true" />
                                        <span>{provider.name}</span>
                                    </li>
                                ))}
                                <li>
                                    <span className="home-dev-mark" aria-hidden="true">
                                        DEV
                                    </span>
                                    <span>DEV.to</span>
                                </li>
                            </ul>
                        </div>
                        <PublicProduct />
                    </section>
                    <section className="home-start" aria-labelledby="start-title">
                        <h2 id="start-title">Start with Postdot.</h2>
                        <ol className="home-steps" role="list">
                            {steps.map(step => (
                                <li key={step.title}>
                                    <article className="home-step">
                                        <step.Icon size={24} aria-hidden="true" />
                                        <h3>{step.title}</h3>
                                        <p>{step.summary}</p>
                                    </article>
                                </li>
                            ))}
                        </ol>
                    </section>
                    <section className="home-agent-band" aria-labelledby="agent-title">
                        <div className="home-agent-panel">
                            <h2 id="agent-title">Bring your agent.</h2>
                            <ul
                                className="home-agent-logos"
                                role="list"
                                aria-label="Agents you can connect">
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
                            </ul>
                            <p>
                                Add your Postdot address to your agent, sign in, and review every
                                draft before it publishes.
                            </p>
                            <Link href="/docs/mcp" className="home-agent-link">
                                Connect your agent
                                <ArrowRightIcon size={16} aria-hidden="true" />
                            </Link>
                        </div>
                    </section>
                </div>
                <PublicStory />
            </main>
            <PublicFooter />
            <PublicScrollControl />
        </div>
    )
}
