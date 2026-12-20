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
        review: 'Relecture des brouillons dans Studio, planification explicite et publication contrôlée par les permissions.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook et Instagram ; les formats varient selon le fournisseur.',
        languages:
            '21 langues d’interface dans Studio, dont l’arabe, le persan et l’ourdou en mise en page de droite à gauche.',
        agents: 'CLI, API HTTP, MCP et compétences d’agent installables.',
        n8n: 'Nœud communautaire pour n8n auto-hébergé : lister projets et canaux, créer des brouillons texte et lire les publications.',
        insights:
            'Observations fournisseurs enregistrées pour Bluesky, Mastodon et DEV.to ; conversations Bluesky et Mastodon.',
        model: 'Application AGPL-3.0-only, sans édition payante ni licence par siège.',
        hosting:
            'Un seul service applicatif. SQLite ou PostgreSQL ; stockage local ou compatible S3, choisi indépendamment.',
    },
    alternatives: {
        postiz: {
            angle: 'Planifier des projets séparés autour des mêmes destinations',
            summary:
                'Comparez l’accès aux projets, la réutilisation des canaux, la publication manuelle, les rapports et l’automatisation entre deux planificateurs libres.',
            postdotFit: [
                'Réutilisez une destination entre plusieurs projets sans dupliquer sa connexion.',
                'Planifiez les soumissions manuelles aux côtés des publications automatisées.',
                'Donnez aux collaborateurs un accès limité et utilisez Studio en anglais, français, espagnol, allemand ou italien.',
            ],
            otherFit: [
                'Publiez vers un catalogue de réseaux plus large, dont YouTube, TikTok et Pinterest.',
                'Utilisez les liens d’aperçu client et une analytique de compte plus large.',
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
                networks: [
                    'Documente 34 destinations, dont vidéo, réseaux sociaux, communautés et plateformes de publication.',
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
                    'L’auto-hébergement utilise PostgreSQL, Redis et Temporal ; le Cloud est aussi disponible.',
                ],
            },
        },
        mixpost: {
            angle: 'Espaces de travail, langues et intégrations dans l’application gratuite',
            summary:
                'Voyez quelles fonctionnalités appartiennent à Mixpost Lite, lesquelles exigent Pro, et comment Postdot traite équipes, fournisseurs et intégrations.',
            postdotFit: [
                'Utilisez les neuf connexions fournisseurs documentées dans la même application gratuite.',
                'Gardez projets, destinations partagées et canaux manuels ensemble.',
                'Utilisez quatre langues de Studio et l’accès CLI, API et MCP sans acheter d’édition payante.',
            ],
            otherFit: [
                'Utilisez les flux d’approbation Pro, la boîte d’engagement et les rapports avancés.',
                'Travaillez avec son catalogue payant plus large de fournisseurs et de langues d’interface.',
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
                networks: [
                    'Pages Facebook, X et Mastodon.',
                    'Catalogue plus large dont Instagram, LinkedIn, YouTube, TikTok et Pinterest.',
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
                    'Dépôt public Lite gratuit sous licence MIT.',
                    'Licence commerciale unique ; un an de mises à jour et usage perpétuel de la version achetée.',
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
                'Gérez espaces de travail, personnes et rôles de projet sans sièges logiciels ni niveaux de compte.',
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
