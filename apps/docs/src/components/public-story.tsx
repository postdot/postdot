import { Accordion as FAQItem, Accordions as FAQ } from 'fumadocs-ui/components/accordion'

import { PublicCapabilities } from './public-capabilities'
import { PublicEntrance } from './public-entrance'
import { UsageGallery } from './usage-study'

const questions = [
    {
        title: 'Which destinations can I connect?',
        answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse and Micropub, plus manual and custom HTTP destinations. Check the connection guides for supported content and account requirements.',
    },
    {
        title: 'Do I need developer accounts for the networks?',
        answer: 'Some platforms require your own developer application or API credentials. Their access rules and charges apply to your installation. The connection guides explain the setup for each network.',
    },
    {
        title: 'Can each network have different content?',
        answer:
            'Yes. Give each channel its own text, media and schedule. ' +
            'You can adapt a channel version independently of the original post ' +
            'and any version you already published.',
    },
    {
        title: 'Can I use Postdot without an agent?',
        answer:
            'Yes. Write, review and schedule your posts in Studio. If you want help with ' +
            'drafts, ask an administrator to enable Assistant with a hosted or local model. ' +
            'You can also connect your own agent through MCP, the CLI or the API.',
    },
    {
        title: 'Does an agent-created draft publish automatically?',
        answer: 'An unscheduled draft stays in your queue for review. Scheduling and delivery require separate actions and permissions. A draft-only API key lets an agent prepare content without permission to publish it.',
    },
    {
        title: 'How do people sign in?',
        answer: 'With a password, plus an authenticator app code if they turn on two-factor authentication, or with a passkey. An administrator can require two-factor for everyone and connect your own identity provider, such as Authentik or Keycloak, from Studio without editing the deployment. People join by invitation unless the administrator enables automatic accounts through single sign-on.',
    },
    {
        title: 'Can I change databases or media storage later?',
        answer: 'Yes. The image includes tools to transfer an installation between SQLite and PostgreSQL, and media between local and S3-compatible storage. Stop the servers and follow the transfer guide; changing a setting alone does not move existing data.',
    },
    {
        title: 'What if something stops working?',
        answer:
            'If you administer Postdot, open Diagnostics in Studio to check the database, ' +
            'storage, email, sign-in provider and platforms, and see what failed recently. ' +
            'You can attach a report without secrets or content to your bug report. ' +
            'To collect traces and logs, opt in to sending them to your OpenTelemetry collector.',
    },
    {
        title: 'How do I update and back up my installation?',
        answer: 'Read the release notes before updating. Back up your database, media and deployment secrets. The installation and operations guides cover the steps for each storage setup.',
    },
]

export function PublicStory() {
    return (
        <div className="home-product-story">
            <UsageGallery embedded />
            <PublicCapabilities />
            <section
                id="questions"
                className="home-chapter home-questions"
                aria-labelledby="questions-title">
                <PublicEntrance kind="copy" className="home-questions-intro">
                    <h2 id="questions-title">Frequently asked questions.</h2>
                </PublicEntrance>
                <FAQ className="home-faq" multiple>
                    {questions.map((question, index) => (
                        <FAQItem
                            key={question.title}
                            title={question.title}
                            value={String(index)}
                            className="home-faq-item">
                            {question.answer}
                        </FAQItem>
                    ))}
                </FAQ>
            </section>
        </div>
    )
}
