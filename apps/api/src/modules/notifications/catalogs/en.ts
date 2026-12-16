import type { LocaleText } from '../messages'

export const catalogEn: LocaleText = {
    "approval_waiting": {
        "title": "Approval requested",
        "body": "{post} on {channel} is waiting for your approval.",
        "genericBody": "A publication is waiting for your approval."
    },
    "publication_failed": {
        "title": "Publication failed",
        "body": "{post} on {channel} failed to publish.",
        "genericBody": "A publication failed to publish."
    },
    "manual_due": {
        "title": "Publication due",
        "body": "{post} on {channel} is due. Publish it by hand now.",
        "genericBody": "A manual publication is due. Publish it by hand now."
    },
    "test": {
        "title": "Postdot test alert",
        "body": "This is a test alert from Postdot."
    }
}
