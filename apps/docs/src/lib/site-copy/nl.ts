import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: zelf te hosten socialmedia-planner',
        description:
            'Schrijf, pas aan en plan berichten per kanaal in een open source app die je zelf host. Een Docker-image, SQLite of PostgreSQL, en een CLI, API en MCP voor agents.',
    },
    header: {
        skipToContent: 'Naar de inhoud springen',
        primaryNavigation: 'Hoofd-navigatie',
        home: 'Postdot startpagina',
        menu: 'Menu',
        install: 'Installeren',
        product: 'Product',
        alternatives: 'Alternatieven',
        blog: 'Blog',
        documentation: 'Documentatie',
    },
    languageMenu: {
        label: 'Kies taal',
    },
    footer: {
        home: 'Postdot startpagina',
        documentationLinks: 'Links naar de documentatie',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studio-tour',
            forAgents: 'Voor agents',
            questions: 'Vragen',
            publishingWorkflows: 'Publicatieworkflows',
            alternatives: 'Alternatieven',
            blog: 'Blog',
        },
        guides: {
            heading: 'Gidsen',
            installation: 'Installatie',
            apiAndCli: 'API en CLI',
            operations: 'Beheer',
            stability: 'Stabiliteit',
            help: 'Hulp krijgen',
        },
        otherProjects: {
            heading: 'Andere projecten',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Vind Postdot',
        },
        onNetwork: label => `Postdot op ${label}`,
        bottom: {
            openSource: 'Open source',
            legalNotice: 'Juridische kennisgeving',
            privacy: 'Privacy',
            cookieSettings: 'Cookie-instellingen',
        },
    },
    hero: {
        titleFirst: 'Social publiceren.',
        titleSecond: 'Voor jou en je agents.',
        intro: 'Schrijf je volgende bericht, of laat een agent het voorbereiden. Controleer de inhoud, pas elke bestemming aan en beheer wat live gaat.',
        primaryCta: 'Host Postdot zelf',
        secondaryCta: 'Verken de documentatie',
        releaseSuffix: 'Een Docker-image voor Linux AMD64 en ARM64.',
        releasePillAria: (version, released) =>
            `Postdot ${version} release-opmerkingen${released ? `, gepubliceerd op ${released}` : ''}`,
        channelsAria: 'Ondersteunde kanalen',
        channelsMore: '+20 meer',
        newIn: version => `Nieuw in v${version}`,
    },
    steps: {
        heading: 'Begin met Postdot.',
        items: [
            {
                title: 'Installeren',
                summary:
                    'Eén Docker-image. Je posts en media blijven in een volume waarvan je een back-up maakt.',
            },
            {
                title: 'Kanalen verbinden',
                summary:
                    'Zesentwintig ingebouwde netwerken, plus handmatige en aangepaste HTTP-kanalen.',
            },
            {
                title: 'Schrijven en plannen',
                summary: 'Pas tekst, media en tijd aan per kanaal en volg de kalender en wachtrij.',
            },
            {
                title: 'Laat agents schrijven',
                summary:
                    'Geef je agent een beperkte sleutel om concepten voor te bereiden ter beoordeling.',
            },
        ],
    },
    agent: {
        heading: 'Breng je agent mee.',
        description:
            'Verbind je agent en kies voor welke projecten hij concepten kan voorbereiden.',
        linkLabel: 'Verbind je agent',
        logosAria: 'Agents die je kunt verbinden',
        more: 'en anderen',
        ask: 'Schrijf het bericht voor vrijdag uit ons artikel over getijden.',
        answer: 'Klaar. Het concept wacht op jouw controle.',
    },
    product: {
        ariaLabel: 'Verken drie weergaven van Postdot Studio',
        exampleSuffix: ', met een voorbeeldproject',
        darkExampleSuffix: ', in de donkere modus, met een voorbeeldproject',
        tabs: {
            label: 'Studio-weergaven',
            compose: 'Opstellen',
            queue: 'Wachtrij',
            calendar: 'Kalender',
        },
        views: {
            compose: {
                label: 'Bereid je volgende publicatie voor.',
                description: 'Bereid een bericht voor. Pas elke bestemming aan.',
                alt: 'Postdot Studio stelt een bericht op met bestemmingsvoorbeelden',
            },
            queue: {
                label: 'Weet wat eruit gaat.',
                description: 'Volg wat klaarstaat, gepland is of aandacht nodig heeft.',
                alt: 'Postdot-publicatiewachtrij met bestemmingsstatussen en geplande tijden',
            },
            calendar: {
                label: 'Maak ruimte voor wat volgt.',
                description: 'Bekijk je publicaties voor de komende week.',
                alt: 'Postdot-publicatiekalender met het publicatieschema',
            },
        },
    },
    usage: {
        heading: 'Verbind je tools.',
        intro: 'Gebruik de CLI, API, MCP of n8n om met dezelfde publicaties als in Studio te werken.',
        available: 'Beschikbaar',
        future: 'Toekomst',
        studio: {
            description: 'Schrijf, controleer en plan in je browser.',
            indexLabel: 'Voor de praktijk.',
            alt: 'Postdot Studio: een bericht opstellen met een X-voorbeeld',
        },
        mcp: {
            description: 'Verbind je agent met je installatie.',
            prompt: 'Bereid de berichten van volgende week voor.',
        },
        n8n: {
            description: 'Maak concepten vanuit je workflows.',
            medium: 'Workflow-integratie',
        },
        cli: {
            description: 'Beheer publicaties vanuit scripts en agents.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Terminalanimatie opnieuw afspelen',
            terminalAria: 'Illustratieve terminal met een uittreksel uit de CLI-help',
            readyAria: 'Illustratieve terminal met een uittreksel uit de CLI-help',
            inputLabel: 'Illustratieve terminal met een uittreksel uit de CLI-help',
        },
        skills: {
            title: 'Agentvaardigheden',
            description: 'Instructies voor installatie en publicatie.',
            review: 'Controleren',
            schedule: 'Plannen',
            publishFirst: 'Publiceer',
            publishSecond: 'met Postdot.',
        },
        mobile: {
            title: 'Mobiel',
            description: 'Neem je werkruimte mee.',
        },
        note: {
            mobilePlanned: 'De mobiele client is gepland.',
        },
    },
    capabilities: {
        heading: 'Ruimte voor elk project.',
        intro: 'Je inhoud, media en medewerkers, elk op hun plek.',
        projects: {
            titleFirst: 'Afzonderlijke projecten.',
            titleSecond: 'Mensen samenbrengen.',
            text: 'Een werkruimte groepeert je mensen en projecten. Elk project bewaart zijn eigen berichten, kanalen en media, met toegang die jij beheert.',
        },
        media: {
            titleFirst: 'Je media.',
            titleSecond: 'Klaar voor het volgende bericht.',
            text: 'Bewaar afbeeldingen en video’s in je bibliotheek. Gebruik lokale opslag of verbind je S3-compatibele bucket.',
        },
        channels: {
            titleFirst: 'Ingebouwde kanalen.',
            titleSecond: 'Ook eigen opties.',
            caption: 'Verbonden, handmatig of aangepast.',
        },
        expression: {
            title: 'Helemaal van jou.',
            yourWords: 'Jouw woorden,',
            yourWay: 'op jouw manier.',
            caption: 'Tekst, emoji’s en media. Tools passen zich aan het netwerk aan.',
        },
        languages: {
            ariaLabel:
                'Beschikbaar in 21 talen. Arabisch, Perzisch en Urdu worden van rechts naar links geschreven',
            caption:
                '21 talen. Arabisch, Perzisch en Urdu worden van rechts naar links geschreven.',
        },
    },
    faq: {
        heading: 'Veelgestelde vragen.',
        items: [
            {
                question: 'Welke bestemmingen kan ik verbinden?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr en Micropub, plus handmatige en aangepaste HTTP-bestemmingen. Raadpleeg de verbindingsgidsen voor ondersteunde inhoud en accountvereisten.',
            },
            {
                question: 'Heb ik ontwikkelaarsaccounts nodig voor de netwerken?',
                answer: 'Sommige platforms vereisen je eigen ontwikkelaarsapp of API-referenties. Hun toegangsregels en kosten gelden voor je installatie. De verbindingsgidsen leggen de instellingen voor elk netwerk uit.',
            },
            {
                question: 'Kan elk netwerk andere inhoud hebben?',
                answer: 'Ja. Geef elk kanaal zijn eigen tekst, media en schema. Je kunt een kanaalversie aanpassen, los van het originele bericht en van elke versie die je al publiceerde.',
            },
            {
                question: 'Kan ik Postdot gebruiken zonder een agent?',
                answer: 'Ja. Schrijf, controleer en plan je berichten in Studio. Wil je hulp bij concepten, vraag dan een beheerder om Assistant in te schakelen met een gehost of lokaal model. Je kunt ook je eigen agent verbinden via MCP, de CLI of de API.',
            },
            {
                question: 'Wordt een door een agent gemaakt concept automatisch gepubliceerd?',
                answer: 'Een ongepland concept blijft in je wachtrij om te controleren. Plannen en leveren vereisen aparte acties en machtigingen. Een API-sleutel alleen voor concepten laat een agent inhoud voorbereiden zonder publicatierecht.',
            },
            {
                question: 'Hoe melden mensen zich aan?',
                answer: 'Met een wachtwoord, plus een code uit een authenticator-app als je tweestapsauthenticatie inschakelt, of met een passkey. Een beheerder kan tweestapsauthenticatie voor iedereen eisen en je eigen identiteitsprovider, zoals Authentik of Keycloak, verbinden vanuit Studio zonder de implementatie te bewerken. Mensen sluiten zich aan op uitnodiging, tenzij de beheerder automatische accounts via eenmalige aanmelding inschakelt.',
            },
            {
                question: 'Kan ik later van database of mediaopslag wisselen?',
                answer: 'Ja. De image bevat tools om een installatie over te zetten tussen SQLite en PostgreSQL, en media tussen lokale en S3-compatibele opslag. Stop de servers en volg de overdrachtsgids: alleen een instelling wijzigen verplaatst geen bestaande gegevens.',
            },
            {
                question: 'Wat als iets niet meer werkt?',
                answer: 'Als je Postdot beheert, open dan Diagnostics in Studio om de database, opslag, e-mail, aanmeldprovider en platforms te controleren en te zien wat onlangs mislukte. Je kunt een rapport zonder geheimen of inhoud aan je bugrapport toevoegen. Wil je traces en logs verzamelen, stem er dan mee in om ze naar je OpenTelemetry-collector te sturen.',
            },
            {
                question: 'Hoe werk ik mijn installatie bij en maak ik er een back-up van?',
                answer: 'Lees de release notes voordat je bijwerkt. Maak een back-up van je database, media en implementatiegeheimen. De gidsen voor installatie en beheer beschrijven de stappen voor elke opslagopstelling.',
            },
        ],
    },
    closing: {
        heading: 'Voer Postdot uit op je eigen server.',
        text: 'Eén Docker-image, met SQLite of PostgreSQL en je media in een volume dat je back-upt. De CLI, API en MCP zijn klaar voor je agents.',
        agentLabel: 'Of laat het aan je agent over',
        copy: 'Kopiëren',
        copied: 'Gekopieerd',
    },
}

export default copy
