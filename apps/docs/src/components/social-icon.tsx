import LinkedInIcon from '~icons/ph/linkedin-logo'
import XIcon from '~icons/ph/x-logo'
import YouTubeIcon from '~icons/ph/youtube-logo'

import type { SocialNetwork } from '@/lib/project-links'

const icons = { x: XIcon, youtube: YouTubeIcon, linkedin: LinkedInIcon }

/** Monochrome network mark that follows the surrounding text colour. */
export function SocialIcon({ network, size = 18 }: { network: SocialNetwork; size?: number }) {
    const Icon = icons[network]
    return <Icon width={size} height={size} aria-hidden="true" />
}
