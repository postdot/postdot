import blueskyIcon from '@iconify-icons/logos/bluesky'
import instagramIcon from '@iconify-icons/logos/instagram-icon'
import linkedinIcon from '@iconify-icons/logos/linkedin-icon'
import xIcon from '@iconify-icons/logos/x'

// The sign-in illustration loads only the logos it shows.
export const dispatchExampleDestinations = [
    { name: 'X', icon: xIcon, state: 'published' },
    { name: 'LinkedIn', icon: linkedinIcon, state: 'queued' },
    { name: 'Instagram', icon: instagramIcon, state: 'review' },
    { name: 'Bluesky', icon: blueskyIcon, state: 'draft' },
] as const
