import { useRouterState } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import GitHubIcon from '~icons/ph/github-logo'

import { requestConsentPrompt } from '@/lib/consent'
import { localeFromPathname, localizePath } from '@/lib/i18n'
import { projectLinks, socialProfiles } from '@/lib/project-links'
import { useSiteCopy } from '@/lib/site-copy'

import { PostdotLogo } from './brand'
import { CookieIcon } from './cookie-icon'
import { PublicMaterial } from './public-material'
import { PublicWordmark } from './public-wordmark'
import { Link } from './site-link'
import { SocialIcon } from './social-icon'

/** `opening` starts the scene the footer ends: one material, one last request, then the links. */
export function PublicFooter({ opening }: { readonly opening?: ReactNode }) {
    const pathname = useRouterState({ select: state => state.location.pathname })
    const locale = localeFromPathname(pathname)
    const copy = useSiteCopy(locale).footer
    const home = (anchor: string) => localizePath(`/${anchor}`, locale)
    const docs = (slug: string) => localizePath(`/docs/${slug}`, locale)
    return (
        <footer className="home-footer">
            <PublicMaterial footer />
            {opening}
            <div className="home-footer-content">
                <Link
                    href={localizePath('/', locale)}
                    className="home-footer-mark"
                    aria-label={copy.home}>
                    <PostdotLogo className="home-footer-logo" />
                </Link>
                <nav aria-label={copy.documentationLinks} className="home-footer-nav">
                    <div>
                        <h2>{copy.postdot.heading}</h2>
                        <Link href={home('#product')}>{copy.postdot.studio}</Link>
                        <Link href={home('#studio-tour')}>{copy.postdot.studioTour}</Link>
                        <Link href={home('#automation')}>{copy.postdot.forAgents}</Link>
                        <Link href={home('#questions')}>{copy.postdot.questions}</Link>
                        <Link href={localizePath('/features', locale)}>
                            {copy.postdot.publishingWorkflows}
                        </Link>
                        <Link href={localizePath('/alternatives', locale)}>
                            {copy.postdot.alternatives}
                        </Link>
                        <Link href={localizePath('/blog', locale)}>{copy.postdot.blog}</Link>
                    </div>
                    <div>
                        <h2>{copy.guides.heading}</h2>
                        <Link href={docs('installation')}>{copy.guides.installation}</Link>
                        <Link href={docs('automation')}>{copy.guides.apiAndCli}</Link>
                        <Link href={docs('operations')}>{copy.guides.operations}</Link>
                        <Link href={docs('stability')}>{copy.guides.stability}</Link>
                        <Link href={docs('help')}>{copy.guides.help}</Link>
                    </div>
                    <div>
                        <h2>{copy.otherProjects.heading}</h2>
                        <Link href="https://solar-icons.dev/?utm_source=postdot.app&utm_medium=footer">
                            {copy.otherProjects.solarIcons}
                        </Link>
                        <Link href="https://ratelock-docs.vercel.app/?utm_source=postdot.app&utm_medium=footer">
                            {copy.otherProjects.ratelock}
                        </Link>
                    </div>
                    <div className="home-footer-social">
                        <h2>{copy.findPostdot.heading}</h2>
                        <a
                            href={projectLinks.github}
                            className="home-footer-social-link"
                            rel="noopener noreferrer">
                            <GitHubIcon width="20" height="20" aria-hidden="true" />
                            GitHub
                        </a>
                        {socialProfiles.map(profile => (
                            <a
                                key={profile.network}
                                href={profile.url}
                                className="home-footer-social-link"
                                rel="noopener noreferrer"
                                aria-label={copy.onNetwork(profile.label)}>
                                <SocialIcon network={profile.network} size={20} />
                                {profile.label}
                            </a>
                        ))}
                    </div>
                </nav>
            </div>

            <div className="home-footer-bottom">
                <span>© 2026 Hakim Saoudi</span>
                <span>{copy.bottom.openSource}</span>
                <Link href={localizePath('/legal', locale)}>{copy.bottom.legalNotice}</Link>
                <Link href={localizePath('/privacy', locale)}>{copy.bottom.privacy}</Link>
                <button type="button" className="home-footer-link" onClick={requestConsentPrompt}>
                    <CookieIcon size={14} />
                    {copy.bottom.cookieSettings}
                </button>
            </div>
            <div className="home-footer-signature" aria-hidden="true">
                <PublicWordmark />
            </div>
        </footer>
    )
}
