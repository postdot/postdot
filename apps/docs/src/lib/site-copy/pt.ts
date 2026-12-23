import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: agendador de redes sociais autohospedado',
        description:
            'Escreva, adapte e agende publicações por canal em um app aberto e autohospedado. Uma imagem Docker, SQLite ou PostgreSQL, e uma CLI, uma API e um MCP para agentes.',
    },
    header: {
        skipToContent: 'Ir para o conteúdo',
        primaryNavigation: 'Navegação principal',
        home: 'Início do Postdot',
        menu: 'Menu',
        install: 'Instalar',
        product: 'Produto',
        alternatives: 'Alternativas',
        blog: 'Blog',
        documentation: 'Documentação',
    },
    languageMenu: {
        label: 'Escolher idioma',
    },
    footer: {
        home: 'Início do Postdot',
        documentationLinks: 'Links para a documentação',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Tour pelo Studio',
            forAgents: 'Para agentes',
            questions: 'Perguntas',
            publishingWorkflows: 'Fluxos de publicação',
            alternatives: 'Alternativas',
            blog: 'Blog',
        },
        guides: {
            heading: 'Guias',
            installation: 'Instalação',
            apiAndCli: 'API e CLI',
            operations: 'Operações',
            stability: 'Estabilidade',
            help: 'Obter ajuda',
        },
        otherProjects: {
            heading: 'Outros projetos',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Encontre o Postdot',
        },
        onNetwork: label => `Postdot no ${label}`,
        bottom: {
            openSource: 'Código aberto',
            legalNotice: 'Aviso legal',
            privacy: 'Privacidade',
            cookieSettings: 'Configurações de cookies',
        },
    },
    hero: {
        titleFirst: 'Publicação social.',
        titleSecond: 'Para você e seus agentes.',
        intro: 'Escreva sua próxima publicação ou deixe um agente prepará-la. Revise o conteúdo, adapte cada destino e gerencie o que entra ao vivo.',
        primaryCta: 'Autohospede o Postdot',
        secondaryCta: 'Explorar a documentação',
        releaseSuffix: 'Uma imagem Docker para Linux AMD64 e ARM64.',
        releasePillAria: (version, released) =>
            `Notas de versão do Postdot ${version}${released ? `, publicado em ${released}` : ''}`,
        channelsAria: 'Canais suportados',
        channelsMore: '+20 mais',
        newIn: version => `Novidades da v${version}`,
    },
    steps: {
        heading: 'Comece com o Postdot.',
        items: [
            {
                title: 'Instalar',
                summary:
                    'Uma imagem Docker. Suas publicações e mídia ficam em um volume do qual você faz backup.',
            },
            {
                title: 'Conectar canais',
                summary:
                    'Vinte e seis redes integradas, mais canais manuais e HTTP personalizados.',
            },
            {
                title: 'Escrever e agendar',
                summary:
                    'Adapte texto, mídia e horário para cada canal e acompanhe o calendário e a fila.',
            },
            {
                title: 'Deixe os agentes redigirem',
                summary:
                    'Dé ao seu agente uma chave limitada para preparar rascunhos para revisão.',
            },
        ],
    },
    agent: {
        heading: 'Traga seu agente.',
        description:
            'Conecte seu agente e escolha para quais projetos ele pode preparar rascunhos.',
        linkLabel: 'Conecte seu agente',
        logosAria: 'Agentes que você pode conectar',
        more: 'e outros',
        ask: 'Prepare a publicação de sexta com nosso artigo sobre as marés.',
        answer: 'Pronto. O rascunho espera sua revisão.',
    },
    product: {
        ariaLabel: 'Explore três visões do Postdot Studio',
        exampleSuffix: ', usando um projeto de exemplo',
        darkExampleSuffix: ', no modo escuro, usando um projeto de exemplo',
        tabs: {
            label: 'Visualizações do Studio',
            compose: 'Compor',
            queue: 'Fila',
            calendar: 'Calendário',
        },
        views: {
            compose: {
                label: 'Prepare sua próxima publicação.',
                description: 'Prepare uma publicação. Adapte cada destino.',
                alt: 'Postdot Studio compondo uma publicação com prévias por destino',
            },
            queue: {
                label: 'Saiba o que vai sair.',
                description: 'Acompanhe o que está pronto, agendado ou precisa de atenção.',
                alt: 'Fila de publicação do Postdot com estados dos destinos e horários agendados',
            },
            calendar: {
                label: 'Abra espaço para o que vem.',
                description: 'Veja suas publicações na semana à frente.',
                alt: 'Calendário de publicação do Postdot mostrando a programação',
            },
        },
    },
    usage: {
        heading: 'Conecte suas ferramentas.',
        intro: 'Use a CLI, a API, o MCP ou o n8n para trabalhar com as mesmas publicações do Studio.',
        available: 'Disponível',
        future: 'Futuro',
        studio: {
            description: 'Escreva, revise e agende no navegador.',
            indexLabel: 'Para pôr a mão na massa.',
            alt: 'Postdot Studio: compondo uma publicação com uma prévia do X',
        },
        mcp: {
            description: 'Conecte seu agente à sua instalação.',
            prompt: 'Prepare as publicações da próxima semana.',
        },
        n8n: {
            description: 'Crie rascunhos a partir dos seus fluxos de trabalho.',
            medium: 'Integração de fluxo de trabalho',
        },
        cli: {
            description: 'Gerencie publicações a partir de scripts e agentes.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Repetir a animação do terminal',
            terminalAria: 'Terminal ilustrativo mostrando um trecho da ajuda da CLI',
            readyAria: 'Terminal ilustrativo mostrando um trecho da ajuda da CLI',
            inputLabel: 'Terminal ilustrativo mostrando um trecho da ajuda da CLI',
        },
        skills: {
            title: 'Habilidades de agentes',
            description: 'Instruções de instalação e publicação.',
            review: 'Revisar',
            schedule: 'Agendar',
            publishFirst: 'Publique',
            publishSecond: 'com o Postdot.',
        },
        mobile: {
            title: 'Móvel',
            description: 'Leve seu espaço de trabalho com você.',
        },
        note: {
            mobilePlanned: 'O cliente móvel está planejado.',
        },
    },
    capabilities: {
        heading: 'Espaço para cada projeto.',
        intro: 'Seu conteúdo, suas mídias e seus colaboradores, cada um no seu lugar.',
        projects: {
            titleFirst: 'Projetos separados.',
            titleSecond: 'Pessoas reunidas.',
            text: 'Um espaço de trabalho reúne suas pessoas e projetos. Cada projeto guarda suas publicações, canais e mídias, com o acesso que você controla.',
        },
        media: {
            titleFirst: 'Suas mídias.',
            titleSecond: 'Prontas para a próxima publicação.',
            text: 'Guarde imagens e vídeos na sua biblioteca. Use o armazenamento local ou conecte seu bucket compatível com S3.',
        },
        channels: {
            titleFirst: 'Canais integrados.',
            titleSecond: 'Opções personalizadas também.',
            caption: 'Conectados, manuais ou personalizados.',
        },
        expression: {
            title: 'Do seu jeito.',
            yourWords: 'Suas palavras,',
            yourWay: 'do seu jeito.',
            caption: 'Texto, emojis e mídias. As ferramentas se adaptam à rede.',
        },
        languages: {
            ariaLabel:
                'Disponível em 21 idiomas. Árabe, persa e urdu são lidos da direita para a esquerda',
            caption: '21 idiomas. Árabe, persa e urdu são lidos da direita para a esquerda.',
        },
    },
    faq: {
        heading: 'Perguntas frequentes.',
        items: [
            {
                question: 'Quais destinos posso conectar?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr e Micropub, além de destinos manuais e HTTP personalizados. Confira os guias de conexão para conteúdo com suporte e requisitos de conta.',
            },
            {
                question: 'Preciso de contas de desenvolvedor para as redes?',
                answer: 'Algumas plataformas exigem seu próprio aplicativo de desenvolvedor ou suas credenciais de API. As regras de acesso e cobranças delas se aplicam à sua instalação. Os guias de conexão explicam a configuração de cada rede.',
            },
            {
                question: 'Cada rede pode ter um conteúdo diferente?',
                answer: 'Sim. Dê a cada canal seu próprio texto, mídias e agenda. Você pode adaptar a versão de um canal de forma independente da publicação original e de qualquer versão já publicada.',
            },
            {
                question: 'Posso usar o Postdot sem um agente?',
                answer: 'Sim. Escreva, revise e agende suas publicações no Studio. Se quiser ajuda com rascunhos, peça a um administrador para ativar o Assistant com um modelo hospedado ou local. Você também pode conectar seu próprio agente pelo MCP, pela CLI ou pela API.',
            },
            {
                question: 'Um rascunho criado por um agente publica automaticamente?',
                answer: 'Um rascunho não agendado fica na sua fila para revisão. Agendamento e entrega exigem ações e permissões separadas. Uma chave de API só para rascunhos permite que um agente prepare conteúdo sem permissão para publicar.',
            },
            {
                question: 'Como as pessoas entram?',
                answer: 'Com uma senha, mais um código de um app autenticador se ativarem a autenticação em dois fatores, ou com uma chave de acesso. Um administrador pode exigir dois fatores para todos e conectar seu próprio provedor de identidade, como Authentik ou Keycloak, a partir do Studio sem editar a implantação. As pessoas entram por convite, a menos que o administrador ative contas automáticas por login único.',
            },
            {
                question: 'Posso trocar o banco de dados ou o armazenamento depois?',
                answer: 'Sim. A imagem inclui ferramentas para transferir uma instalação entre SQLite e PostgreSQL, e mídias entre o armazenamento local e o compatível com S3. Pare os servidores e siga o guia de transferência: mudar uma configuração sozinha não move os dados existentes.',
            },
            {
                question: 'E se algo parar de funcionar?',
                answer: 'Se você administra o Postdot, abra Diagnostics no Studio para verificar banco de dados, armazenamento, e-mail, provedor de acesso e plataformas, e ver o que falhou recentemente. Você pode anexar ao seu relatório um relatório sem segredos nem conteúdo. Para coletar rastros e logs, aceite enviá-los ao seu coletor OpenTelemetry.',
            },
            {
                question: 'Como atualizo e faço backup da minha instalação?',
                answer: 'Leia as notas de versão antes de atualizar. Faça backup do banco de dados, das mídias e dos segredos de implantação. Os guias de instalação e operações cobrem as etapas de cada configuração de armazenamento.',
            },
        ],
    },
    closing: {
        heading: 'Execute o Postdot no seu próprio servidor.',
        text: 'Uma imagem Docker, com SQLite ou PostgreSQL e suas mídias em um volume do qual você faz backup. A CLI, a API e o MCP estão prontos para seus agentes.',
        agentLabel: 'Ou deixe com seu agente',
        copy: 'Copiar',
        copied: 'Copiado',
    },
}

export default copy
