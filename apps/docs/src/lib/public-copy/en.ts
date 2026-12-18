import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Measurements, publishing workflows and the choices behind Postdot.',
            },
            alternatives: {
                title: 'Alternatives',
                description:
                    'Compare social media publishing tools by their workflows, teams, integrations and ownership.',
                indexTitle: 'Social media publishing alternatives',
                indexDescription:
                    'Compare Postdot with Postiz, Mixpost and PostFast on projects, shared channels, teams, languages, automation, platforms and ownership.',
            },
            features: {
                title: 'Publishing with Postdot',
                description:
                    'One workspace for your publishing, from manual channels to agent workflows.',
            },
        },
        rssFeed: 'RSS feed',
        readArticle: 'Read article',
        readMore: 'Read more',
        home: 'Home',
        breadcrumb: 'Breadcrumb',
        byAuthor: name => `By ${name}`,
        reviewed: 'Reviewed ',
        readAsMarkdown: 'Read as Markdown',
        onThisPage: 'On this page',
        onThisPageLabel: 'On this page',
        installPostdot: 'Install Postdot',
        comparisonTableLabel: 'Comparison table',
        jumpsLabel: 'Comparison sections',
        whichToolFits: 'Which tool fits?',
        atAGlance: 'At a glance',
    },
    alternativesIndex: {
        intro: 'Compare Postdot with Postiz, Mixpost and PostFast on the work you do: planning publications, sharing destinations, managing people and connecting your tools.',
        vsTitle: name => `Postdot vs ${name}`,
        compareCta: name => `Compare Postdot and ${name}`,
        methodHeading: 'The same questions, different decisions',
        methodFirst:
            'Every comparison covers projects and teams, shared and manual channels, platform support, languages, automation, ownership and operation. The analysis then looks at what those differences change for your work.',
        methodSecond:
            'Postdot brings workspaces, projects and reusable channels into one publishing plan. Collaborators can work in English, French, Spanish or German, prepare drafts with agents or n8n, and finish manual publications alongside automated ones.',
        methodTryBefore: 'Read the ',
        methodGuideLink: 'first-publication guide',
        methodTryMiddle: ' to try the workflow, or ',
        methodFeaturesLink: 'explore publishing with Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Which tool fits your workflow?',
        choosePostdot: 'Choose Postdot for',
        chooseFor: name => `Choose ${name} for`,
        tryHeading: 'Try Postdot on your own machine',
        tryBody:
            'One Docker container, with your posts and media in one volume. Install it in a few commands, add a manual channel and plan your next post before you connect any account.',
        tryInstall: 'Install Postdot',
        tryNetworks: 'Supported networks',
        tryAlt: 'Postdot Studio: one post prepared for four channels, with a preview for each',
        compareHeading: 'Compare the workflows',
        caption: 'Documented capabilities and editions. Each cell links to its source.',
        scrollHint: 'Scroll the table horizontally to compare editions.',
        capability: 'Capability',
        source: 'Source',
        sourceAria: (column, dimension) => `Source: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot and ${name}: capabilities by edition`,
        matrixAria: name => `${name} capability comparison`,
        readingNote:
            'On a narrow screen, scroll the table to compare columns. “Not confirmed” identifies a capability we have not established from the reviewed documentation.',
    },
    legalPage: {
        lastUpdated: 'Last updated',
    },
    legal: {
        title: 'Legal notice',
        description: 'Publisher and hosting information for the Postdot website.',
        updated: 'October 23, 2026',
        publisherHeading: 'Publisher',
        publisherBefore: 'The website postdot.app is published by ',
        publisherAfter: ', who is also the publication director. Contact: ',
        hostingHeading: 'Hosting',
        softwareHeading: 'Software and content',
        softwareBefore:
            'Postdot is open source under the AGPL-3.0-only license; the source code is available at ',
        softwareAfter:
            '. Third party licenses and notices are kept in the repository. The name, logo and texts of this website are not covered by that license unless stated otherwise.',
        personalHeading: 'Personal data',
        personalBefore: 'See the ',
        personalLink: 'privacy policy',
        personalAfter: ' for what the website collects and how to control it.',
    },
    privacy: {
        title: 'Privacy policy',
        description: 'What the Postdot website collects, why, and how to control it.',
        updated: 'October 23, 2026',
        introFirst:
            'This policy covers the Postdot website and documentation at postdot.app. A self-hosted installation sends browser error reports only if its administrator enables them and chooses a tracker.',
        introBefore: 'For the software, read ',
        introLinkFirst: 'Application data and privacy',
        introMiddle: ' and ',
        introLinkSecond: 'Delete application data',
        introAfter:
            '. The operator of your installation provides its own policy and handles its data requests.',
        responsibleHeading: 'Who is responsible',
        responsibleAfter:
            ' publishes the site and is responsible for the data described here. Contact: ',
        audienceHeading: 'Audience measurement',
        audienceBefore: 'The site measures visits with ',
        audienceAfter:
            '. This measurement sets no cookie, does not follow you across sites, and keeps no identifier that points to you. It respects the Do Not Track setting of your browser. It is used only to know which pages are read.',
        errorHeading: 'Browser error reports',
        errorBefore:
            'The site sends limited browser error reports to a tracker the publisher operates. It respects Do Not Track. See ',
        errorLink: 'what an error report contains',
        errorAfter: '.',
        replayHeading: 'Session replay and heatmaps (only if you allow it)',
        replayFirst:
            'If you accept all, or turn on Analytics in the cookie settings, about 15 percent of sessions may be recorded with the same installation: page views, clicks, scrolling and mouse movement. The text you type is masked before it leaves your browser. Recordings are used to find confusing pages and are not shared. If you decline, or do not answer, none of this runs.',
        replayBefore: 'Your choice is stored in a cookie named ',
        replayAfter: ' for 12 months. You can change it at any time:',
        feedbackHeading: 'Feedback on pages',
        feedbackBody:
            'When you send feedback at the end of a documentation page, your message and your rating are posted publicly as a comment in a GitHub discussion of the Postdot repository, by a GitHub App. Do not include personal information. GitHub processes it under its own privacy statement. A note in your browser local storage remembers that you already rated a page.',
        hostingHeading: 'Hosting',
        hostingBefore: 'The site is served by ',
        hostingAfter:
            '. Like any host, it processes technical request data (such as your IP address) to deliver pages and protect the service.',
        rightsHeading: 'Your rights',
        rightsBody:
            'You can ask for access to, correction of or deletion of data about you, and object to its processing, through the contact channel above. If you are in the European Union you may also complain to your data protection authority (in France, the CNIL).',
    },
    consent: {
        intro: {
            title: 'Help improve this site?',
            body: 'Visit counts are anonymous and always on. With your permission we also study a sample of visits, with anything you type hidden.',
            privacyLink: 'Privacy',
            allow: 'Allow',
            decline: 'Decline',
            choose: 'Choose',
        },
        settings: {
            title: 'Your privacy',
            body: 'Choose what may run on this site. You can change it at any time.',
            privacyLink: 'Privacy policy',
            save: 'Save choices',
        },
        categories: {
            essential: {
                label: 'Essential',
                description: 'Keeps the site working and remembers your choices.',
                details:
                    'Stores this choice in a cookie named postdot-consent for 12 months, and your theme and page ratings in your browser. Nothing leaves your device.',
            },
            analytics: {
                label: 'Analytics',
                description: 'Helps us see how readers move through the site, to improve it.',
                details:
                    'Analyses a sample of visits on our own analytics server, with all typed text hidden. Anonymous visit counts need no consent and use no cookies; they stay on either way.',
            },
        },
    },
}

export default copy
