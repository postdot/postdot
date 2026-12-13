import { Button } from '@postdot/ui/components/button'
import { Popover, PopoverContent, PopoverTrigger } from '@postdot/ui/components/popover'
import { useEffect, useState } from 'react'

import { PostdotLogo } from './brand'
import { GitHubStarButton } from './github-star-button'
import { PublicThemeToggle } from './public-theme-toggle'
import { PublicWordmark } from './public-wordmark'
import { Link } from './site-link'

const links = [
    { href: '/features', label: 'Product' },
    { href: '/alternatives', label: 'Alternatives' },
    { href: '/blog', label: 'Blog' },
    { href: '/docs', label: 'Documentation' },
]

export function PublicHeader() {
    const [raised, setRaised] = useState(false)
    const [menuOpen, setMenuOpen] = useState(false)
    useEffect(() => {
        const update = () => setRaised(window.scrollY > 24)
        update()
        window.addEventListener('scroll', update, { passive: true })
        return () => window.removeEventListener('scroll', update)
    }, [])
    return (
        <header className="home-header-shell" data-raised={raised}>
            <a href="#main-content" className="home-skip-link">
                Skip to content
            </a>
            <div className="home-header">
                <Link href="/" className="home-brand" aria-label="Postdot home">
                    <PostdotLogo className="home-logo" />
                    <PublicWordmark />
                </Link>
                <nav aria-label="Main navigation">
                    {links.map(link => (
                        <Link href={link.href} key={link.href}>
                            {link.label}
                        </Link>
                    ))}
                </nav>
                <div className="home-header-actions">
                    <GitHubStarButton className="home-header-star" />
                    <PublicThemeToggle />
                    <Button
                        nativeButton={false}
                        className="home-action home-header-install"
                        render={<Link href="/docs/installation" />}>
                        Install
                    </Button>
                    <div className="home-mobile-menu">
                        <Popover open={menuOpen} onOpenChange={setMenuOpen}>
                            <PopoverTrigger
                                render={<Button variant="ghost" className="home-menu-trigger" />}
                                aria-label="Menu">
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
                                <nav aria-label="Main navigation" className="home-navigation-list">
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
                                <GitHubStarButton className="home-navigation-star" />
                                <Button
                                    nativeButton={false}
                                    className="home-action home-navigation-install"
                                    render={
                                        <Link
                                            href="/docs/installation"
                                            onClick={() => setMenuOpen(false)}
                                        />
                                    }>
                                    Install
                                </Button>
                            </PopoverContent>
                        </Popover>
                    </div>
                </div>
            </div>
        </header>
    )
}
