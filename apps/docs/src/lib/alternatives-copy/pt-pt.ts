import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Planeamento e colaboração', 'Ligações e automação', 'Propriedade e operação'],
    dimensions: {
        organization: 'Projetos e espaços de trabalho',
        sharing: 'Partilha de um destino',
        manual: 'Destinos manuais',
        people: 'Utilizadores e permissões',
        review: 'Revisão e aprovação',
        editor: 'Editor de imagens',
        apps: 'Aplicação para o telemóvel',
        networks: 'Redes e formatos',
        languages: 'Idiomas da interface',
        agents: 'Agentes e API',
        n8n: 'Integração com o n8n',
        insights: 'Estatísticas e interação',
        model: 'Software e modelo comercial',
        hosting: 'Instalação',
    },
    postdotTexts: {
        organization: 'Espaços de trabalho com projetos, grupos e acessos limitados ao projeto.',
        sharing:
            'Um canal e uma ligação reutilizados entre projetos, com cadência partilhada e horários ocupados.',
        manual: 'Prepare, agende e registe as publicações que entrega você mesmo.',
        people: 'Proprietário, administrador ou membro do espaço; proprietário, editor ou leitor do projeto; grupos e convites.',
        review: 'Aprovação que retém uma publicação até que um membro autorizado decida, e ligações de revisão com validade para clientes sem conta.',
        editor: 'Editor com camadas, designs guardados, modelos e ferramentas de desenho, também disponível para agentes através da API, CLI e MCP.',
        apps: 'Aplicação Android que se liga à sua instalação, fornecida como APK com cada versão; ainda não está nas lojas de aplicações.',
        networks:
            '26 redes integradas, de Bluesky, Mastodon e X a blogues, fóruns, feeds e chat, além de destinos manuais e HTTP personalizados; os formatos variam consoante o fornecedor.',
        languages:
            '21 idiomas de interface no Studio, incluindo árabe, persa e urdu em layouts da direita para a esquerda.',
        agents: 'CLI, API HTTP, MCP e competências de agente, além de um assistente no Studio que usa o modelo que ligar.',
        n8n: 'Nó comunitário para n8n alojado por si: listar projetos e canais, criar rascunhos de texto e ler publicações.',
        insights:
            'Histórico de entrega para cada publicação, interação guardada e caixa de entrada de comentários onde uma plataforma os partilha, como Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram e DEV.to.',
        model: 'Aplicação AGPL-3.0-only, sem edição de funcionalidades pagas nem licença por utilizador.',
        hosting:
            'Um serviço de aplicação. SQLite ou PostgreSQL; ficheiros locais ou compatíveis com S3, escolhidos em separado. Com SQLite, as cópias de segurança são criadas e restauradas no Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Planear projetos separados em torno dos mesmos destinos',
            summary:
                'Compare o acesso a projetos, a reutilização de canais, a publicação manual, os relatórios e a automação em dois agendadores de código aberto.',
            postdotFit: [
                'Reutilize um destino em vários projetos sem duplicar a sua ligação.',
                'Planeie submissões manuais ao lado das publicações automáticas.',
                'Retenha uma publicação até alguém a aprovar e execute tudo num só contentor.',
            ],
            otherFit: [
                'Publique em destinos que o Postdot não alcança, como Google Business Profile, Twitch, Tumblr e VK.',
                'Acompanhe estatísticas ao nível da conta em mais redes.',
                'Escolha um serviço Cloud gerido em vez de operar uma instalação.',
            ],
            values: {
                organization: ['Organizações com canais agrupados em grupos de clientes.'],
                sharing: ['Cada canal pertence a um único grupo de clientes, no máximo.'],
                manual: ['Não confirmado.'],
                people: [
                    'Funções de utilizador, administrador e superadministrador. As instalações alojadas por si incluem membros de equipa.',
                ],
                review: [
                    'Ligações de pré-visualização públicas com comentários. O agendamento continua a ser uma ação separada; a aprovação não é um estado bloqueante.',
                ],
                editor: [
                    'Editor de design integrado; as instalações auto-hospedadas precisam da sua própria chave Polotno.',
                ],
                apps: ['Não confirmado.'],
                networks: [
                    'Documenta mais de 30 destinos, incluindo Google Business Profile, Twitch, Kick, Tumblr e VK.',
                ],
                languages: [
                    'Inglês, francês, espanhol, alemão e idiomas adicionais na configuração de idioma ativa.',
                ],
                agents: ['CLI, API REST e MCP, com guias de configuração de agentes.'],
                n8n: ['Nó comunitário para agendar publicações a partir de fluxos do n8n.'],
                insights: [
                    'Estatísticas ao nível da conta e por publicação para as redes e tipos de conta suportados.',
                ],
                model: ['Aplicação AGPL alojada por si e planos Cloud pagos.'],
                hosting: [
                    'O alojamento próprio precisa de PostgreSQL, Redis e Temporal, com pelo menos 2 GB de memória e 8 GB recomendados; também há Cloud.',
                ],
            },
        },
        mixpost: {
            angle: 'Espaços de trabalho, idiomas e integrações na aplicação gratuita',
            summary:
                'Veja que capacidades pertencem ao Mixpost Lite, quais exigem o Pro, e como o Postdot trata equipas, fornecedores e integrações.',
            postdotFit: [
                'Use as 26 ligações a fornecedores documentadas na mesma aplicação gratuita.',
                'Mantenha projetos, destinos partilhados e canais manuais no mesmo lugar.',
                'Use o Studio em 21 idiomas e acesso por CLI, API e MCP sem comprar uma edição de funcionalidades.',
            ],
            otherFit: [
                'Use as cadeias de aprovação em várias etapas e os relatórios avançados do Pro.',
                'Publique no Google Business Profile, que o Postdot não alcança.',
                'Escolha o seu suporte comercial, o serviço Cloud ou as funcionalidades Enterprise SaaS.',
            ],
            values: {
                organization: [
                    'Conjunto essencial de funcionalidades de agendamento e gestão de ficheiros.',
                    'Espaços de trabalho multi-inquilino para clientes e marcas.',
                ],
                sharing: [
                    'Não confirmado.',
                    'Espaços isolados; reutilização de canais entre projetos não confirmada.',
                ],
                manual: ['Não confirmado.', 'Não confirmado.'],
                people: [
                    'A página de preços coloca a colaboração em equipa no Pro.',
                    'Utilizadores, funções e permissões de aprovação por espaço de trabalho.',
                ],
                review: [
                    'O fluxo de aprovação está listado no Pro.',
                    'Fluxos de aprovação com comentários de revisão e histórico de atividade.',
                ],
                editor: ['Não confirmado.', 'Não confirmado.'],
                apps: ['Não confirmado.', 'Não confirmado.'],
                networks: [
                    'Páginas de Facebook, X, Mastodon, Bluesky e Pixelfed.',
                    'Doze redes, acrescentando Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest e Google Business Profile.',
                ],
                languages: [
                    'A interface multilingue está listada no Pro.',
                    'Vários idiomas de interface, incluindo inglês, francês, espanhol e alemão; preferência por utilizador.',
                ],
                agents: [
                    'O guia de agentes exclui explicitamente o acesso de agentes no Lite.',
                    'MCP, CLI e API REST incluídos no Pro alojado por si.',
                ],
                n8n: [
                    'Não confirmado.',
                    'A documentação da API inclui um nó comunitário para o n8n.',
                ],
                insights: [
                    'Estatísticas básicas.',
                    'Estatísticas avançadas e caixa de entrada de interação.',
                ],
                model: [
                    'Repositório público gratuito, sob AGPL-3.0 desde a versão 3.',
                    'Licença comercial de $299 de pagamento único; um ano de atualizações e uso duradouro da versão comprada.',
                ],
                hosting: [
                    'Alojamento próprio: Docker, instalação PHP ou aplicação Laravel existente.',
                    'Aplicação comercial alojada por si; também há uma oferta Cloud separada.',
                ],
            },
        },
        postfast: {
            angle: 'O seu próprio espaço de publicação ou um serviço gerido',
            summary:
                'Compare a organização dos projetos, as aprovações de equipa, o acesso de agentes, o n8n e os limites de conta com o produto alojado em postfa.st.',
            postdotFit: [
                'Opere a aplicação e escolha onde ficam os seus dados e ficheiros.',
                'Reutilize canais entre projetos e inclua destinos manuais no plano.',
                'Adicione contas, pessoas e projetos sem um plano que os conte.',
            ],
            otherFit: [
                'Comece com um serviço gerido e ligações de plataforma pré-configuradas.',
                'Exija o estado Aprovado antes de publicar, com permissões de equipa ajustáveis.',
                'Use um nó verificado para o n8n com operações de publicação, ficheiros e estatísticas.',
            ],
            values: {
                organization: [
                    'Espaços de trabalho isolados para contas, calendários, conteúdo e membros.',
                ],
                sharing: ['Cada espaço de trabalho tem as suas próprias contas e conteúdo.'],
                manual: ['Não confirmado.'],
                people: [
                    'Funções de administrador, editor e cliente com permissões por utilizador; os revisores convidados contam para os limites do espaço de trabalho.',
                ],
                review: [
                    'Só as publicações aprovadas são publicadas. A regra aplica-se às publicações criadas por pessoas ou por integrações.',
                ],
                editor: ['Importa designs do Canva; um editor integrado não está confirmado.'],
                apps: ['Aplicações nativas para iOS e Android.'],
                networks: [
                    'Anuncia 11 redes, incluindo YouTube, TikTok, Pinterest, Threads e Google Business Profile.',
                ],
                languages: ['Não confirmado.'],
                agents: ['API REST, MCP e conectores alojados para clientes de IA.'],
                n8n: [
                    'Nó verificado para o n8n Cloud e o n8n alojado por si, incluindo publicações, estatísticas e endereços de carregamento.',
                ],
                insights: [
                    'Estatísticas e caixa de entrada social; o âmbito depende do plano e da plataforma.',
                ],
                model: [
                    'Planos de subscrição alojados, com limites de contas, espaços, utilizadores e fila.',
                ],
                hosting: [
                    'Serviço PostFast gerido; o operador não instala a aplicação de publicação.',
                ],
            },
        },
    },
}

export default texts
