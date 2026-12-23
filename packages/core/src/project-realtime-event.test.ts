import { expect, test } from 'bun:test'

import { projectRealtimeEventSubject } from './project-realtime-event'

test('a change is announced under its own subject, credentials are not', () => {
    expect(projectRealtimeEventSubject('post.deleted')).toBe('post')
    expect(projectRealtimeEventSubject('publication.settings_changed')).toBe('publication')
    expect(projectRealtimeEventSubject('idea.created')).toBe('post')
    expect(projectRealtimeEventSubject('post_comment.created')).toBe('post_comment')
    expect(projectRealtimeEventSubject('publisher.connected')).toBe('publisher')
    expect(projectRealtimeEventSubject('publisher.secret_rotated')).toBeNull()
    expect(projectRealtimeEventSubject('webhook.paused')).toBeNull()
    expect(projectRealtimeEventSubject('constructor.x')).toBeNull()
    expect(projectRealtimeEventSubject('post')).toBeNull()
})
