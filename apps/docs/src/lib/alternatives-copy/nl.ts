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
        review: 'Conceptbeoordeling in Studio, expliciete planning en publicatie met machtigingscontrole.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook en Instagram; formaten verschillen per aanbieder.',
        languages:
            '21 interfacetalen in Studio, waaronder Arabisch, Perzisch en Urdu in rechts-naar-links-layouts.',
        agents: 'CLI, HTTP-API, MCP en installeerbare agentskills.',
        n8n: 'Communitynode voor zelfgehoste n8n: projecten en kanalen opsommen, tekstconcepten maken en publicaties lezen.',
        insights:
            'Opgeslagen aanbiederobservaties voor Bluesky, Mastodon en DEV.to; Bluesky- en Mastodon-gesprekken.',
        model: 'AGPL-3.0-only-applicatie, zonder betaalde feature-editie of seatlicentie.',
        hosting:
            'Eén applicatiedienst. SQLite of PostgreSQL; lokale of S3-compatibele media, onafhankelijk gekozen.',
    },
    alternatives: {
        postiz: {
            angle: 'Aparte projecten rond dezelfde bestemmingen planen',
            summary:
                'Vergelijk projecttoegang, kanaalhergebruik, handmatig publiceren, rapportage en automatisering tussen twee opensource-planners.',
            postdotFit: [
                'Hergebruik één bestemming over meerdere projecten zonder de verbinding te dupliceren.',
                'Plan handmatige inzendingen naast geautomatiseerde publicaties.',
                'Geef medewerkers beperkte toegang en gebruik Studio in het Engels, Frans, Spaans, Duits of Italiaans.',
            ],
            otherFit: [
                'Publiceer naar een bredere netwerkkant, waaronder YouTube, TikTok en Pinterest.',
                'Gebruik clientpreviewlinks en bredere accountanalyses.',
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
                networks: [
                    'Documenteert 34 bestemmingen, waaronder video, sociale netwerken, communities en publicatieplatforms.',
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
                    'Zelfhosten gebruikt PostgreSQL, Redis en Temporal; cloud is ook beschikbaar.',
                ],
            },
        },
        mixpost: {
            angle: 'Werkruimtes, talen en integraties in de gratis applicatie',
            summary:
                'Zie welke functies bij Mixpost Lite horen, welke Pro vereisen, en hoe Postdot teams, aanbieders en integraties behandelt.',
            postdotFit: [
                'Gebruik alle negen gedocumenteerde aanbiederverbindingen in dezelfde gratis applicatie.',
                'Houd projecten, gedeelde bestemmingen en handmatige kanalen bij elkaar.',
                'Gebruik vier Studio-talen en toegang via CLI, API en MCP zonder een feature-editie te kopen.',
            ],
            otherFit: [
                'Gebruik Pro-goedkeuringsflows, engagement-inbox en geavanceerde rapportage.',
                'Werk met de bredere betaalde aanbieder- en interfacetaalkant.',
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
                networks: [
                    'Facebookpagina’s, X en Mastodon.',
                    'Bredere kant met Instagram, LinkedIn, YouTube, TikTok en Pinterest.',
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
                    'Gratis MIT-gelicentieerde openbare Lite-repository.',
                    'Commerciële eenmalige licentie; één jaar updates en blijvend gebruik van de gekochte versie.',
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
                'Beheer werkruimtes, mensen en projectrollen zonder softwareseats of accountniveaus.',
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
