import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: self-hosted social media scheduler',
        description:
            'Write, adapt and schedule posts per channel in one open-source, self-hosted app. One Docker image, SQLite or PostgreSQL, and a CLI, API and MCP for agents.',
    },
    header: {
        skipToContent: 'Skip to content',
        primaryNavigation: 'Main navigation',
        home: 'Postdot home',
        menu: 'Menu',
        install: 'Install',
        product: 'Product',
        alternatives: 'Alternatives',
        blog: 'Blog',
        documentation: 'Documentation',
    },
    languageMenu: {
        label: 'Choose language',
    },
    footer: {
        home: 'Postdot home',
        documentationLinks: 'Documentation links',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studio tour',
            forAgents: 'For agents',
            questions: 'Questions',
            publishingWorkflows: 'Publishing workflows',
            alternatives: 'Alternatives',
            blog: 'Blog',
        },
        guides: {
            heading: 'Guides',
            installation: 'Installation',
            apiAndCli: 'API and CLI',
            operations: 'Operations',
            stability: 'Stability',
            help: 'Get help',
        },
        otherProjects: {
            heading: 'Other projects',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Find Postdot',
        },
        onNetwork: label => `Postdot on ${label}`,
        bottom: {
            openSource: 'Open source',
            legalNotice: 'Legal notice',
            privacy: 'Privacy',
            cookieSettings: 'Cookie settings',
        },
    },
    hero: {
        titleFirst: 'Social publishing.',
        titleSecond: 'For you and your agents.',
        intro: 'Write your next post, or let an agent prepare it. Review the content, adapt each destination and manage what goes live.',
        primaryCta: 'Self-host Postdot',
        secondaryCta: 'Explore the docs',
        releaseSuffix: 'A Docker image for Linux AMD64 and ARM64.',
        releasePillAria: (version, released) =>
            `Postdot ${version} release notes${released ? `, released ${released}` : ''}`,
        channelsAria: 'Supported channels',
        channelsMore: '+20 more',
        newIn: version => `New in v${version}`,
    },
    steps: {
        heading: 'Start with Postdot.',
        items: [
            {
                title: 'Install',
                summary: 'Run one Docker image. Your posts and media stay in a volume you back up.',
            },
            {
                title: 'Connect channels',
                summary: 'Twenty-six built-in networks, plus manual and custom HTTP channels.',
            },
            {
                title: 'Write and schedule',
                summary:
                    'Adapt text, media and time for each channel, then follow the calendar and queue.',
            },
            {
                title: 'Let agents draft',
                summary: 'Give your agent a scoped key to prepare drafts for your review.',
            },
        ],
    },
    agent: {
        heading: 'Bring your agent.',
        description: 'Connect your agent and choose which projects it can draft for.',
        linkLabel: 'Connect your agent',
        logosAria: 'Agents you can connect',
        more: 'and others',
        ask: 'Draft Friday’s post from our tide table article.',
        answer: 'Done. The draft is in your queue, waiting for you.',
    },
    product: {
        ariaLabel: 'Explore three views of Postdot Studio',
        exampleSuffix: ', using an example project',
        darkExampleSuffix: ', in dark mode, using an example project',
        tabs: {
            label: 'Studio views',
            compose: 'Compose',
            queue: 'Queue',
            calendar: 'Calendar',
        },
        views: {
            compose: {
                label: 'Prepare your next publication.',
                description: 'Prepare one post. Adapt each destination.',
                alt: 'Postdot Studio composing a post with destination previews',
            },
            queue: {
                label: 'Know what is going out.',
                description: 'Follow what is ready, scheduled or needs attention.',
                alt: 'Postdot publication queue with destination states and scheduled times',
            },
            calendar: {
                label: 'Make room for what comes next.',
                description: 'See your publications across the week ahead.',
                alt: 'Postdot publication calendar showing the publishing schedule',
            },
        },
    },
    usage: {
        heading: 'Connect your tools.',
        intro: 'Use the CLI, API, MCP or n8n to work with the same publications as Studio.',
        available: 'Available',
        future: 'Future',
        studio: {
            description: 'Write, review and schedule in your browser.',
            indexLabel: 'For the hands-on.',
            alt: 'Postdot Studio: composing a post with an X preview',
        },
        mcp: {
            description: 'Connect your agent to your installation.',
            prompt: 'Prepare next week’s posts.',
        },
        n8n: {
            description: 'Create drafts from your workflows.',
            medium: 'Workflow integration',
        },
        cli: {
            description: 'Manage publications from scripts and agents.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Replay terminal animation',
            terminalAria: 'Illustrative terminal showing an excerpt from CLI help',
            readyAria: 'Illustrative terminal showing an excerpt from CLI help',
            inputLabel: 'Illustrative terminal showing an excerpt from CLI help',
        },
        skills: {
            title: 'Agent skills',
            description: 'Install setup and publishing instructions.',
            review: 'Review',
            schedule: 'Schedule',
            publishFirst: 'Publish',
            publishSecond: 'with Postdot.',
        },
        mobile: {
            title: 'Mobile',
            description: 'Take your workspace with you.',
        },
        note: {
            mobilePlanned: 'The mobile client is planned.',
        },
    },
    capabilities: {
        heading: 'Room for every project.',
        intro: 'Your content, media and collaborators, with a place for each.',
        projects: {
            titleFirst: 'Separate projects.',
            titleSecond: 'Bring people together.',
            text: 'A workspace groups your people and projects. Each project keeps its own posts, channels and media, with access you control.',
        },
        media: {
            titleFirst: 'Your media.',
            titleSecond: 'Ready for the next post.',
            text: 'Keep images and videos in your library. Use local storage or connect your S3-compatible bucket.',
        },
        channels: {
            titleFirst: 'Built-in channels.',
            titleSecond: 'Custom options, too.',
            caption: 'Connected, manual or custom.',
        },
        expression: {
            title: 'Make it yours.',
            yourWords: 'Your words,',
            yourWay: 'your way.',
            caption: 'Text, emoji and media. Tools adapt to the network.',
        },
        languages: {
            ariaLabel:
                'Available in 21 languages: English, French, Spanish, German, Italian, Portuguese, European Portuguese, Dutch, Polish, Japanese, Simplified Chinese, Korean, Indonesian, Russian, Turkish, Vietnamese, Thai, Hindi, Arabic, Persian and Urdu. Arabic, Persian and Urdu are right to left',
            caption: '21 languages. Arabic, Persian and Urdu read right to left.',
        },
    },
    faq: {
        heading: 'Frequently asked questions.',
        items: [
            {
                question: 'Which destinations can I connect?',
                answer: 'Bluesky, Mastodon, Misskey, Pixelfed, X, LinkedIn, Facebook, Instagram, YouTube, TikTok, Threads, Telegram, Discord, Slack, Matrix, Reddit, Medium, Pinterest, DEV.to, Ghost, Hashnode, WordPress, Discourse, Lemmy, Micropub and Nostr, plus manual and custom HTTP destinations. Check the connection guides for supported content and account requirements.',
            },
            {
                question: 'Do I need developer accounts for the networks?',
                answer: 'Some platforms require your own developer application or API credentials. Their access rules and charges apply to your installation. The connection guides explain the setup for each network.',
            },
            {
                question: 'Can each network have different content?',
                answer: 'Yes. Give each channel its own text, media and schedule. You can adapt a channel version independently of the original post and any version you already published.',
            },
            {
                question: 'Can I use Postdot without an agent?',
                answer: 'Yes. Write, review and schedule your posts in Studio. If you want help with drafts, ask an administrator to enable Assistant with a hosted or local model. You can also connect your own agent through MCP, the CLI or the API.',
            },
            {
                question: 'Does an agent-created draft publish automatically?',
                answer: 'An unscheduled draft stays in your queue for review. Scheduling and delivery require separate actions and permissions. A draft-only API key lets an agent prepare content without permission to publish it.',
            },
            {
                question: 'How do people sign in?',
                answer: 'With a password, plus an authenticator app code if they turn on two-factor authentication, or with a passkey. An administrator can require two-factor for everyone and connect your own identity provider, such as Authentik or Keycloak, from Studio without editing the deployment. People join by invitation unless the administrator enables automatic accounts through single sign-on.',
            },
            {
                question: 'Can I change databases or media storage later?',
                answer: 'Yes. The image includes tools to transfer an installation between SQLite and PostgreSQL, and media between local and S3-compatible storage. Stop the servers and follow the transfer guide; changing a setting alone does not move existing data.',
            },
            {
                question: 'What if something stops working?',
                answer: 'If you administer Postdot, open Diagnostics in Studio to check the database, storage, email, sign-in provider and platforms, and see what failed recently. You can attach a report without secrets or content to your bug report. To collect traces and logs, opt in to sending them to your OpenTelemetry collector.',
            },
            {
                question: 'How do I update and back up my installation?',
                answer: 'Read the release notes before updating. Back up your database, media and deployment secrets. The installation and operations guides cover the steps for each storage setup.',
            },
        ],
    },
    closing: {
        heading: 'Run Postdot on your own server.',
        text: 'One Docker image, with SQLite or PostgreSQL and your media in a volume you back up. The CLI, API and MCP are ready for your agents.',
        agentLabel: 'Or hand it to your agent',
        copy: 'Copy',
        copied: 'Copied',
    },
}

export default copy
