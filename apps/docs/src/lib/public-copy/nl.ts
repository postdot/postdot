import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Metingen, publicatieflows en de keuzes achter Postdot.',
            },
            alternatives: {
                title: 'Alternatieven',
                description:
                    'Vergelijk socialmediapublicatietools op flows, teams, integraties en eigendom.',
                indexTitle: 'Alternatieven voor socialmediapublicatie',
                indexDescription:
                    'Vergelijk Postdot met Postiz, Mixpost en PostFast op projecten, gedeelde kanalen, teams, talen, automatisering, platforms en eigendom.',
            },
            features: {
                title: 'Publiceren met Postdot',
                description:
                    'Een werkruimte voor je publicatie, van handmatige kanalen tot agentflows.',
            },
        },
        rssFeed: 'RSS-feed',
        readArticle: 'Artikel lezen',
        readMore: 'Lees meer',
        home: 'Home',
        breadcrumb: 'Kruimelpad',
        byAuthor: name => `Door ${name}`,
        reviewed: 'Beoordeeld op ',
        readAsMarkdown: 'Lezen als Markdown',
        onThisPage: 'Op deze pagina',
        onThisPageLabel: 'Op deze pagina',
        installPostdot: 'Postdot installeren',
        comparisonTableLabel: 'Vergelijkingstabel',
        jumpsLabel: 'Secties van de vergelijking',
        whichToolFits: 'Welke tool past?',
        atAGlance: 'In één oogopslag',
    },
    alternativesIndex: {
        intro: 'Vergelijk Postdot met Postiz, Mixpost en PostFast op het werk dat je doet: publicaties plannen, bestemmingen delen, mensen beheren en je tools verbinden.',
        vsTitle: name => `Postdot tegen ${name}`,
        compareCta: name => `Vergelijk Postdot en ${name}`,
        methodHeading: 'Dezelfde vragen, andere beslissingen',
        methodFirst:
            'Elke vergelijking behandelt projecten en teams, gedeelde en handmatige kanalen, platformondersteuning, talen, automatisering, eigendom en werking. De analyse kijkt daarna naar wat die verschillen voor je werk veranderen.',
        methodSecond:
            'Postdot brengt werkruimtes, projecten en herbruikbare kanalen samen in één publicatieplan. Medewerkers kunnen werken in het Engels, Frans, Spaans of Duits, concepten voorbereiden met agenten of n8n, en handmatige publicaties afronden naast geautomatiseerde.',
        methodTryBefore: 'Lees de ',
        methodGuideLink: 'gids voor je eerste publicatie',
        methodTryMiddle: ' om de flow te proberen, of ',
        methodFeaturesLink: 'verken publiceren met Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Welke tool past bij je flow?',
        choosePostdot: 'Kies Postdot voor',
        chooseFor: name => `Kies ${name} voor`,
        tryHeading: 'Probeer Postdot op je eigen machine',
        tryBody:
            'Eén Docker-container, met je posts en media in één volume. Installeer hem in een paar commando’s, voeg een handmatig kanaal toe en plan je volgende post voordat je een account verbindt.',
        tryInstall: 'Postdot installeren',
        tryNetworks: 'Ondersteunde netwerken',
        tryAlt: 'Postdot Studio: één post voorbereid voor vier kanalen, met een preview voor elk',
        compareHeading: 'Vergelijk de flows',
        caption: 'Gedocumenteerde functies en edities. Elke cel linkt naar de bron.',
        scrollHint: 'Scroll de tabel horizontaal om edities te vergelijken.',
        capability: 'Functie',
        source: 'Bron',
        sourceAria: (column, dimension) => `Bron: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot en ${name}: functies per editie`,
        matrixAria: name => `Functievergelijking voor ${name}`,
        readingNote:
            'Scroll op een smal scherm in de tabel om kolommen te vergelijken. “Niet bevestigd” geeft een functie aan die we niet uit de beoordeelde documentatie hebben kunnen vaststellen.',
    },
    legalPage: { lastUpdated: 'Laatst bijgewerkt op' },
    legal: {
        title: 'Juridische kennisgeving',
        description: 'Informatie over uitgever en hosting van de Postdot-website.',
        updated: '23 oktober 2026',
        publisherHeading: 'Uitgever',
        publisherBefore: 'De website postdot.app wordt gepubliceerd door ',
        publisherAfter: ', die ook de publicatieverantwoordelijke is. Contact: ',
        hostingHeading: 'Hosting',
        softwareHeading: 'Software en inhoud',
        softwareBefore:
            'Postdot is opensource onder de AGPL-3.0-only-licentie; de broncode is beschikbaar op ',
        softwareAfter:
            '. Licenties en kennisgevingen van derden worden in de repository bewaard. Naam, logo en teksten van deze website vallen niet onder die licentie tenzij anders aangegeven.',
        personalHeading: 'Persoonsgegevens',
        personalBefore: 'Zie het ',
        personalLink: 'privacybeleid',
        personalAfter: ' voor wat de website verzamelt en hoe je dat beheert.',
    },
    privacy: {
        title: 'Privacybeleid',
        description: 'Wat de Postdot-website verzamelt, waarom, en hoe je dat beheert.',
        updated: '23 oktober 2026',
        introFirst:
            'Dit beleid dekt de Postdot-website en -documentatie op postdot.app. Een zelfgehoste installatie stuurt alleen browserfoutrapporten als de beheerder die inschakelt en een tracker kiest.',
        introBefore: 'Lees voor de software ',
        introLinkFirst: 'Applicatiegegevens en privacy',
        introMiddle: ' en ',
        introLinkSecond: 'Applicatiegegevens verwijderen',
        introAfter:
            '. De beheerder van je installatie levert zijn eigen beleid en behandelt je gegevensverzoeken.',
        responsibleHeading: 'Wie verantwoordelijk is',
        responsibleAfter:
            ' publiceert de site en is verantwoordelijk voor de hier beschreven gegevens. Contact: ',
        audienceHeading: 'Publieksmeting',
        audienceBefore: 'De site meet bezoeken met ',
        audienceAfter:
            '. Deze meting plaatst geen cookie, volgt je niet over sites heen en bewaart geen identificatie die naar je wijst. Ze respecteert de Do Not Track-instelling van je browser. Ze dient alleen om te weten welke pagina’s worden gelezen.',
        errorHeading: 'Browserfoutrapporten',
        errorBefore:
            'De site stuurt beperkte browserfoutrapporten naar een tracker die de uitgever beheert. Ze respecteert Do Not Track. Zie ',
        errorLink: 'wat een foutrapport bevat',
        errorAfter: '.',
        replayHeading: 'Sessieweergave en heatmaps (alleen als je dat toestaat)',
        replayFirst:
            'Als je alles accepteert, of Analytics aanzet in de cookie-instellingen, kunnen ongeveer 15 procent van de sessies worden opgenomen met dezelfde installatie: paginabezoeken, klikken, scrollen en muisbeweging. De tekst die je typt wordt gemaskeerd voordat hij je browser verlaat. Opnames worden gebruikt om verwarrende pagina’s te vinden en worden niet gedeeld. Als je weigert, of niet antwoordt, draait niets hiervan.',
        replayBefore: 'Je keuze wordt bewaard in een cookie genaamd ',
        replayAfter: ' voor 12 maanden. Je kunt die op elk moment wijzigen:',
        feedbackHeading: 'Feedback op pagina’s',
        feedbackBody:
            'Wanneer je feedback stuurt aan het einde van een documentatiepagina, worden je bericht en je beoordeling openbaar geplaatst als reactie in een GitHub-discussie van de Postdot-repository, door een GitHub-app. Voeg geen persoonlijke informatie toe. GitHub verwerkt die onder zijn eigen privacyverklaring. Een notitie in de lokale opslag van je browser onthoudt dat je een pagina al hebt beoordeeld.',
        hostingHeading: 'Hosting',
        hostingBefore: 'De site wordt geserveerd door ',
        hostingAfter:
            '. Zoals elke host verwerkt hij technische verzoekgegevens (zoals je IP-adres) om pagina’s te leveren en de dienst te beschermen.',
        rightsHeading: 'Je rechten',
        rightsBody:
            'Je kunt via het bovenstaande contactkanaal toegang, correctie of verwijdering vragen van gegevens over je, en bezwaar maken tegen de verwerking ervan. Als je in de Europese Unie bent kun je ook klagen bij je gegevensbeschermingsautoriteit (in Frankrijk de CNIL).',
    },
    consent: {
        intro: {
            title: 'Help je deze site verbeteren?',
            body: 'Bezoek tellingen zijn anoniem en altijd actief. Met jouw toestemming bestuderen we ook een steekproef van bezoeken, waarbij alles wat je typt wordt gemaskeerd.',
            privacyLink: 'Privacy',
            allow: 'Toestaan',
            decline: 'Weigeren',
            choose: 'Kiezen',
        },
        settings: {
            title: 'Jouw privacy',
            body: 'Kies wat er op deze site mag draaien. Je kunt dit op elk moment wijzigen.',
            privacyLink: 'Privacybeleid',
            save: 'Keuzes opslaan',
        },
        categories: {
            essential: {
                label: 'Noodzakelijk',
                description: 'Houdt de site werkend en onthoudt je keuzes.',
                details:
                    'Slaat deze keuze op in een cookie genaamd postdot-consent voor 12 maanden, en je thema en paginabeoordelingen in je browser. Niets verlaat je apparaat.',
            },
            analytics: {
                label: 'Analytica',
                description:
                    'Helpt ons te zien hoe lezers door de site navigeren, om hem te verbeteren.',
                details:
                    'Analyseert een steekproef van bezoeken op onze eigen analyseserver, waarbij alle getypte tekst wordt gemaskeerd. Anonieme bezoek tellingen hebben geen toestemming of cookies nodig; ze blijven in beide gevallen actief.',
            },
        },
    },
}

export default copy
