import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Planejamento e colaboração', 'Conexões e automação', 'Propriedade e operação'],
    dimensions: {
        organization: 'Projetos e espaços de trabalho',
        sharing: 'Compartilhar um destino',
        manual: 'Destinos manuais',
        people: 'Usuários e permissões',
        review: 'Revisão e aprovação',
        networks: 'Redes e formatos',
        languages: 'Idiomas da interface',
        agents: 'Agentes e API',
        n8n: 'Integração com n8n',
        insights: 'Análise e engajamento',
        model: 'Modelo de software e comercial',
        hosting: 'Implantação',
    },
    postdotTexts: {
        organization: 'Espaços de trabalho com projetos, grupos e acesso limitado por projeto.',
        sharing:
            'Um canal e uma conexão reutilizados entre projetos, com cadência compartilhada e horários ocupados.',
        manual: 'Prepare, agende e registre publicações que você mesmo entrega.',
        people: 'Proprietário, administrador ou membro do espaço; proprietário, editor ou visualizador do projeto; grupos e convites.',
        review: 'Revisão de rascunhos no Studio, agendamento explícito e publicação controlada por permissões.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook e Instagram; os formatos variam por provedor.',
        languages:
            '21 idiomas de interface no Studio, incluindo árabe, persa e urdu em layouts da direita para a esquerda.',
        agents: 'CLI, API HTTP, MCP e skills de agentes instaláveis.',
        n8n: 'Nó da comunidade para n8n auto-hospedado: listar projetos e canais, criar rascunhos de texto e ler publicações.',
        insights:
            'Observações salvas de provedores para Bluesky, Mastodon e DEV.to; conversas no Bluesky e Mastodon.',
        model: 'Aplicativo AGPL-3.0-only, sem edição paga de recursos nem licença por assento.',
        hosting:
            'Um único serviço de aplicativo. SQLite ou PostgreSQL; mídia local ou compatível com S3, escolhidos de forma independente.',
    },
    alternatives: {
        postiz: {
            angle: 'Planejar projetos separados em torno dos mesmos destinos',
            summary:
                'Compare acesso a projetos, reutilização de canais, publicação manual, relatórios e automação entre dois agendadores de código aberto.',
            postdotFit: [
                'Reutilize um destino entre vários projetos sem duplicar sua conexão.',
                'Planeje envios manuais ao lado de publicações automatizadas.',
                'Dê acesso limitado a colaboradores e use o Studio em inglês, francês, espanhol, alemão ou italiano.',
            ],
            otherFit: [
                'Publique para um catálogo de redes mais amplo, incluindo YouTube, TikTok e Pinterest.',
                'Use links de prévia para clientes e análise de conta mais ampla.',
                'Escolha um serviço Cloud gerenciado em vez de operar uma instalação.',
            ],
            values: {
                organization: ['Organizações com canais organizados em grupos de clientes.'],
                sharing: ['Cada canal pertence a no máximo um grupo de clientes.'],
                manual: ['Não confirmado.'],
                people: [
                    'Papéis User, Admin e Super Admin. Instalações auto-hospedadas incluem membros da equipe.',
                ],
                review: [
                    'Links públicos de prévia com comentários. O agendamento continua uma ação separada; a aprovação não é um estado bloqueante.',
                ],
                networks: [
                    'Documenta 34 destinos, incluindo vídeo, redes sociais, comunidades e plataformas de publicação.',
                ],
                languages: [
                    'Inglês, francês, espanhol, alemão e outros idiomas na configuração de locale ativa.',
                ],
                agents: ['CLI, API REST e MCP, com guias de configuração de agentes.'],
                n8n: ['Nó da comunidade para agendar posts a partir de fluxos do n8n.'],
                insights: ['Análise por conta e por post para redes e tipos de conta suportados.'],
                model: ['Aplicativo AGPL auto-hospedado e planos Cloud pagos.'],
                hosting: [
                    'A auto-hospedagem usa PostgreSQL, Redis e Temporal; Cloud também está disponível.',
                ],
            },
        },
        mixpost: {
            angle: 'Espaços de trabalho, idiomas e integrações no aplicativo gratuito',
            summary:
                'Veja quais capacidades pertencem ao Mixpost Lite, quais exigem Pro, e como o Postdot trata equipes, provedores e integrações.',
            postdotFit: [
                'Use as nove conexões documentadas de provedores no mesmo aplicativo gratuito.',
                'Mantenha projetos, destinos compartilhados e canais manuais juntos.',
                'Use quatro idiomas do Studio e acesso por CLI, API e MCP sem comprar uma edição de recursos.',
            ],
            otherFit: [
                'Use os fluxos de aprovação da Pro, a caixa de engajamento e relatórios avançados.',
                'Trabalhe com seu catálogo pago mais amplo de provedores e idiomas de interface.',
                'Escolha seu suporte comercial, serviço Cloud ou recursos Enterprise SaaS.',
            ],
            values: {
                organization: [
                    'Conjunto essencial de agendamento e gerenciamento de mídia.',
                    'Espaços de trabalho multitenant para clientes e marcas.',
                ],
                sharing: [
                    'Não confirmado.',
                    'Espaços de trabalho isolados; reutilização de canais entre projetos não confirmada.',
                ],
                manual: ['Não confirmado.', 'Não confirmado.'],
                people: [
                    'A página de preços coloca a colaboração em equipe no Pro.',
                    'Usuários, papéis e permissões de aprovação por espaço de trabalho.',
                ],
                review: [
                    'O fluxo de aprovação está listado no Pro.',
                    'Fluxos de aprovação com comentários de revisão e histórico de atividades.',
                ],
                networks: [
                    'Páginas do Facebook, X e Mastodon.',
                    'Catálogo mais amplo incluindo Instagram, LinkedIn, YouTube, TikTok e Pinterest.',
                ],
                languages: [
                    'A interface multilíngue está listada no Pro.',
                    'Vários idiomas de interface, incluindo inglês, francês, espanhol e alemão; preferência por usuário.',
                ],
                agents: [
                    'O guia de agentes exclui explicitamente o acesso de agentes do Lite.',
                    'MCP, CLI e API REST incluídos no Pro auto-hospedado.',
                ],
                n8n: [
                    'Não confirmado.',
                    'A documentação da API inclui um nó da comunidade do n8n.',
                ],
                insights: ['Análise básica.', 'Análise avançada e caixa de engajamento.'],
                model: [
                    'Repositório público Lite gratuito sob licença MIT.',
                    'Licença comercial única; um ano de atualizações e uso perpétuo da versão comprada.',
                ],
                hosting: [
                    'Auto-hospedado: Docker, instalação PHP ou aplicativo Laravel existente.',
                    'Aplicativo comercial auto-hospedado; uma oferta Cloud separada está disponível.',
                ],
            },
        },
        postfast: {
            angle: 'Seu próprio espaço de publicação ou um serviço gerenciado',
            summary:
                'Compare organização de projetos, aprovações de equipe, acesso de agentes, n8n e limites de conta com o produto hospedado em postfa.st.',
            postdotFit: [
                'Opere o aplicativo e escolha como armazenar seus dados e mídias.',
                'Reutilize canais entre projetos e inclua destinos manuais no plano.',
                'Gerencie espaços de trabalho, pessoas e papéis de projeto sem assentos de software nem níveis de conta.',
            ],
            otherFit: [
                'Comece com um serviço gerenciado e conexões de plataformas pré-configuradas.',
                'Exija um estado Aprovado antes de publicar, com permissões de equipe ajustáveis.',
                'Use um nó de n8n verificado com operações de publicação, mídia e análise.',
            ],
            values: {
                organization: [
                    'Espaços de trabalho isolados para contas, calendários, conteúdo e membros.',
                ],
                sharing: ['Cada espaço de trabalho tem suas próprias contas e conteúdo.'],
                manual: ['Não confirmado.'],
                people: [
                    'Papéis Admin, Editor e Client com permissões por usuário; revisores convidados ocupam vagas de usuário no espaço.',
                ],
                review: [
                    'Só publicam posts no estado Aprovado. A barreira vale para posts criados por pessoas ou integrações.',
                ],
                networks: [
                    'Anuncia 11 redes, incluindo YouTube, TikTok, Pinterest, Threads e Google Business Profile.',
                ],
                languages: ['Não confirmado.'],
                agents: ['API REST, MCP e conectores hospedados para clientes de IA.'],
                n8n: [
                    'Nó verificado para n8n Cloud e auto-hospedado, incluindo posts, análise e URLs de upload de mídia.',
                ],
                insights: ['Análise e Social Inbox; o escopo depende do plano e da plataforma.'],
                model: [
                    'Planos de assinatura hospedados com cotas de contas, espaços, usuários e filas.',
                ],
                hosting: [
                    'Serviço PostFast gerenciado; o operador não implanta o aplicativo de publicação.',
                ],
            },
        },
    },
}

export default texts
