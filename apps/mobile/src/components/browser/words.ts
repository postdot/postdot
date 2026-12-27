import type { BrowserActionEvent, BrowserPhase } from '@postdot/core/assistant-browser'

import type { BrowserProblem } from '../../lib/assistant-browser'
import type { useApp } from '../../lib/state'

type Say = ReturnType<typeof useApp>['say']

/** What the Assistant just did, in Studio's words. */
export function actionWords(event: BrowserActionEvent, say: Say): string {
    switch (event.action) {
        case 'open':
            return say('browser_caption_opened', { host: event.host ?? event.origin ?? '' })
        case 'submit':
            return say('browser_caption_submitted')
        case 'type':
            if (event.target === 'search') return say('browser_caption_typed_search')
            if (event.target === 'field') return say('browser_caption_typed_field')
            return say('browser_caption_typed')
        case 'scroll':
            return say('browser_caption_scrolled')
        case 'wait':
            return say('browser_caption_waiting')
        case 'back':
            return say('browser_caption_back')
        case 'forward':
            return say('browser_caption_forward')
        case 'reload':
            return say('browser_caption_reloaded')
        case 'upload':
            return say('browser_caption_uploaded')
        case 'press':
            return say('browser_caption_pressed', { key: event.key ?? 'Enter' })
        default:
            if (event.target === 'button') return say('browser_caption_clicked_button')
            if (event.target === 'link') return say('browser_caption_clicked_link')
            if (['field', 'search', 'select'].includes(event.target ?? ''))
                return say('browser_caption_clicked_field')
            return say('browser_caption_clicked')
    }
}

export function phaseWords(phase: BrowserPhase, place: string, say: Say): string {
    switch (phase) {
        case 'starting':
            return say('browser_state_starting')
        case 'queued':
            return say('browser_state_queued', { position: place })
        case 'queue-cancelled':
            return say('browser_state_queue_cancelled')
        case 'live-agent':
            return say('browser_state_ready')
        case 'live-acting':
            return say('assistant_browser_state_assistant')
        case 'yours':
            return say('assistant_browser_state_taken')
        case 'paused-hold':
            return say('browser_state_paused_hold')
        case 'paused-expired':
            return say('browser_state_expired')
        case 'other-tab':
            return say('assistant_browser_state_other_tab')
        case 'busy-other-conversation':
            return say('browser_busy_other')
        case 'busy-server':
            return say('browser_busy_server')
        case 'reconnecting':
            return say('browser_reconnecting')
        case 'closed-idle':
            return say('browser_closed_idle')
        case 'signed-out':
            return say('browser_signed_out_person')
        case 'labs-off':
            return say('browser_labs_off')
        case 'access-lost':
            return say('browser_access_lost')
        case 'still-frames':
            return say('browser_still_frames')
    }
}

export function problemWords(problem: BrowserProblem, say: Say): string {
    switch (problem) {
        case 'load':
            return say('browser_error_load')
        case 'stale':
            return say('browser_stale_control')
        case 'held':
            return say('browser_error_lease_held')
        case 'take':
            return say('browser_error_take_failed')
        case 'popup':
            return say('browser_popup_blocked')
        case 'failed':
            return say('assistant_browser_error')
    }
}
