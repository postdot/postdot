/**
 * Text of the public pages outside the landing page: editorial indexes and
 * articles, the alternatives index and comparison table, and the legal and
 * privacy pages.
 *
 * One module per language, loaded on demand (see `index.ts`), so adding a
 * language adds a chunk only its readers download. Fragments ending or
 * starting mid-sentence are the text around a link or an interpolated
 * value; the component joins them, so word order stays free per language.
 */
export interface PublicCopy {
    editorial: {
        sections: {
            blog: { title: string; description: string }
            alternatives: {
                title: string
                description: string
                indexTitle: string
                indexDescription: string
            }
            features: { title: string; description: string }
        }
        rssFeed: string
        readArticle: string
        readMore: string
        home: string
        breadcrumb: string
        byAuthor: (name: string) => string
        reviewed: string
        readAsMarkdown: string
        onThisPage: string
        onThisPageLabel: string
        installPostdot: string
        comparisonTableLabel: string
        jumpsLabel: string
        whichToolFits: string
        atAGlance: string
    }
    alternativesIndex: {
        intro: string
        vsTitle: (name: string) => string
        compareCta: (name: string) => string
        methodHeading: string
        methodFirst: string
        methodSecond: string
        methodTryBefore: string
        methodGuideLink: string
        methodTryMiddle: string
        methodFeaturesLink: string
        methodTryAfter: string
    }
    comparison: {
        workflowFitHeading: string
        choosePostdot: string
        chooseFor: (name: string) => string
        tryHeading: string
        tryBody: string
        tryInstall: string
        tryNetworks: string
        tryAlt: string
        compareHeading: string
        caption: string
        scrollHint: string
        capability: string
        source: string
        sourceAria: (column: string, dimension: string) => string
        matrixCaption: (name: string) => string
        matrixAria: (name: string) => string
        readingNote: string
    }
    legalPage: {
        lastUpdated: string
    }
    legal: {
        title: string
        description: string
        updated: string
        publisherHeading: string
        publisherBefore: string
        publisherAfter: string
        hostingHeading: string
        softwareHeading: string
        softwareBefore: string
        softwareAfter: string
        personalHeading: string
        personalBefore: string
        personalLink: string
        personalAfter: string
    }
    privacy: {
        title: string
        description: string
        updated: string
        introFirst: string
        introBefore: string
        introLinkFirst: string
        introMiddle: string
        introLinkSecond: string
        introAfter: string
        responsibleHeading: string
        responsibleAfter: string
        audienceHeading: string
        audienceBefore: string
        audienceAfter: string
        errorHeading: string
        errorBefore: string
        errorLink: string
        errorAfter: string
        replayHeading: string
        replayFirst: string
        replayBefore: string
        replayAfter: string
        feedbackHeading: string
        feedbackBody: string
        hostingHeading: string
        hostingBefore: string
        hostingAfter: string
        rightsHeading: string
        rightsBody: string
    }
    consent: {
        intro: {
            title: string
            body: string
            privacyLink: string
            allow: string
            decline: string
            choose: string
        }
        settings: {
            title: string
            body: string
            privacyLink: string
            save: string
        }
        categories: {
            essential: {
                label: string
                description: string
                details: string
            }
            analytics: {
                label: string
                description: string
                details: string
            }
        }
    }
}
