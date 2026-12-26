import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Planejamento e colaboração', 'Conexões e automação', 'Propriedade e operação'],
    dimensions: {
        organization: 'Projetos e espaços de trabalho',
        sharing: 'Compartilhar um destino',
        manual: 'Destinos manuais',
        people: 'Usuários e permissões',
        review: 'Revisão e aprovação',
        editor: 'Editor de imagens',
        apps: 'Aplicativo para celular',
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
        review: 'Aprovação que retém uma publicação até que um membro autorizado decida, e links de revisão com validade para clientes sem conta.',
        editor: 'Editor com camadas, designs salvos, modelos e ferramentas de desenho, também disponível para agentes por API, CLI e MCP.',
        apps: 'Aplicativo Android que se conecta à sua instalação, fornecido como APK a cada versão; ainda não está nas lojas de aplicativos.',
        networks:
            '26 redes integradas, de Bluesky, Mastodon e X a blogs, fóruns, feeds e chat, além de destinos manuais e HTTP personalizados; os formatos variam por provedor.',
        languages:
            '21 idiomas de interface no Studio, incluindo árabe, persa e urdu em layouts da direita para a esquerda.',
        agents: 'CLI, API HTTP, MCP e skills de agentes, além de um assistente no Studio que usa o modelo que você conectar.',
        n8n: 'Nó da comunidade para n8n auto-hospedado: listar projetos e canais, criar rascunhos de texto e ler publicações.',
        insights:
            'Histórico de entrega para cada publicação, engajamento salvo e caixa de entrada de comentários onde uma plataforma os compartilha, como Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram e DEV.to.',
        model: 'Aplicativo AGPL-3.0-only, sem edição paga de recursos nem licença por assento.',
        hosting:
            'Um único serviço de aplicativo. SQLite ou PostgreSQL; mídia local ou compatível com S3, escolhidos de forma independente. Com SQLite, os backups são feitos e restaurados no Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Planejar projetos separados em torno dos mesmos destinos',
            summary:
                'Compare acesso a projetos, reutilização de canais, publicação manual, relatórios e automação entre dois agendadores de código aberto.',
            postdotFit: [
                'Reutilize um destino entre vários projetos sem duplicar sua conexão.',
                'Planeje envios manuais ao lado de publicações automatizadas.',
                'Retenha uma publicação até alguém aprová-la e rode tudo em um só contêiner.',
            ],
            otherFit: [
                'Publique em destinos que o Postdot não alcança, como Google Business Profile, Twitch, Tumblr e VK.',
                'Acompanhe análises por conta em mais redes.',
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
                editor: [
                    'Editor de design integrado; instalações auto-hospedadas precisam da própria chave Polotno.',
                ],
                apps: ['Não confirmado.'],
                networks: [
                    'Documenta mais de 30 destinos, incluindo Google Business Profile, Twitch, Kick, Tumblr e VK.',
                ],
                languages: [
                    'Inglês, francês, espanhol, alemão e outros idiomas na configuração de locale ativa.',
                ],
                agents: ['CLI, API REST e MCP, com guias de configuração de agentes.'],
                n8n: ['Nó da comunidade para agendar posts a partir de fluxos do n8n.'],
                insights: ['Análise por conta e por post para redes e tipos de conta suportados.'],
                model: ['Aplicativo AGPL auto-hospedado e planos Cloud pagos.'],
                hosting: [
                    'A auto-hospedagem precisa de PostgreSQL, Redis e Temporal, com pelo menos 2 GB de memória e 8 GB recomendados; Cloud também está disponível.',
                ],
            },
        },
        mixpost: {
            angle: 'Espaços de trabalho, idiomas e integrações no aplicativo gratuito',
            summary:
                'Veja quais capacidades pertencem ao Mixpost Lite, quais exigem Pro, e como o Postdot trata equipes, provedores e integrações.',
            postdotFit: [
                'Use todas as 26 conexões documentadas de provedores no mesmo aplicativo gratuito.',
                'Mantenha projetos, destinos compartilhados e canais manuais juntos.',
                'Use o Studio em 21 idiomas e acesso por CLI, API e MCP sem comprar uma edição de recursos.',
            ],
            otherFit: [
                'Use as cadeias de aprovação em várias etapas do Pro e seus relatórios avançados.',
                'Publique no Google Business Profile, que o Postdot não alcança.',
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
                editor: ['Não confirmado.', 'Não confirmado.'],
                apps: ['Não confirmado.', 'Não confirmado.'],
                networks: [
                    'Páginas do Facebook, X, Mastodon, Bluesky e Pixelfed.',
                    'Doze redes, somando Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest e Google Business Profile.',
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
                    'Repositório público gratuito, sob AGPL-3.0 desde a versão 3.',
                    'Licença comercial de $299 uma única vez; um ano de atualizações e uso duradouro da versão comprada.',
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
                'Adicione contas, pessoas e projetos sem um plano que conte quantos você tem.',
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
                editor: ['Importa designs do Canva; um editor integrado não foi confirmado.'],
                apps: ['Aplicativos nativos para iOS e Android.'],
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
