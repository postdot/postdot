/**
 * Text of the public site: the header, the footer and the landing page.
 *
 * One module per language, loaded on demand (see `index.ts`), so the site
 * chrome does not grow the root bundle when a language is added. Product
 * names, network names, commands and URLs are identifiers: they stay as they
 * are in every language, and only the words around them live here.
 */
export interface SiteCopy {
    meta: {
        title: string
        description: string
    }
    header: {
        skipToContent: string
        primaryNavigation: string
        home: string
        menu: string
        install: string
        product: string
        alternatives: string
        blog: string
        documentation: string
    }
    languageMenu: {
        label: string
    }
    footer: {
        home: string
        documentationLinks: string
        postdot: {
            heading: string
            studio: string
            studioTour: string
            forAgents: string
            questions: string
            publishingWorkflows: string
            alternatives: string
            blog: string
        }
        guides: {
            heading: string
            installation: string
            apiAndCli: string
            operations: string
            stability: string
            help: string
        }
        otherProjects: {
            heading: string
            solarIcons: string
            ratelock: string
        }
        findPostdot: {
            heading: string
        }
        onNetwork: (label: string) => string
        bottom: {
            openSource: string
            legalNotice: string
            privacy: string
            cookieSettings: string
        }
    }
    hero: {
        titleFirst: string
        titleSecond: string
        intro: string
        primaryCta: string
        secondaryCta: string
        releaseSuffix: string
        newIn: (version: string) => string
        releasePillAria: (version: string, released: string | null) => string
        channelsAria: string
        channelsMore: string
    }
    steps: {
        heading: string
        items: { title: string; summary: string }[]
    }
    agent: {
        heading: string
        description: string
        linkLabel: string
        logosAria: string
        more: string
        /** What a person asks their agent, and how it answers. */
        ask: string
        answer: string
    }
    product: {
        ariaLabel: string
        tabs: {
            label: string
            compose: string
            queue: string
            calendar: string
        }
        exampleSuffix: string
        darkExampleSuffix: string
        views: {
            compose: { label: string; description: string; alt: string }
            queue: { label: string; description: string; alt: string }
            calendar: { label: string; description: string; alt: string }
        }
    }
    usage: {
        heading: string
        intro: string
        available: string
        future: string
        studio: {
            description: string
            indexLabel: string
            alt: string
        }
        mcp: {
            description: string
            prompt: string
        }
        n8n: {
            description: string
            medium: string
        }
        cli: {
            description: string
            terminalTitle: string
            replayLabel: string
            terminalAria: string
            readyAria: string
            inputLabel: string
        }
        skills: {
            title: string
            description: string
            review: string
            schedule: string
            publishFirst: string
            publishSecond: string
        }
        mobile: {
            title: string
            description: string
        }
        note: {
            mobilePlanned: string
        }
    }
    capabilities: {
        heading: string
        intro: string
        projects: { titleFirst: string; titleSecond: string; text: string }
        media: { titleFirst: string; titleSecond: string; text: string }
        channels: { titleFirst: string; titleSecond: string; caption: string }
        expression: {
            title: string
            yourWords: string
            yourWay: string
            caption: string
        }
        languages: {
            ariaLabel: string
            caption: string
        }
    }
    faq: {
        heading: string
        items: { question: string; answer: string }[]
    }
    closing: {
        /** Two short lines, one over the other. */
        heading: readonly [string, string]
        cta: string
        agentLabel: string
        copied: string
    }
}
