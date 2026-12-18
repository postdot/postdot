import { Outlet } from '@tanstack/react-router'
import { DocsLayout } from 'fumadocs-ui/layouts/notebook'
import type { LinkItemType } from 'fumadocs-ui/layouts/shared'

import { PostdotLogo } from '@/components/brand'
import { GitHubStarButton } from '@/components/github-star-button'
import { LanguageMenu } from '@/components/language-menu'
import { PublicThemeToggle } from '@/components/public-theme-toggle'
import { SocialIcon } from '@/components/social-icon'
import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { docsChromeFor } from '@/lib/locale-data'
import { socialProfiles } from '@/lib/project-links'
import { source } from '@/lib/source'

/**
 * Language menu of the documentation: the site switcher, so the control
 * reads the same everywhere. The notebook layout renders this slot in its
 * header and in the drawer footer; it passes an icon child the menu does
 * not need, since the menu draws its own flag.
 */
function DocsLanguageSelect() {
    return <LanguageMenu />
}

/** The menu names the active language itself, so the slot label stays empty. */
function DocsLanguageSelectText() {
    return null
}

/** Documentation layout for one language tree; English keeps `/docs`, others `/<lang>/docs`. */
export function DocsRoot({ lang }: { lang: DocsLanguage }) {
    const labels = docsChromeFor(lang)
    const links: LinkItemType[] = [
        { text: labels?.navHome ?? 'Home', url: localizePath('/', lang) },
        { text: labels?.navBlog ?? 'Blog', url: localizePath('/blog', lang) },
        {
            text: labels?.navAlternatives ?? 'Alternatives',
            url: localizePath('/alternatives', lang),
        },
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
            // Every locale is one layout: the switcher only has to move the
            // prefix of the current URL, never to mount a second page tree.
            i18n
            slots={{
                themeSwitch: PublicThemeToggle,
                languageSelect: { root: DocsLanguageSelect, text: DocsLanguageSelectText },
            }}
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
