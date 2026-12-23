import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot : planificateur de publications sociales auto-hébergé',
        description:
            'Rédigez, adaptez et planifiez vos publications par canal dans une application open source auto-hébergée. Une image Docker, SQLite ou PostgreSQL, et un CLI, une API et un MCP pour les agents.',
    },
    header: {
        skipToContent: 'Aller au contenu',
        primaryNavigation: 'Navigation principale',
        home: 'Accueil Postdot',
        menu: 'Menu',
        install: 'Installer',
        product: 'Produit',
        alternatives: 'Alternatives',
        blog: 'Blog',
        documentation: 'Documentation',
    },
    languageMenu: {
        label: 'Choisir la langue',
    },
    footer: {
        home: 'Accueil Postdot',
        documentationLinks: 'Liens vers la documentation',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Visite de Studio',
            forAgents: 'Pour les agents',
            questions: 'Questions',
            publishingWorkflows: 'Flux de publication',
            alternatives: 'Alternatives',
            blog: 'Blog',
        },
        guides: {
            heading: 'Guides',
            installation: 'Installation',
            apiAndCli: 'API et CLI',
            operations: 'Exploitation',
            stability: 'Stabilité',
            help: 'Obtenir de l’aide',
        },
        otherProjects: {
            heading: 'Autres projets',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Suivre Postdot',
        },
        onNetwork: label => `Postdot sur ${label}`,
        bottom: {
            openSource: 'Open source',
            legalNotice: 'Mentions légales',
            privacy: 'Confidentialité',
            cookieSettings: 'Paramètres des cookies',
        },
    },
    hero: {
        titleFirst: 'La publication sociale.',
        titleSecond: 'Pour vous et vos agents.',
        intro: 'Rédigez votre prochaine publication, ou laissez un agent la préparer. Relisez le contenu, adaptez chaque destination et gérez ce qui est publié.',
        primaryCta: 'Auto-héberger Postdot',
        secondaryCta: 'Explorer la documentation',
        releaseSuffix: 'Une image Docker pour Linux AMD64 et ARM64.',
        releasePillAria: (version, released) =>
            `Notes de version de Postdot ${version}${released ? `, publié le ${released}` : ''}`,
        channelsAria: 'Canaux pris en charge',
        channelsMore: '+20 de plus',
        newIn: version => `Nouveautés de la v${version}`,
    },
    steps: {
        heading: 'Commencez avec Postdot.',
        items: [
            {
                title: 'Installer',
                summary:
                    'Une image Docker. Vos publications et médias restent dans un volume que vous sauvegardez.',
            },
            {
                title: 'Connecter les canaux',
                summary:
                    'Vingt-six réseaux intégrés, plus les canaux manuels et HTTP personnalisés.',
            },
            {
                title: 'Rédiger et planifier',
                summary:
                    'Adaptez texte, média et horaire pour chaque canal, puis suivez le calendrier et la file.',
            },
            {
                title: 'Faire rédiger par les agents',
                summary:
                    'Donnez à votre agent une clé limitée pour préparer des brouillons à relire.',
            },
        ],
    },
    agent: {
        heading: 'Avec votre agent.',
        description:
            'Connectez votre agent et choisissez les projets pour lesquels il peut préparer des brouillons.',
        linkLabel: 'Connecter votre agent',
        logosAria: 'Agents que vous pouvez connecter',
        more: 'et autres',
        ask: 'Prépare le post de vendredi à partir de notre article sur les marées.',
        answer: 'C’est fait. Le brouillon attend votre relecture.',
    },
    product: {
        ariaLabel: 'Explorer trois vues de Postdot Studio',
        exampleSuffix: ', avec un projet d’exemple',
        darkExampleSuffix: ', en mode sombre, avec un projet d’exemple',
        tabs: {
            label: 'Vues de Studio',
            compose: 'Composer',
            queue: 'File d’attente',
            calendar: 'Calendrier',
        },
        views: {
            compose: {
                label: 'Préparez votre prochaine publication.',
                description: 'Préparez une publication. Adaptez chaque destination.',
                alt: 'Postdot Studio rédige une publication avec des aperçus par destination',
            },
            queue: {
                label: 'Sachez ce qui va partir.',
                description: 'Suivez ce qui est prêt, planifié ou demande votre attention.',
                alt: 'File de publication Postdot avec les états des destinations et les heures planifiées',
            },
            calendar: {
                label: 'Gardez une place pour la suite.',
                description: 'Voyez vos publications sur la semaine à venir.',
                alt: 'Calendrier de publication Postdot affichant le programme de diffusion',
            },
        },
    },
    usage: {
        heading: 'Connectez vos outils.',
        intro: 'Utilisez le CLI, l’API, MCP ou n8n pour travailler sur les mêmes publications que Studio.',
        available: 'Disponible',
        future: 'À venir',
        studio: {
            description: 'Rédigez, relisez et planifiez dans votre navigateur.',
            indexLabel: 'Pour pratiquer.',
            alt: 'Postdot Studio : rédaction d’une publication avec un aperçu X',
        },
        mcp: {
            description: 'Connectez votre agent à votre installation.',
            prompt: 'Prépare les publications de la semaine prochaine.',
        },
        n8n: {
            description: 'Créez des brouillons depuis vos flux de travail.',
            medium: 'Intégration aux flux de travail',
        },
        cli: {
            description: 'Gérez les publications depuis vos scripts et vos agents.',
            terminalTitle: 'postdot : terminal',
            replayLabel: 'Rejouer l’animation du terminal',
            terminalAria: 'Terminal illustratif montrant un extrait de l’aide du CLI',
            readyAria: 'Terminal illustratif montrant un extrait de l’aide du CLI',
            inputLabel: 'Terminal illustratif montrant un extrait de l’aide du CLI',
        },
        skills: {
            title: 'Compétences pour agents',
            description: 'Instructions d’installation et de publication.',
            review: 'Relire',
            schedule: 'Planifier',
            publishFirst: 'Publiez',
            publishSecond: 'avec Postdot.',
        },
        mobile: {
            title: 'Mobile',
            description: 'Emportez votre espace de travail avec vous.',
        },
        note: {
            mobilePlanned: 'Le client mobile est prévu.',
        },
    },
    capabilities: {
        heading: 'De la place pour chaque projet.',
        intro: 'Votre contenu, vos médias et vos collaborateurs, chacun à sa place.',
        projects: {
            titleFirst: 'Des projets séparés.',
            titleSecond: 'Des personnes réunies.',
            text: 'Un espace de travail regroupe vos personnes et vos projets. Chaque projet garde ses publications, ses canaux et ses médias, avec des accès que vous contrôlez.',
        },
        media: {
            titleFirst: 'Vos médias.',
            titleSecond: 'Prêts pour la prochaine publication.',
            text: 'Conservez images et vidéos dans votre bibliothèque. Utilisez le stockage local ou connectez votre compartiment compatible S3.',
        },
        channels: {
            titleFirst: 'Des canaux intégrés.',
            titleSecond: 'Des options personnalisées aussi.',
            caption: 'Connectés, manuels ou personnalisés.',
        },
        expression: {
            title: 'À votre image.',
            yourWords: 'Vos mots,',
            yourWay: 'à votre façon.',
            caption: 'Texte, émojis et médias. Les outils s’adaptent au réseau.',
        },
        languages: {
            ariaLabel:
                'Disponible en 21 langues. L’arabe, le persan et l’ourdou se lisent de droite à gauche',
            caption: '21 langues. L’arabe, le persan et l’ourdou se lisent de droite à gauche.',
        },
    },
    faq: {
        heading: 'Questions fréquentes.',
        items: [
            {
                question: 'Quelles destinations puis-je connecter ?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr et Micropub, plus des destinations manuelles et HTTP personnalisées. Consultez les guides de connexion pour le contenu pris en charge et les conditions des comptes.',
            },
            {
                question: 'Ai-je besoin de comptes développeur pour les réseaux ?',
                answer: 'Certaines plateformes exigent votre propre application développeur ou vos propres identifiants API. Leurs règles d’accès et leurs tarifs s’appliquent à votre installation. Les guides de connexion expliquent la configuration de chaque réseau.',
            },
            {
                question: 'Chaque réseau peut-il avoir un contenu différent ?',
                answer: 'Oui. Donnez à chaque canal son propre texte, ses propres médias et son propre horaire. Vous pouvez adapter la version d’un canal indépendamment de la publication d’origine et des versions déjà publiées.',
            },
            {
                question: 'Puis-je utiliser Postdot sans agent ?',
                answer: 'Oui. Rédigez, relisez et planifiez vos publications dans Studio. Si vous voulez de l’aide pour les brouillons, demandez à un administrateur d’activer Assistant avec un modèle hébergé ou local. Vous pouvez aussi connecter votre propre agent via MCP, le CLI ou l’API.',
            },
            {
                question: 'Un brouillon créé par un agent est-il publié automatiquement ?',
                answer: 'Un brouillon non planifié reste dans votre file pour relecture. La planification et la diffusion exigent des actions et des permissions distinctes. Une clé API limitée aux brouillons permet à un agent de préparer le contenu sans pouvoir le publier.',
            },
            {
                question: 'Comment les personnes se connectent-elles ?',
                answer: 'Avec un mot de passe, plus un code d’application d’authentification si vous activez l’authentification à deux facteurs, ou avec une clé d’accès. Un administrateur peut imposer la double authentification à tout le monde et connecter votre fournisseur d’identité, par exemple Authentik ou Keycloak, depuis Studio sans modifier le déploiement. Les personnes rejoignent par invitation, sauf si l’administrateur active la création automatique de comptes par authentification unique.',
            },
            {
                question: 'Puis-je changer de base de données ou de stockage plus tard ?',
                answer: 'Oui. L’image inclut des outils pour transférer une installation entre SQLite et PostgreSQL, et les médias entre un stockage local et un stockage compatible S3. Arrêtez les serveurs et suivez le guide de transfert : changer un réglage seul ne déplace pas les données existantes.',
            },
            {
                question: 'Que faire si quelque chose cesse de fonctionner ?',
                answer: 'Si vous administrez Postdot, ouvrez Diagnostics dans Studio pour vérifier la base de données, le stockage, les e-mails, le fournisseur de connexion et les plateformes, et voir ce qui a échoué récemment. Vous pouvez joindre à votre signalement un rapport sans secrets ni contenu. Pour recueillir traces et journaux, acceptez de les envoyer à votre collecteur OpenTelemetry.',
            },
            {
                question: 'Comment mettre à jour et sauvegarder mon installation ?',
                answer: 'Lisez les notes de version avant de mettre à jour. Sauvegardez votre base de données, vos médias et vos secrets de déploiement. Les guides d’installation et d’exploitation décrivent les étapes pour chaque configuration de stockage.',
            },
        ],
    },
    closing: {
        heading: 'Exécutez Postdot sur votre propre serveur.',
        text: 'Une image Docker, avec SQLite ou PostgreSQL et vos médias dans un volume que vous sauvegardez. Le CLI, l’API et le MCP sont prêts pour vos agents.',
        agentLabel: 'Ou confiez-le à votre agent',
        copy: 'Copier',
        copied: 'Copié',
    },
}

export default copy
