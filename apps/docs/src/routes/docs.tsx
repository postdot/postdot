import { Outlet, createFileRoute } from '@tanstack/react-router'
import { DocsLayout } from 'fumadocs-ui/layouts/notebook'
import type { LinkItemType } from 'fumadocs-ui/layouts/shared'

import { PostdotLogo } from '@/components/brand'
import { GitHubStarButton } from '@/components/github-star-button'
import { PublicThemeToggle } from '@/components/public-theme-toggle'
import { SocialIcon } from '@/components/social-icon'
import { socialProfiles } from '@/lib/project-links'
import { source } from '@/lib/source'

export const Route = createFileRoute('/docs')({ component: DocsRoot })

const links: LinkItemType[] = [
    { text: 'Home', url: '/' },
    { text: 'Blog', url: '/blog' },
    { text: 'Alternatives', url: '/alternatives' },
    // The header shows the button from 1024 px; below, it opens the navigation drawer.
    { type: 'custom', on: 'nav', children: <GitHubStarButton /> },
    { type: 'custom', on: 'menu', children: <GitHubStarButton className="github-star-menu" /> },
    ...socialProfiles.map((profile): LinkItemType => ({
        type: 'icon',
        url: profile.url,
        text: profile.label,
        label: `Postdot on ${profile.label}`,
        icon: <SocialIcon network={profile.network} />,
        external: true,
    })),
]

function DocsRoot() {
    return (
        <DocsLayout
            tree={source.pageTree}
            tabMode="navbar"
            slots={{ themeSwitch: PublicThemeToggle }}
            nav={{
                mode: 'top',
                title: (
                    <span className="brand">
                        <PostdotLogo className="brand-mark" />
                        Postdot
                    </span>
                ),
            }}
            links={links}>
            <Outlet />
        </DocsLayout>
    )
}
