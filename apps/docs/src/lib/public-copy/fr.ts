import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Mesures, flux de publication et les choix derrière Postdot.',
            },
            alternatives: {
                title: 'Alternatives',
                description:
                    'Comparez les outils de publication sur les réseaux sociaux selon leurs flux, leurs équipes, leurs intégrations et leur modèle de propriété.',
                indexTitle: 'Alternatives aux outils de publication sur les réseaux sociaux',
                indexDescription:
                    'Comparez Postdot avec Postiz, Mixpost et PostFast sur les projets, les canaux partagés, les équipes, les langues, l’automatisation, les plateformes et la propriété.',
            },
            features: {
                title: 'Publier avec Postdot',
                description:
                    'Un seul espace pour votre publication, des canaux manuels aux flux pilotés par des agents.',
            },
        },
        rssFeed: 'Flux RSS',
        readArticle: 'Lire l’article',
        readMore: 'Lire la suite',
        home: 'Accueil',
        breadcrumb: 'Fil d’Ariane',
        byAuthor: name => `Par ${name}`,
        reviewed: 'Relu le ',
        readAsMarkdown: 'Lire au format Markdown',
        onThisPage: 'Sur cette page',
        onThisPageLabel: 'Sur cette page',
        installPostdot: 'Installer Postdot',
        comparisonTableLabel: 'Tableau de comparaison',
        jumpsLabel: 'Sections de la comparaison',
        whichToolFits: 'Quel outil convient ?',
        atAGlance: 'En un coup d’œil',
    },
    alternativesIndex: {
        intro: 'Comparez Postdot avec Postiz, Mixpost et PostFast sur votre travail : planifier des publications, partager des destinations, gérer les personnes et connecter vos outils.',
        vsTitle: name => `Postdot contre ${name}`,
        compareCta: name => `Comparer Postdot et ${name}`,
        methodHeading: 'Les mêmes questions, des décisions différentes',
        methodFirst:
            'Chaque comparaison couvre les projets et les équipes, les canaux partagés et manuels, la prise en charge des plateformes, les langues, l’automatisation, la propriété et l’exploitation. L’analyse examine ensuite ce que ces différences changent pour votre travail.',
        methodSecond:
            'Postdot réunit espaces de travail, projets et canaux réutilisables dans un seul plan de publication. Vos collaborateurs peuvent travailler en anglais, en français, en espagnol ou en allemand, préparer des brouillons avec des agents ou n8n, et terminer des publications manuelles aux côtés des publications automatisées.',
        methodTryBefore: 'Lisez le ',
        methodGuideLink: 'guide de première publication',
        methodTryMiddle: ' pour essayer le flux, ou ',
        methodFeaturesLink: 'découvrez la publication avec Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Quel outil convient à votre flux ?',
        choosePostdot: 'Choisissez Postdot pour',
        chooseFor: name => `Choisissez ${name} pour`,
        tryHeading: 'Essayez Postdot sur votre propre machine',
        tryBody:
            'Un seul conteneur Docker, avec vos publications et vos médias dans un seul volume. Installez-le en quelques commandes, ajoutez un canal manuel et planifiez votre prochaine publication avant de connecter le moindre compte.',
        tryInstall: 'Installer Postdot',
        tryNetworks: 'Réseaux pris en charge',
        tryAlt: 'Postdot Studio : une publication préparée pour quatre canaux, avec un aperçu pour chacun',
        compareHeading: 'Comparez les flux',
        caption: 'Fonctionnalités et éditions documentées. Chaque cellule renvoie à sa source.',
        scrollHint: 'Faites défiler le tableau horizontalement pour comparer les éditions.',
        capability: 'Fonctionnalité',
        source: 'Source',
        sourceAria: (column, dimension) => `Source : ${column}, ${dimension}`,
        matrixCaption: name => `Postdot et ${name} : fonctionnalités par édition`,
        matrixAria: name => `Comparaison des fonctionnalités de ${name}`,
        readingNote:
            'Sur un écran étroit, faites défiler le tableau pour comparer les colonnes. « Non confirmé » désigne une fonctionnalité que nous n’avons pas établie à partir de la documentation examinée.',
    },
    legalPage: {
        lastUpdated: 'Dernière mise à jour le',
    },
    legal: {
        title: 'Mentions légales',
        description: 'Informations sur l’éditeur et l’hébergement du site Postdot.',
        updated: '23 octobre 2026',
        publisherHeading: 'Éditeur',
        publisherBefore: 'Le site postdot.app est publié par ',
        publisherAfter: ', qui est aussi le directeur de la publication. Contact : ',
        hostingHeading: 'Hébergement',
        softwareHeading: 'Logiciel et contenu',
        softwareBefore:
            'Postdot est un logiciel libre sous licence AGPL-3.0-only ; le code source est disponible sur ',
        softwareAfter:
            '. Les licences et mentions des tiers sont conservées dans le dépôt. Le nom, le logo et les textes de ce site ne sont pas couverts par cette licence, sauf indication contraire.',
        personalHeading: 'Données personnelles',
        personalBefore: 'Consultez la ',
        personalLink: 'politique de confidentialité',
        personalAfter: ' pour savoir ce que le site collecte et comment le contrôler.',
    },
    privacy: {
        title: 'Politique de confidentialité',
        description: 'Ce que le site Postdot collecte, pourquoi, et comment le contrôler.',
        updated: '23 octobre 2026',
        introFirst:
            'Cette politique couvre le site et la documentation Postdot sur postdot.app. Une installation auto-hébergée n’envoie de rapports d’erreurs du navigateur que si son administrateur les active et choisit un outil de suivi.',
        introBefore: 'Pour le logiciel, lisez ',
        introLinkFirst: 'Données de l’application et confidentialité',
        introMiddle: ' et ',
        introLinkSecond: 'Supprimer les données de l’application',
        introAfter:
            '. L’exploitant de votre installation fournit sa propre politique et traite vos demandes relatives aux données.',
        responsibleHeading: 'Qui est responsable',
        responsibleAfter: ' publie le site et est responsable des données décrites ici. Contact : ',
        audienceHeading: 'Mesure d’audience',
        audienceBefore: 'Le site mesure les visites avec ',
        audienceAfter:
            '. Cette mesure ne dépose aucun cookie, ne vous suit pas sur d’autres sites et ne conserve aucun identifiant qui pointe vers vous. Elle respecte le réglage Do Not Track de votre navigateur. Elle sert uniquement à savoir quelles pages sont lues.',
        errorHeading: 'Rapports d’erreurs du navigateur',
        errorBefore:
            'Le site envoie des rapports d’erreurs limités à un outil de suivi exploité par l’éditeur. Il respecte Do Not Track. Voyez ',
        errorLink: 'ce que contient un rapport d’erreur',
        errorAfter: '.',
        replayHeading: 'Relecture de session et cartes thermiques (uniquement si vous l’autorisez)',
        replayFirst:
            'Si vous acceptez tout, ou activez Analytics dans les paramètres des cookies, environ 15 pour cent des sessions peuvent être enregistrées avec la même installation : vues de pages, clics, défilement et mouvements de la souris. Le texte que vous saisissez est masqué avant de quitter votre navigateur. Les enregistrements servent à repérer les pages déroutantes et ne sont pas partagés. Si vous refusez, ou ne répondez pas, rien de tout cela ne fonctionne.',
        replayBefore: 'Votre choix est conservé dans un cookie nommé ',
        replayAfter: ' pendant 12 mois. Vous pouvez le modifier à tout moment :',
        feedbackHeading: 'Commentaires sur les pages',
        feedbackBody:
            'Lorsque vous envoyez un commentaire à la fin d’une page de documentation, votre message et votre note sont publiés publiquement comme un commentaire dans une discussion GitHub du dépôt Postdot, par une application GitHub. N’incluez pas d’informations personnelles. GitHub les traite selon sa propre déclaration de confidentialité. Une note dans le stockage local de votre navigateur se souvient que vous avez déjà noté une page.',
        hostingHeading: 'Hébergement',
        hostingBefore: 'Le site est servi par ',
        hostingAfter:
            '. Comme tout hébergeur, il traite des données techniques de requête (telles que votre adresse IP) pour distribuer les pages et protéger le service.',
        rightsHeading: 'Vos droits',
        rightsBody:
            'Vous pouvez demander l’accès, la rectification ou la suppression des données vous concernant, et vous opposer à leur traitement, via le canal de contact ci-dessus. Si vous êtes dans l’Union européenne, vous pouvez aussi saisir votre autorité de protection des données (en France, la CNIL).',
    },
    consent: {
        intro: {
            title: 'Aidez-nous à améliorer ce site ?',
            body: 'Les visites sont anonymes et toujours comptées. Avec votre permission, nous étudions aussi un échantillon de visites, en masquant tout ce que vous tapez.',
            privacyLink: 'Confidentialité',
            allow: 'Autoriser',
            decline: 'Refuser',
            choose: 'Choisir',
        },
        settings: {
            title: 'Votre confidentialité',
            body: 'Choisissez ce qui peut s’exécuter sur ce site. Vous pouvez changer à tout moment.',
            privacyLink: 'Politique de confidentialité',
            save: 'Enregistrer',
        },
        categories: {
            essential: {
                label: 'Essentiel',
                description: 'Fait fonctionner le site et mémorise vos choix.',
                details:
                    'Stocke ce choix dans un cookie nommé postdot-consent pendant 12 mois, ainsi que votre thème et vos notes de page dans votre navigateur. Rien ne quitte votre appareil.',
            },
            analytics: {
                label: 'Analytique',
                description:
                    'Nous aide à voir comment les lecteurs parcourent le site, pour l’améliorer.',
                details:
                    'Analyse un échantillon de visites sur notre propre serveur d’analytique, en masquant tout le texte saisi. Les comptages anonymes de visites ne demandent pas de consentement et n’utilisent pas de cookies ; ils restent actifs dans les deux cas.',
            },
        },
    },
}

export default copy
