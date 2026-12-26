import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: [
        'Planning en samenwerking',
        'Verbindingen en automatisering',
        'Eigendomsrecht en werking',
    ],
    dimensions: {
        organization: 'Projecten en werkruimtes',
        sharing: 'Een bestemming delen',
        manual: 'Handmatige bestemmingen',
        people: 'Gebruikers en machtigingen',
        review: 'Beoordeling en goedkeuring',
        editor: 'Afbeeldingseditor',
        apps: 'Telefoon-app',
        networks: 'Netwerken en formaten',
        languages: 'Interfacetalen',
        agents: 'Agenten en API',
        n8n: 'n8n-integratie',
        insights: 'Analyses en betrokkenheid',
        model: 'Software- en licentiemodel',
        hosting: 'Implementatie',
    },
    postdotTexts: {
        organization: 'Werkruimtes met projecten, groepen en projectgerichte toegang.',
        sharing:
            'Eén kanaal en verbinding herbruikt over projecten, met gedeeld ritme en bezette tijden.',
        manual: 'Bereid publicaties die je zelf bezorgt voor, plan ze en registreer ze.',
        people: 'Eigenaar, beheerder of lid van de werkruimte; eigenaar, bewerker of kijker van het project; groepen en uitnodigingen.',
        review: 'Goedkeuring die een publicatie vasthoudt tot een bevoegd lid beslist, en verlopende beoordelingslinks voor klanten zonder account.',
        editor: 'Editor met lagen, bewaarde ontwerpen, sjablonen en tekengereedschap, ook voor agents via API, CLI en MCP.',
        apps: 'Android-app die verbinding maakt met je eigen installatie, als APK bij elke release; nog niet in de appwinkels.',
        networks:
            '26 ingebouwde netwerken, van Bluesky, Mastodon en X tot blogs, forums, feeds en chat, plus handmatige en eigen HTTP-bestemmingen; formaten verschillen per aanbieder.',
        languages:
            '21 interfacetalen in Studio, waaronder Arabisch, Perzisch en Urdu in rechts-naar-links-layouts.',
        agents: 'CLI, HTTP-API, MCP en agentskills, plus een assistent in Studio die het model gebruikt dat je verbindt.',
        n8n: 'Communitynode voor zelfgehoste n8n: projecten en kanalen opsommen, tekstconcepten maken en publicaties lezen.',
        insights:
            'Bezorgingsgeschiedenis voor elke publicatie, opgeslagen betrokkenheid en een reactie-inbox waar een platform ze deelt, zoals Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram en DEV.to.',
        model: 'AGPL-3.0-only-applicatie, zonder betaalde feature-editie of seatlicentie.',
        hosting:
            'Eén applicatiedienst. SQLite of PostgreSQL; lokale of S3-compatibele media, onafhankelijk gekozen. Met SQLite maak en herstel je back-ups in Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Aparte projecten rond dezelfde bestemmingen planen',
            summary:
                'Vergelijk projecttoegang, kanaalhergebruik, handmatig publiceren, rapportage en automatisering tussen twee opensource-planners.',
            postdotFit: [
                'Hergebruik één bestemming over meerdere projecten zonder de verbinding te dupliceren.',
                'Plan handmatige inzendingen naast geautomatiseerde publicaties.',
                'Houd een publicatie vast tot iemand haar goedkeurt, en draai het geheel in één container.',
            ],
            otherFit: [
                'Publiceer naar bestemmingen die Postdot niet bereikt, zoals Google Business Profile, Twitch, Tumblr en VK.',
                'Volg accountanalyses op meer netwerken.',
                'Kies een beheerde clouddienst in plaats van een installatie te beheren.',
            ],
            values: {
                organization: ['Organisaties met kanalen georganiseerd in klantgroepen.'],
                sharing: ['Elk kanaal hoort bij maximaal één klantgroep.'],
                manual: ['Niet bevestigd.'],
                people: [
                    'Rollen User, Admin en Super Admin. Zelfgehoste installaties omvatten teamleden.',
                ],
                review: [
                    'Openbare previewlinks met reacties. Plannen blijft een aparte actie; goedkeuring is geen blokkerende status.',
                ],
                editor: [
                    'Ingebouwde ontwerpeditor; zelfgehoste installaties hebben een eigen Polotno-sleutel nodig.',
                ],
                apps: ['Niet bevestigd.'],
                networks: [
                    'Documenteert meer dan 30 bestemmingen, waaronder Google Business Profile, Twitch, Kick, Tumblr en VK.',
                ],
                languages: [
                    'Engels, Frans, Spaans, Duits en extra talen in de actieve localeconfiguratie.',
                ],
                agents: ['CLI, REST-API en MCP, met handleidingen voor agentinstallatie.'],
                n8n: ['Communitynode om posts te plannen vanuit n8n-flows.'],
                insights: [
                    'Analyses per account en per post voor ondersteunde netwerken en accounttypen.',
                ],
                model: ['AGPL-zelfgehoste applicatie en betaalde cloudplannen.'],
                hosting: [
                    'Zelfhosten vereist PostgreSQL, Redis en Temporal, met minstens 2 GB geheugen en 8 GB aanbevolen; cloud is ook beschikbaar.',
                ],
            },
        },
        mixpost: {
            angle: 'Werkruimtes, talen en integraties in de gratis applicatie',
            summary:
                'Zie welke functies bij Mixpost Lite horen, welke Pro vereisen, en hoe Postdot teams, aanbieders en integraties behandelt.',
            postdotFit: [
                'Gebruik alle 26 gedocumenteerde aanbiederverbindingen in dezelfde gratis applicatie.',
                'Houd projecten, gedeelde bestemmingen en handmatige kanalen bij elkaar.',
                'Gebruik Studio in 21 talen en toegang via CLI, API en MCP zonder een feature-editie te kopen.',
            ],
            otherFit: [
                'Gebruik Pro-goedkeuringsketens in meerdere stappen en geavanceerde rapportage.',
                'Publiceer naar Google Business Profile, dat Postdot niet bereikt.',
                'Kies commerciële ondersteuning, clouddienst of Enterprise-SaaS-functies.',
            ],
            values: {
                organization: [
                    'Essentiële plannings- en mediabeheerfunctieset.',
                    'Multi-tenantwerkruimtes voor klanten en merken.',
                ],
                sharing: [
                    'Niet bevestigd.',
                    'Geïsoleerde werkruimtes; kanaalhergebruik over projecten niet bevestigd.',
                ],
                manual: ['Niet bevestigd.', 'Niet bevestigd.'],
                people: [
                    'De prijspagina plaatst teamsamenwerking in Pro.',
                    'Werkruimtegebruikers, rollen en goedkeuringsmachtigingen.',
                ],
                review: [
                    'Goedkeuringsflow staat in Pro vermeld.',
                    'Goedkeuringsflows met beoordelingsreacties en activiteitengeschiedenis.',
                ],
                editor: ['Niet bevestigd.', 'Niet bevestigd.'],
                apps: ['Niet bevestigd.', 'Niet bevestigd.'],
                networks: [
                    'Facebookpagina’s, X, Mastodon, Bluesky en Pixelfed.',
                    'Twaalf netwerken, met daarnaast Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest en Google Business Profile.',
                ],
                languages: [
                    'Meertalige interface staat in Pro vermeld.',
                    'Meerdere interfacetalen, waaronder Engels, Frans, Spaans en Duits; voorkeur per gebruiker.',
                ],
                agents: [
                    'De agentgids sluit Lite-agenttoegang expliciet uit.',
                    'MCP, CLI en REST-API inbegrepen in zelfgehoste Pro.',
                ],
                n8n: ['Niet bevestigd.', 'API-documentatie bevat een n8n-communitynode.'],
                insights: ['Basisanalyses.', 'Geavanceerde analyses en engagement-inbox.'],
                model: [
                    'Gratis openbare repository, AGPL-3.0 sinds versie 3.',
                    'Commerciële licentie voor eenmalig $299; één jaar updates en blijvend gebruik van de gekochte versie.',
                ],
                hosting: [
                    'Zelfgehost: Docker, PHP-installatie of bestaande Laravel-applicatie.',
                    'Commerciële zelfgehoste applicatie; een apart cloudaanbod is beschikbaar.',
                ],
            },
        },
        postfast: {
            angle: 'Je eigen publicatiewerkruimte of een beheerde dienst',
            summary:
                'Vergelijk projectorganisatie, teamgoedkeuringen, agenttoegang, n8n en accountlimieten met het gehoste product op postfa.st.',
            postdotFit: [
                'Beheer de applicatie en kies hoe je de gegevens en media opslaat.',
                'Hergebruik kanalen over projecten en neem handmatige bestemmingen op in het plan.',
                'Voeg accounts, mensen en projecten toe zonder een plan dat ze telt.',
            ],
            otherFit: [
                'Start met een beheerde dienst en vooraf geconfigureerde platformverbindingen.',
                'Vereis een goedgekeurde status vóór publicatie, met aanpasbare teammachtigingen.',
                'Gebruik een geverifieerde n8n-node met posting-, media- en analyseoperaties.',
            ],
            values: {
                organization: ['Geïsoleerde werkruimtes voor accounts, agenda’s, inhoud en leden.'],
                sharing: ['Elke werkruimte heeft eigen accounts en inhoud.'],
                manual: ['Niet bevestigd.'],
                people: [
                    'Rollen Admin, Editor en Client met machtigingen per gebruiker; uitgenodigde beoordelaars tellen mee voor werkruimtelimieten.',
                ],
                review: [
                    'Alleen goedgekeurde posts publiceren. De poort geldt voor posts die door mensen of integraties zijn gemaakt.',
                ],
                editor: [
                    'Importeert ontwerpen uit Canva; een ingebouwde editor is niet bevestigd.',
                ],
                apps: ['Native apps voor iOS en Android.'],
                networks: [
                    'Adverteert 11 netwerken, waaronder YouTube, TikTok, Pinterest, Threads en Google Business Profile.',
                ],
                languages: ['Niet bevestigd.'],
                agents: ['REST-API, MCP en gehoste AI-clientconnectors.'],
                n8n: [
                    'Geverifieerde node voor n8n Cloud en zelfgehoste n8n, inclusief posts, analyses en upload-URL’s.',
                ],
                insights: ['Analyses en Social Inbox; bereik hangt af van plan en platform.'],
                model: [
                    'Gehoste abonnementsplannen met account-, werkruimte-, gebruikers- en wachtrijtoelagen.',
                ],
                hosting: [
                    'Beheerde PostFast-dienst; de beheerder implementeert de publicatie-applicatie niet.',
                ],
            },
        },
    },
}

export default texts
