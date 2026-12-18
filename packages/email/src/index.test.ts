import { describe, expect, it } from 'bun:test'

import { render } from '@react-email/render'

import {
    renderPostdotEmailVerificationEmail,
    renderPostdotOrganizationInvitationEmail,
    renderPostdotPasswordResetEmail,
    renderPostdotPublicationOutcomeEmail,
} from './index'
import EmailVerificationEmailPreview from './templates/EmailVerificationEmail'
import OrganizationInvitationEmailPreview from './templates/OrganizationInvitationEmail'
import PasswordResetEmailPreview from './templates/PasswordResetEmail'

describe('Postdot email templates', () => {
    it('lays an Arabic alert out right to left in its own faces', async () => {
        const result = await renderPostdotPublicationOutcomeEmail({
            email: 'recipient@example.test',
            title: 'موافقة العميل',
            body: 'موافقة على صباح المرفأ من كاميل رو.',
            url: 'https://app.example.test/dashboard/projects/p1/publications/pub1',
            lang: 'ar',
            dir: 'rtl',
        })

        expect(result.html).toContain('<html dir="rtl" lang="ar">')
        expect(result.html).toContain('Noto Sans Arabic')
        // A right-to-left reader gets faces their mail client already has, never a Latin webfont.
        expect(result.html).not.toContain('recursive-latin')
        expect(result.html).toContain('موافقة على صباح المرفأ من كاميل رو.')
    })

    it('renders a safe invitation with HTML and plain-text alternatives', async () => {
        const result = await renderPostdotOrganizationInvitationEmail({
            email: 'member@example.test',
            role: 'viewer',
            organizationName: 'Project <one>',
            inviterName: 'Project Owner & team',
            expiresAt: new Date('2026-09-18T12:00:00.000Z'),
            invitationURL: 'https://app.example.test/invite?id=one&source=email',
        })

        expect(result.to).toBe('member@example.test')
        expect(result.subject).toBe('Invitation to join Project <one> on Postdot')
        expect(result.html).toContain('Project &lt;one&gt;')
        expect(result.html).toContain('Project Owner &amp; team')
        expect(result.html).toContain('Recursive Variable')
        expect(result.html).toContain('viewBox="0 0 128 128"')
        expect(result.html).toContain('border-radius:6px')
        expect(result.html).toContain('0 2px 4px rgba(24, 24, 27, 0.04)')
        expect(result.html).not.toContain('background-color:#121210')
        expect(result.html).toContain(
            'href="https://app.example.test/invite?id=one&amp;source=email"'
        )
        expect(result.text).toContain('INVITATION TO JOIN PROJECT <ONE> ON POSTDOT')
        expect(result.text).toContain('https://app.example.test/invite?id=one&source=email')
    })

    it('renders account verification and reset subjects and actions', async () => {
        const [verification, reset] = await Promise.all([
            renderPostdotEmailVerificationEmail({
                user: { email: 'member@example.test', name: 'Member' },
                url: 'https://api.example.test/verify?token=verification-1',
            }),
            renderPostdotPasswordResetEmail({
                user: { email: 'member@example.test', name: 'Member' },
                url: 'https://api.example.test/reset?token=reset-1',
            }),
        ])

        expect(verification.subject).toBe('Verify your Postdot email address')
        expect(verification.html).toContain('Verify email address')
        expect(verification.text).toContain('https://api.example.test/verify?token=verification-1')
        expect(reset.subject).toBe('Reset your Postdot password')
        expect(reset.html).toContain('Reset password')
        expect(reset.text).toContain('https://api.example.test/reset?token=reset-1')
    })

    it('renders preview entrypoints without runtime props', async () => {
        const [verification, invitation, reset] = await Promise.all([
            render(EmailVerificationEmailPreview()),
            render(OrganizationInvitationEmailPreview()),
            render(PasswordResetEmailPreview()),
        ])

        expect(verification).toContain('Alex Martin')
        expect(invitation).toContain('Postdot Studio')
        expect(invitation).toContain('Accept invitation')
        expect(reset).toContain('Reset your Postdot password')
    })
})
