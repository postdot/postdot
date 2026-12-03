import blueskyIcon from '@iconify-icons/logos/bluesky'
import devIcon from '@iconify-icons/logos/dev-icon'
import discordIcon from '@iconify-icons/logos/discord-icon'
import facebookIcon from '@iconify-icons/logos/facebook'
import instagramIcon from '@iconify-icons/logos/instagram-icon'
import linkedinIcon from '@iconify-icons/logos/linkedin-icon'
import mastodonIcon from '@iconify-icons/logos/mastodon-icon'
import telegramIcon from '@iconify-icons/logos/telegram'
import xIcon from '@iconify-icons/logos/x'
import youtubeIcon from '@iconify-icons/logos/youtube-icon'

export const channelIcons = {
    bluesky: blueskyIcon,
    devto: devIcon,
    discord: discordIcon,
    facebook: facebookIcon,
    instagram: instagramIcon,
    telegram: telegramIcon,
    linkedin: linkedinIcon,
    mastodon: mastodonIcon,
    x: xIcon,
    youtube: youtubeIcon,
} as const

export const dispatchExampleDestinations = [
    { name: 'X', icon: xIcon, state: 'published' },
    { name: 'LinkedIn', icon: linkedinIcon, state: 'queued' },
    { name: 'Instagram', icon: instagramIcon, state: 'review' },
    { name: 'Bluesky', icon: blueskyIcon, state: 'draft' },
] as const
