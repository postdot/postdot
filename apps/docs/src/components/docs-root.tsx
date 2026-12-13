import { Outlet } from '@tanstack/react-router'
import { DocsLayout } from 'fumadocs-ui/layouts/notebook'
import type { LinkItemType } from 'fumadocs-ui/layouts/shared'

import { PostdotLogo } from '@/components/brand'
import { GitHubStarButton } from '@/components/github-star-button'
import { PublicThemeToggle } from '@/components/public-theme-toggle'
import { SocialIcon } from '@/components/social-icon'
import { deDocsChrome } from '@/lib/de-catalog'
import { esDocsChrome } from '@/lib/es-catalog'
import { frDocsChrome } from '@/lib/fr-catalog'
import type { DocsLanguage } from '@/lib/i18n'
import { itDocsChrome } from '@/lib/it-catalog'
import { nlDocsChrome } from '@/lib/nl-catalog'
import { plDocsChrome } from '@/lib/pl-catalog'
import { socialProfiles } from '@/lib/project-links'
import { ptDocsChrome } from '@/lib/pt-catalog'
import { source } from '@/lib/source'

/** Documentation layout for one language tree; English keeps `/docs`, others `/<lang>/docs`. */
export function DocsRoot({ lang }: { lang: DocsLanguage }) {
    const labels =
        lang === 'fr'
            ? frDocsChrome
            : lang === 'es'
              ? esDocsChrome
              : lang === 'de'
                ? deDocsChrome
                : lang === 'it'
                  ? itDocsChrome
                  : lang === 'pt'
                    ? ptDocsChrome
                    : lang === 'nl'
                      ? nlDocsChrome
                      : lang === 'pl'
                        ? plDocsChrome
                        : null
    const links: LinkItemType[] = [
        { text: labels?.navHome ?? 'Home', url: '/' },
        { text: labels?.navBlog ?? 'Blog', url: '/blog' },
        { text: labels?.navAlternatives ?? 'Alternatives', url: '/alternatives' },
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
    return (
        <DocsLayout
            tree={source.getPageTree(lang)}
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
