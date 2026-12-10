/* cspell:ignore livevalue */
import { describe, expect, it } from 'bun:test'

import { buildAgentReportPrompt, redactDiagnosticsReport } from './diagnostics-agent-prompt'

const digest = 'sha256:9c2f1a8b7d6e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a'

const report = `Postdot Diagnostics Report
==========================
Generated at: 2026-12-09T09:15:00.000Z
Version: 0.2.0
Revision: 0123456789abcdef0123456789abcdef01234567
Image digest: ${digest}

Configuration
-------------
Database: sqlite
Media storage: local

Live checks
-----------
- [failed] database: The database refused a write (disk full at /var/lib/postdot/data)

Recent problems (2)
-------------------
- 2026-12-09T09:10:00.000Z [email] smtp_rejected: Rejected mail for alice.secret@acme.example
- 2026-12-09T09:12:00.000Z [webhook] delivery_failed: POST https://hooks.acme.example/cb?token=abc123
- 2026-12-09T09:13:00.000Z [worker] worker_error: A background task encountered an error for token=postdot_pat_livevalue
- 2026-12-09T09:14:00.000Z [request] request_error: Request failed on 10.0.0.14 with key sk_live_abc123def456
- 2026-12-09T09:15:00.000Z [media] media_error: Upload session AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA rejected`

describe('agent report prompt', () => {
    it('removes secrets and personal data from the report text', () => {
        const redacted = redactDiagnosticsReport(report)
        for (const secret of [
            'alice.secret@acme.example',
            'hooks.acme.example',
            'token=abc123',
            '/var/lib/postdot/data',
            'postdot_pat_livevalue',
            '10.0.0.14',
            'sk_live_abc123def456',
            'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
        ]) {
            expect(redacted).not.toContain(secret)
        }
        expect(redacted).toContain('<address removed>')
        expect(redacted).toContain('<link removed>')
        expect(redacted).toContain('<path removed>')
        expect(redacted).toContain('<key removed>')
        expect(redacted).toContain('<credential removed>')
    })

    it('keeps what makes the report useful', () => {
        const redacted = redactDiagnosticsReport(report)
        expect(redacted).toContain('Version: 0.2.0')
        expect(redacted).toContain('Revision: 0123456789abcdef0123456789abcdef01234567')
        expect(redacted).toContain(digest)
        expect(redacted).toContain('Database: sqlite')
        expect(redacted).toContain('The database refused a write')
    })

    it('writes a short prompt that asks before anything public', () => {
        const prompt = buildAgentReportPrompt(report)
        const lines = prompt.split('\n')
        expect(lines[0]).toBe('Here is my Postdot diagnostics report. Help me fix what it shows.')
        expect(prompt).toContain('ask before you post or send anything')
        expect(prompt).toContain('Never add post content, project or channel names')
        expect(prompt).toContain('postdot-troubleshoot')
        expect(prompt).toContain('Report:')
        expect(prompt.trimEnd().endsWith('Upload session')).toBe(false)
        expect(prompt).toContain('Version: 0.2.0')
        expect(prompt).not.toContain('alice.secret@acme.example')
        expect(prompt).not.toContain('postdot_pat_livevalue')
        // The prompt stays short enough to paste into a chat box.
        expect(prompt.length).toBeLessThan(4000)
    })
})
