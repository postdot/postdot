import * as m from '@/paraglide/messages.js'

import type { PersonalChannelDescriptor } from '../ntfy/personal-channel'

/**
 * Mobile app channel (ADR-115). There is nothing to type in: the app
 * registers its own device and key on sign-in, so this descriptor has no
 * fields and only explains where alerts go. The server hides the channel
 * entirely until the signed-in user has a registered device.
 */
export const mobilePersonalChannel: PersonalChannelDescriptor = {
    id: 'mobile',
    kind: 'form',
    label: m.personal_notifications_channel_mobile_label,
    fields: [],
    summary: () => m.personal_notifications_mobile_summary(),
}
