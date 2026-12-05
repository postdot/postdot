import GitHubIcon from '~icons/ph/github-logo'

import { projectLinks, socialProfiles } from '@/lib/project-links'

import { Link } from './site-link'
import { SocialIcon } from './social-icon'

import './docs-footer.css'

/** Closes every documentation page: where to get help, the project's promises and profiles. */
export function DocsFooter() {
    return (
        <footer className="docs-footer">
            <p className="docs-footer-invite">
                Something missing, or not working as you expect?{' '}
                <a href={`${projectLinks.github}/issues/new/choose`}>Open an issue on GitHub</a>.
                Every issue gets a reply quickly, and problems are fixed in the next release.
            </p>
            <nav aria-label="Project" className="docs-footer-links">
                <Link href="/docs/help">Get help</Link>
                <Link href="/docs/stability">Stability</Link>
                <Link href="/docs/releases">Releases</Link>
                <a href={`${projectLinks.github}/security/policy`}>Security</a>
                <a href={`${projectLinks.github}/blob/main/LICENSE`}>License: AGPL-3.0</a>
            </nav>
            <div className="docs-footer-profiles">
                <a href={projectLinks.github} aria-label="Postdot on GitHub">
                    <GitHubIcon width={18} height={18} aria-hidden="true" />
                </a>
                {socialProfiles.map(profile => (
                    <a
                        key={profile.network}
                        href={profile.url}
                        aria-label={`Postdot on ${profile.label}`}>
                        <SocialIcon network={profile.network} />
                    </a>
                ))}
            </div>
        </footer>
    )
}
