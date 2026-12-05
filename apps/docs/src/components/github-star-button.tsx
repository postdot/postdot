import { StarIcon } from '@solar-icons/react/linear/star'
import GitHubIcon from '~icons/ph/github-logo'

import { projectLinks } from '@/lib/project-links'

import './github-star-button.css'

// Read once at build time by vite.config.ts; empty when GitHub was unreachable.
const builtStars = Number.parseInt(import.meta.env.VITE_GITHUB_STARS ?? '', 10)
const stars = Number.isFinite(builtStars) && builtStars > 0 ? builtStars : null

const formatted =
    stars === null
        ? null
        : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(
              stars
          )

/** Invites readers to star the repository, with the count known at build time. */
export function GitHubStarButton({ className }: { className?: string }) {
    const label =
        stars === null
            ? 'Star Postdot on GitHub'
            : `Star Postdot on GitHub, ${stars} ${stars === 1 ? 'star' : 'stars'}`
    return (
        <a
            href={projectLinks.github}
            className={['github-star', className].filter(Boolean).join(' ')}
            aria-label={label}
            title="Star Postdot on GitHub"
            rel="noopener noreferrer">
            <span className="github-star-action">
                <GitHubIcon aria-hidden="true" />
                Star
            </span>
            {formatted && (
                <span className="github-star-count">
                    <StarIcon size={14} aria-hidden="true" />
                    {formatted}
                </span>
            )}
        </a>
    )
}
