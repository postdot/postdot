import { requestBoundary } from './auth-api'

/**
 * Official demo mode (Track B) endpoints.
 *
 * This module is imported lazily, only when a visitor actually starts or
 * resets a demo, so the anonymous `/login` bundle stays within its script
 * budget on ordinary self-hosted installations.
 */
export interface DemoWorkspaceResponse {
    readonly demoMode: true
    readonly workspace?: {
        readonly id: string
        readonly name: string
        readonly slug: string
    }
    readonly projectId: string
    readonly expiresAt: number
}

export function startDemoSession() {
    return requestBoundary<DemoWorkspaceResponse>('/api/demo/session', { method: 'POST' })
}

export function resetDemoWorkspace() {
    return requestBoundary<DemoWorkspaceResponse>('/api/demo/reset', { method: 'POST' })
}
