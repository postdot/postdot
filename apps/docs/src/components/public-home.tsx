import { Button } from '@postdot/ui/components/button'

import { type DocsLanguage, localizePath } from '@/lib/i18n'
import { latestRelease } from '@/lib/latest-release'
import { useSiteCopy } from '@/lib/site-copy'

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
                            <p>{copy.hero.intro}</p>
                            <div className="home-actions">
                                <Action href={docs('/docs/installation')}>
                                    {copy.hero.primaryCta}
                                </Action>
                                <Action secondary href={docs('/docs')}>
                                    {copy.hero.secondaryCta}
                                </Action>
                            </div>
                            <p className="home-release">
                                <Link href={docs('/docs/releases')}>
                                    <strong>{latestRelease.version}</strong>
                                    {latestRelease.released ? `, ${latestRelease.released}` : ''}
                                </Link>
                                {copy.hero.releaseSuffix}
                            </p>
                        </div>
                        <PublicProduct copy={copy.product} />
                    </section>
                    <PublicDestinations copy={copy.destinations} />
                </div>
                <PublicStory copy={copy} locale={locale} />
            </main>
            <PublicFooter />
            <PublicScrollControl />
        </div>
    )
}
