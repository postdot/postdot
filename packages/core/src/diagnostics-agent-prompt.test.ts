/* cspell:ignore livevalue cachepass mailpass */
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
        expect(redacted).toContain('2026-12-09T09:15:00.000Z')
        expect(redacted).toContain('- [failed] database:')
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

// Each entry is a value a person may paste into the report. None of them may reach the agent.
describe('agent report redaction of pasted text', () => {
    it('removes a JSON credential value', () => {
        const redacted = redactDiagnosticsReport(
            'Connection: {"password": "hunter2", "host": "db"}'
        )
        expect(redacted).not.toContain('hunter2')
        expect(redacted).toContain('<credential removed>')
    })

    it('removes the value of an environment credential', () => {
        const redacted = redactDiagnosticsReport(
            'Environment: POSTDOT_SMTP_PASSWORD=hunter2, POSTDOT_SMTP_USER=mailer'
        )
        expect(redacted).not.toContain('hunter2')
        // The variable name is what makes the line usable, so it stays.
        expect(redacted).toContain('POSTDOT_SMTP_')
        expect(redacted).toContain('<credential removed>')
    })

    it('removes the value of a camelCase credential', () => {
        const redacted = redactDiagnosticsReport('Token refresh: refreshToken: abc123def')
        expect(redacted).not.toContain('abc123def')
        expect(redacted).toContain('<credential removed>')
    })

    it('removes a bearer token with the header that carries it', () => {
        const redacted = redactDiagnosticsReport('Request: Authorization: Bearer abc123')
        expect(redacted).not.toContain('abc123')
        expect(redacted).not.toContain('<credential removed> abc123')
        expect(redacted).toContain('<credential removed>')
    })

    it('removes a scheme credential from a non-http url', () => {
        const redacted = redactDiagnosticsReport(
            [
                '- [failed] database: postgres://postdot:pa55word@db.internal:5432/postdot refused',
                '- [failed] cache: redis://:cachepass@redis.internal:6379 gave no answer',
                '- [failed] email: smtp://mailer:mailpass@smtp.internal:587 timed out',
            ].join('\n')
        )
        for (const leaked of [
            'pa55word',
            'cachepass',
            'mailpass',
            'db.internal',
            'redis.internal',
            'smtp.internal',
        ]) {
            expect(redacted).not.toContain(leaked)
        }
        expect(redacted).toContain('[failed] database:')
        expect(redacted).toContain('<link removed>')
    })

    it('removes an IPv6 address and keeps a clock time', () => {
        const redacted = redactDiagnosticsReport(
            'Reached fe80::1c2b and 2001:db8::25 and ::1, still answering at 09:15:00'
        )
        for (const leaked of ['fe80::1c2b', '2001:db8::25', '::1']) {
            expect(redacted).not.toContain(leaked)
        }
        expect(redacted).toContain('<address removed>')
        expect(redacted).toContain('09:15:00')
    })

    it('removes a bare hostname', () => {
        const redacted = redactDiagnosticsReport('The worker could not resolve books.acme.example')
        expect(redacted).not.toContain('books.acme.example')
        expect(redacted).not.toContain('acme')
        expect(redacted).toContain('<host removed>')
    })

    it('removes a lowercase hexadecimal secret outside the build lines', () => {
        const secret = '8f14e45fceea167a5a36dedd4bea2543c1f2d3e4f5a6b7c8d9e0f1a2b3c4d5e6'
        const redacted = redactDiagnosticsReport(
            `Revision: 0123456789abcdef0123456789abcdef01234567\n- [request] request_error: session ${secret} refused`
        )
        expect(redacted).not.toContain(secret)
        expect(redacted).toContain('<value removed>')
        // The build identity on its own line is what places the build, so it stays readable.
        expect(redacted).toContain('Revision: 0123456789abcdef0123456789abcdef01234567')
    })
})
