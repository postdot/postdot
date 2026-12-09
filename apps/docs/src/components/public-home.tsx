import { Button } from '@postdot/ui/components/button'

import { latestRelease } from '@/lib/latest-release'

import { PublicDestinations } from './public-destinations'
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
const stages = [
    {
        title: 'Install',
        summary:
            'Run one Docker image with Compose. Your posts and media stay in a volume you back up.',
    },
    {
        title: 'Connect your channels',
        summary:
            'Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, ' +
            'DEV.to, or a channel you publish by hand.',
    },
    {
        title: 'Write and schedule',
        summary:
            'Adapt the text, media and time for each channel, then follow the calendar and queue.',
    },
    {
        title: 'Let your agent help',
        summary:
            'Give Claude Code, Codex, Claude, Grok or n8n a project-scoped key to prepare drafts for review.',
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
                            <h1>
                                Social publishing.
                                <br />
                                For you and your agents.
                            </h1>
                            <p>
                                Write your next post, or let an agent prepare it. Review the
                                content, adapt each destination and manage what goes live.
                            </p>
                            <div className="home-actions">
                                <Action href="/docs/installation">Self-host Postdot</Action>
                                <Action secondary href="/docs">
                                    Explore the docs
                                </Action>
                            </div>
                            <ol className="home-path" aria-label="Start with Postdot">
                                {stages.map((stage, index) => (
                                    <li key={stage.title}>
                                        <span className="home-path-step" aria-hidden="true">
                                            {index + 1}
                                        </span>
                                        <span className="home-path-text">
                                            <strong>{stage.title}.</strong> {stage.summary}
                                        </span>
                                    </li>
                                ))}
                            </ol>
                            <p className="home-agent">
                                <strong>Connect your agent.</strong> Point your MCP client at your
                                Postdot address with a key limited to drafting.{' '}
                                <Link href="/docs/mcp">Set it up</Link>
                            </p>
                            <p className="home-release">
                                <Link href="/docs/releases">
                                    <strong>{latestRelease.version}</strong>
                                    {latestRelease.released ? `, ${latestRelease.released}` : ''}
                                </Link>
                                . A Docker image for Linux AMD64 and ARM64.
                            </p>
                        </div>
                        <PublicProduct />
                    </section>
                    <PublicDestinations />
                </div>
                <PublicStory />
            </main>
            <PublicFooter />
            <PublicScrollControl />
        </div>
    )
}
