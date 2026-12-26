import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: [
        'Planification et collaboration',
        'Connexions et automatisation',
        'Propriété et exploitation',
    ],
    dimensions: {
        organization: 'Projets et espaces de travail',
        sharing: 'Partager une destination',
        manual: 'Destinations manuelles',
        people: 'Utilisateurs et permissions',
        review: 'Relecture et approbation',
        editor: 'Éditeur d’images',
        apps: 'Application pour téléphone',
        networks: 'Réseaux et formats',
        languages: 'Langues de l’interface',
        agents: 'Agents et API',
        n8n: 'Intégration n8n',
        insights: 'Analytique et engagement',
        model: 'Modèle logiciel et commercial',
        hosting: 'Déploiement',
    },
    postdotTexts: {
        organization:
            'Des espaces de travail contenant projets, groupes et accès limité aux projets.',
        sharing:
            'Un canal et une connexion réutilisés entre plusieurs projets, avec cadence partagée et créneaux occupés.',
        manual: 'Préparez, planifiez et enregistrez les publications que vous livrez vous-même.',
        people: 'Propriétaire, administrateur ou membre d’espace de travail ; propriétaire, éditeur ou lecteur de projet ; groupes et invitations.',
        review: 'Approbation qui retient une publication jusqu’à ce qu’un membre autorisé décide, et liens de relecture temporaires pour les clients sans compte.',
        editor: 'Un éditeur avec calques, créations enregistrées, modèles et outils de dessin, ouvert aussi aux agents par l’API, la CLI et MCP.',
        apps: 'Une application Android qui se connecte à votre installation, fournie en APK avec chaque version ; pas encore dans les boutiques d’applications.',
        networks:
            '26 réseaux intégrés, de Bluesky, Mastodon et X aux blogs, forums, flux et messageries, plus des destinations manuelles et HTTP personnalisées ; les formats varient selon le fournisseur.',
        languages:
            '21 langues d’interface dans Studio, dont l’arabe, le persan et l’ourdou en mise en page de droite à gauche.',
        agents: 'CLI, API HTTP, MCP et compétences d’agent, plus un assistant dans Studio qui utilise le modèle que vous connectez.',
        n8n: 'Nœud communautaire pour n8n auto-hébergé : lister projets et canaux, créer des brouillons texte et lire les publications.',
        insights:
            'Historique de livraison pour chaque publication, engagement enregistré et boîte de réception de commentaires là où une plateforme les partage, comme Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram et DEV.to.',
        model: 'Application AGPL-3.0-only, sans édition payante ni licence par siège.',
        hosting:
            'Un seul service applicatif. SQLite ou PostgreSQL ; stockage local ou compatible S3, choisi indépendamment. Avec SQLite, les sauvegardes se font et se restaurent depuis Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Planifier des projets séparés autour des mêmes destinations',
            summary:
                'Comparez l’accès aux projets, la réutilisation des canaux, la publication manuelle, les rapports et l’automatisation entre deux planificateurs libres.',
            postdotFit: [
                'Réutilisez une destination entre plusieurs projets sans dupliquer sa connexion.',
                'Planifiez les soumissions manuelles aux côtés des publications automatisées.',
                'Retenez une publication jusqu’à ce que quelqu’un l’approuve, et faites tout tourner dans un seul conteneur.',
            ],
            otherFit: [
                'Publiez vers des destinations que Postdot n’atteint pas, comme Google Business Profile, Twitch, Tumblr et VK.',
                'Suivez l’analytique par compte sur davantage de réseaux.',
                'Choisissez un service Cloud géré plutôt que d’exploiter une installation.',
            ],
            values: {
                organization: ['Des organisations dont les canaux sont regroupés par clients.'],
                sharing: ['Chaque canal appartient à au plus un groupe client.'],
                manual: ['Non confirmé.'],
                people: [
                    'Rôles User, Admin et Super Admin. Les installations auto-hébergées incluent les membres d’équipe.',
                ],
                review: [
                    'Liens d’aperçu publics avec commentaires. La planification reste une action distincte ; l’approbation n’est pas un état bloquant.',
                ],
                editor: [
                    'Éditeur graphique intégré ; les installations auto-hébergées doivent fournir leur propre clé Polotno.',
                ],
                apps: ['Non confirmé.'],
                networks: [
                    'Documente plus de 30 destinations, dont Google Business Profile, Twitch, Kick, Tumblr et VK.',
                ],
                languages: [
                    'Anglais, français, espagnol, allemand et langues supplémentaires dans la configuration de locale active.',
                ],
                agents: ['CLI, API REST et MCP, avec des guides de configuration pour agents.'],
                n8n: ['Nœud communautaire pour planifier des publications depuis des flux n8n.'],
                insights: [
                    'Analytique par compte et par publication pour les réseaux et types de compte pris en charge.',
                ],
                model: ['Application auto-hébergée AGPL et offres Cloud payantes.'],
                hosting: [
                    'L’auto-hébergement demande PostgreSQL, Redis et Temporal, avec au moins 2 Go de mémoire et 8 Go recommandés ; le Cloud est aussi disponible.',
                ],
            },
        },
        mixpost: {
            angle: 'Espaces de travail, langues et intégrations dans l’application gratuite',
            summary:
                'Voyez quelles fonctionnalités appartiennent à Mixpost Lite, lesquelles exigent Pro, et comment Postdot traite équipes, fournisseurs et intégrations.',
            postdotFit: [
                'Utilisez les 26 connexions fournisseurs documentées dans la même application gratuite.',
                'Gardez projets, destinations partagées et canaux manuels ensemble.',
                'Utilisez Studio en 21 langues et l’accès CLI, API et MCP sans acheter d’édition payante.',
            ],
            otherFit: [
                'Utilisez les chaînes d’approbation en plusieurs étapes de Pro et ses rapports avancés.',
                'Publiez sur Google Business Profile, que Postdot n’atteint pas.',
                'Choisissez son support commercial, son service Cloud ou ses fonctionnalités Enterprise SaaS.',
            ],
            values: {
                organization: [
                    'Fonctionnalités essentielles de planification et de gestion de médias.',
                    'Des espaces de travail multi-locataires pour clients et marques.',
                ],
                sharing: [
                    'Non confirmé.',
                    'Espaces de travail isolés ; la réutilisation de canaux entre projets n’est pas confirmée.',
                ],
                manual: ['Non confirmé.', 'Non confirmé.'],
                people: [
                    'La page de tarifs place la collaboration d’équipe dans Pro.',
                    'Utilisateurs, rôles et permissions d’approbation par espace de travail.',
                ],
                review: [
                    'Le flux d’approbation est listé dans Pro.',
                    'Flux d’approbation avec commentaires de relecture et historique d’activité.',
                ],
                editor: ['Non confirmé.', 'Non confirmé.'],
                apps: ['Non confirmé.', 'Non confirmé.'],
                networks: [
                    'Pages Facebook, X, Mastodon, Bluesky et Pixelfed.',
                    'Douze réseaux, en ajoutant Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest et Google Business Profile.',
                ],
                languages: [
                    'L’interface multilingue est listée dans Pro.',
                    'Plusieurs langues d’interface, dont l’anglais, le français, l’espagnol et l’allemand ; préférence par utilisateur.',
                ],
                agents: [
                    'Le guide des agents exclut explicitement l’accès agent de Lite.',
                    'MCP, CLI et API REST inclus dans Pro auto-hébergé.',
                ],
                n8n: ['Non confirmé.', 'La documentation API inclut un nœud communautaire n8n.'],
                insights: ['Analytique de base.', 'Analytique avancée et boîte d’engagement.'],
                model: [
                    'Dépôt public gratuit, sous AGPL-3.0 depuis la version 3.',
                    'Licence commerciale à 299 $ en une fois ; un an de mises à jour et usage durable de la version achetée.',
                ],
                hosting: [
                    'Auto-hébergé : Docker, installation PHP ou application Laravel existante.',
                    'Application commerciale auto-hébergée ; une offre Cloud distincte est disponible.',
                ],
            },
        },
        postfast: {
            angle: 'Votre propre espace de publication ou un service géré',
            summary:
                'Comparez l’organisation des projets, les approbations d’équipe, l’accès des agents, n8n et les limites de compte avec le produit hébergé sur postfa.st.',
            postdotFit: [
                'Exploitez l’application et choisissez comment stocker ses données et ses médias.',
                'Réutilisez les canaux entre projets et incluez des destinations manuelles dans le plan.',
                'Ajoutez des comptes, des personnes et des projets sans offre qui les compte.',
            ],
            otherFit: [
                'Démarrez avec un service géré et des connexions de plateformes préconfigurées.',
                'Exigez un état Approuvé avant publication, avec des permissions d’équipe réglables.',
                'Utilisez un nœud n8n vérifié avec opérations de publication, de médias et d’analytique.',
            ],
            values: {
                organization: [
                    'Des espaces de travail isolés pour comptes, calendriers, contenus et membres.',
                ],
                sharing: ['Chaque espace de travail a ses propres comptes et contenus.'],
                manual: ['Non confirmé.'],
                people: [
                    'Rôles Admin, Editor et Client avec permissions par utilisateur ; les relecteurs invités comptent dans les limites de l’espace.',
                ],
                review: [
                    'Seules les publications approuvées sont publiées. La barrière s’applique aux publications créées par des personnes ou des intégrations.',
                ],
                editor: [
                    'Importe les créations de Canva ; la présence d’un éditeur intégré n’est pas confirmée.',
                ],
                apps: ['Applications natives pour iOS et Android.'],
                networks: [
                    'Annonce 11 réseaux, dont YouTube, TikTok, Pinterest, Threads et Google Business Profile.',
                ],
                languages: ['Non confirmé.'],
                agents: ['API REST, MCP et connecteurs hébergés pour clients IA.'],
                n8n: [
                    'Nœud vérifié pour n8n Cloud et n8n auto-hébergé, dont publications, analytique et URL d’envoi de médias.',
                ],
                insights: [
                    'Analytique et boîte sociale ; la portée dépend de l’offre et de la plateforme.',
                ],
                model: [
                    'Offres d’abonnement hébergées avec quotas de comptes, d’espaces, d’utilisateurs et de files.',
                ],
                hosting: [
                    'Service PostFast géré ; l’exploitant ne déploie pas l’application de publication.',
                ],
            },
        },
    },
}

export default texts
