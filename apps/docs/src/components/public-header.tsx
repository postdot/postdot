import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { useRouterState } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { isLocalizablePathname, localeFromPathname, localizePath } from '@/lib/i18n'
import { useSiteCopy } from '@/lib/site-copy'

import { PostdotLogo } from './brand'
import { GitHubStarButton } from './github-star-button'
import { LanguageMenu } from './language-menu'
import { PublicThemeToggle } from './public-theme-toggle'
import { PublicWordmark } from './public-wordmark'
import { Link } from './site-link'

export function PublicHeader() {
    const [raised, setRaised] = useState(false)
    const [menuOpen, setMenuOpen] = useState(false)
    const pathname = useRouterState({ select: state => state.location.pathname })
    const locale = localeFromPathname(pathname)
    const copy = useSiteCopy(locale).header
    // English-only pages have no localized twin to switch to, so the menu
    // only renders where switching lands on a real localized page.
    const showLanguageMenu = isLocalizablePathname(pathname)
    useEffect(() => {
        const update = () => setRaised(window.scrollY > 24)
        update()
        window.addEventListener('scroll', update, { passive: true })
        return () => window.removeEventListener('scroll', update)
    }, [])
    const links = [
        { href: '/features', label: copy.product },
        { href: '/alternatives', label: copy.alternatives },
        { href: '/blog', label: copy.blog },
        // Only the documentation tree is localized; the public sections
        // above keep their English address in every language.
        { href: localizePath('/docs', locale), label: copy.documentation },
    ]
    return (
        <header className="home-header-shell" data-raised={raised}>
            <a href="#main-content" className="home-skip-link">
                {copy.skipToContent}
            </a>
            <div className="home-header">
                <Link
                    href={localizePath('/', locale)}
                    className="home-brand"
                    aria-label={copy.home}>
                    <PostdotLogo className="home-logo" />
                    <PublicWordmark />
                </Link>
                <nav aria-label={copy.primaryNavigation}>
                    {links.map(link => (
                        <Link href={link.href} key={link.href}>
                            {link.label}
                        </Link>
                    ))}
                </nav>
                <div className="home-header-actions">
                    <GitHubStarButton className="home-header-star" />
                    {showLanguageMenu ? <LanguageMenu className="home-header-language" /> : null}
                    <PublicThemeToggle />
                    <Button
                        nativeButton={false}
                        className="home-action home-header-install"
                        render={<Link href={localizePath('/docs/installation', locale)} />}>
                        {copy.install}
                    </Button>
                    <div className="home-mobile-menu">
                        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                            <PopoverTrigger
                                render={<Button variant="ghost" className="home-menu-trigger" />}
                                aria-label={copy.menu}>
                                <span className="home-burger" aria-hidden="true">
                                    <i />
                                    <i />
                                    <i />
                                </span>
                            </PopoverTrigger>
                            <PopoverContent
                                align="end"
                                sideOffset={10}
                                className="home-navigation-popup">
                                <nav
                                    aria-label={copy.primaryNavigation}
                                    className="home-navigation-list">
                                    {links.map(link => (
                                        <Link
                                            href={link.href}
                                            key={link.href}
                                            className="home-navigation-item"
                                            onClick={() => setMenuOpen(false)}>
                                            {link.label}
                                        </Link>
                                    ))}
                                </nav>
                                {showLanguageMenu ? (
                                    <div className="home-navigation-locale">
                                        <LanguageMenu />
                                    </div>
                                ) : null}
                                <GitHubStarButton className="home-navigation-star" />
                                <Button
                                    nativeButton={false}
                                    className="home-action home-navigation-install"
                                    render={
                                        <Link
                                            href={localizePath('/docs/installation', locale)}
                                            onClick={() => setMenuOpen(false)}
                                        />
                                    }>
                                    {copy.install}
                                </Button>
                            </PopoverContent>
                        </Popover>
                    </div>
                </div>
            </div>
        </header>
    )
}
