import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: agendador de redes sociais alojado por si',
        description:
            'Escreva, adapte e agende publicações por canal numa aplicação de código aberto alojada por si. Uma imagem Docker, SQLite ou PostgreSQL, e uma CLI, API e MCP para agentes.',
    },
    header: {
        skipToContent: 'Saltar para o conteúdo',
        primaryNavigation: 'Navegação principal',
        home: 'Página inicial do Postdot',
        menu: 'Menu',
        install: 'Instalar',
        product: 'Produto',
        alternatives: 'Alternativas',
        blog: 'Blogue',
        documentation: 'Documentação',
    },
    languageMenu: {
        label: 'Escolher idioma',
    },
    footer: {
        home: 'Página inicial do Postdot',
        documentationLinks: 'Ligações da documentação',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Visita ao Studio',
            forAgents: 'Para agentes',
            questions: 'Perguntas',
            publishingWorkflows: 'Fluxos de publicação',
            alternatives: 'Alternativas',
            blog: 'Blogue',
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
            heading: 'Encontrar o Postdot',
        },
        onNetwork: label => `Postdot em ${label}`,
        bottom: {
            openSource: 'Código aberto',
            legalNotice: 'Informação legal',
            privacy: 'Privacidade',
            cookieSettings: 'Definições de cookies',
        },
    },
    hero: {
        titleFirst: 'Publicação nas redes sociais.',
        titleSecond: 'Para si e para os seus agentes.',
        intro: 'Escreva a sua próxima publicação ou deixe que um agente a prepare. Reveja o conteúdo, adapte cada destino e faça a gestão do que fica visível.',
        primaryCta: 'Alojar o Postdot',
        secondaryCta: 'Explorar a documentação',
        releaseSuffix: 'Uma imagem Docker para Linux AMD64 e ARM64.',
        releasePillAria: (version, released) =>
            `Notas da versão do Postdot ${version}${released ? `, publicado em ${released}` : ''}`,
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
                    'Uma imagem Docker. As suas publicações e multimédia ficam num volume do qual faz cópia de segurança.',
            },
            {
                title: 'Ligar canais',
                summary: 'Vinte e seis redes integrada, mais canais manuais e HTTP personalizados.',
            },
            {
                title: 'Escrever e agendar',
                summary:
                    'Adapte texto, multimédia e hora para cada canal e acompanhe o calendário e a fila.',
            },
            {
                title: 'Deixe os agentes redigirem',
                summary:
                    'Dê ao seu agente uma chave limitada para preparar rascunhos para revisão.',
            },
        ],
    },
    agent: {
        heading: 'Traga o seu agente.',
        description: 'Ligue o seu agente e escolha para que projetos pode preparar rascunhos.',
        linkLabel: 'Ligue o seu agente',
        logosAria: 'Agentes que pode ligar',
        more: 'e outros',
        ask: 'Prepara a publicação de sexta com o nosso artigo sobre as marés.',
        answer: 'Feito. O rascunho espera a sua revisão.',
    },
    product: {
        ariaLabel: 'Explorar três vistas do Postdot Studio',
        exampleSuffix: ', com um projeto de exemplo',
        darkExampleSuffix: ', em modo escuro, com um projeto de exemplo',
        tabs: {
            label: 'Vistas do Studio',
            compose: 'Compor',
            queue: 'Fila',
            calendar: 'Calendário',
        },
        views: {
            compose: {
                label: 'Prepare a sua próxima publicação.',
                description: 'Prepare uma publicação. Adapte cada destino.',
                alt: 'Postdot Studio a compor uma publicação com pré-visualizações por destino',
            },
            queue: {
                label: 'Saiba o que vai sair.',
                description: 'Acompanhe o que está pronto, agendado ou precisa de atenção.',
                alt: 'Fila de publicações do Postdot com estados por destino e horas agendadas',
            },
            calendar: {
                label: 'Abra espaço para o que vem a seguir.',
                description: 'Veja as suas publicações ao longo da semana seguinte.',
                alt: 'Calendário de publicações do Postdot a mostrar o plano de publicação',
            },
        },
    },
    usage: {
        heading: 'Ligue as suas ferramentas.',
        intro: 'Use a CLI, a API, o MCP ou o n8n para trabalhar com as mesmas publicações que o Studio.',
        available: 'Disponível',
        future: 'Futuro',
        studio: {
            description: 'Escreva, reveja e agende no navegador.',
            indexLabel: 'Para quem gosta de trabalhar com as mãos.',
            alt: 'Postdot Studio: a compor uma publicação com pré-visualização do X',
        },
        mcp: {
            description: 'Ligue o seu agente à sua instalação.',
            prompt: 'Prepare as publicações da próxima semana.',
        },
        n8n: {
            description: 'Crie rascunhos a partir dos seus fluxos de trabalho.',
            medium: 'Integração com fluxos de trabalho',
        },
        cli: {
            description: 'Faça a gestão das publicações a partir de scripts e agentes.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Reproduzir a animação do terminal',
            terminalAria: 'Terminal ilustrativo com um excerto da ajuda da CLI',
            readyAria: 'Terminal ilustrativo com um excerto da ajuda da CLI',
            inputLabel: 'Terminal ilustrativo com um excerto da ajuda da CLI',
        },
        skills: {
            title: 'Competências para agentes',
            description: 'Instale as instruções de configuração e de publicação.',
            review: 'Rever',
            schedule: 'Agendar',
            publishFirst: 'Publicar',
            publishSecond: 'com o Postdot.',
        },
        mobile: {
            title: 'Telemóvel',
            description: 'Leve o seu espaço de trabalho consigo.',
        },
        note: {
            mobilePlanned: 'O cliente para telemóvel está planeado.',
        },
    },
    capabilities: {
        heading: 'Espaço para todos os projetos.',
        intro: 'O seu conteúdo, os seus ficheiros e os seus colaboradores, cada um no seu lugar.',
        projects: {
            titleFirst: 'Projetos separados.',
            titleSecond: 'Pessoas em conjunto.',
            text: 'Um espaço de trabalho agrupa as suas pessoas e os seus projetos. Cada projeto mantém as suas publicações, canais e ficheiros, com acessos que controla.',
        },
        media: {
            titleFirst: 'Os seus ficheiros.',
            titleSecond: 'Prontos para a próxima publicação.',
            text: 'Guarde imagens e vídeos na sua biblioteca. Use armazenamento local ou ligue o seu contentor compatível com S3.',
        },
        channels: {
            titleFirst: 'Canais incorporados.',
            titleSecond: 'E opções personalizadas.',
            caption: 'Ligados, manuais ou personalizados.',
        },
        expression: {
            title: 'Ao seu gosto.',
            yourWords: 'As suas palavras,',
            yourWay: 'à sua maneira.',
            caption: 'Texto, emoji e ficheiros. As ferramentas adaptam-se à rede.',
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
                question: 'Que destinos posso ligar?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr e Micropub, além de destinos manuais e destinos HTTP personalizados. Consulte os guias de ligação para saber que conteúdo e que requisitos de conta são suportados.',
            },
            {
                question: 'Preciso de contas de programador nas redes?',
                answer: 'Algumas plataformas exigem a sua própria aplicação de programador ou credenciais de API. As regras de acesso e os custos dessas plataformas aplicam-se à sua instalação. Os guias de ligação explicam a configuração de cada rede.',
            },
            {
                question: 'Cada rede pode ter conteúdo diferente?',
                answer: 'Sim. Dê a cada canal o seu próprio texto, os seus ficheiros e o seu agendamento. Pode adaptar a versão de um canal de forma independente da publicação original e de qualquer versão que já tenha publicado.',
            },
            {
                question: 'Posso usar o Postdot sem um agente?',
                answer: 'Sim. Escreva, reveja e agende as suas publicações no Studio. Se quiser ajuda com rascunhos, peça a um administrador para ativar o Assistant com um modelo alojado ou local. Também pode ligar o seu próprio agente através do MCP, da CLI ou da API.',
            },
            {
                question: 'Um rascunho criado por um agente é publicado automaticamente?',
                answer: 'Um rascunho não agendado fica na sua fila à espera de revisão. Agendar e entregar exigem ações e permissões distintas. Uma chave de API só de rascunhos permite a um agente preparar conteúdo sem permissão para o publicar.',
            },
            {
                question: 'Como é que as pessoas iniciam sessão?',
                answer: 'Com uma palavra-passe, mais um código de uma aplicação autenticadora se ativarem a autenticação de dois fatores, ou com uma chave de acesso. Um administrador pode exigir dois fatores para todos e ligar o seu próprio fornecedor de identidade, como o Authentik ou o Keycloak, a partir do Studio, sem editar a instalação. As pessoas entram por convite, a menos que o administrador ative contas automáticas por início de sessão único.',
            },
            {
                question: 'Posso mudar de base de dados ou de armazenamento mais tarde?',
                answer: 'Sim. A imagem inclui ferramentas para transferir uma instalação entre SQLite e PostgreSQL, e os ficheiros entre armazenamento local e armazenamento compatível com S3. Pare os servidores e siga o guia de transferência; mudar apenas uma definição não move os dados existentes.',
            },
            {
                question: 'E se algo deixar de funcionar?',
                answer: 'Se administra o Postdot, abra os Diagnósticos no Studio para verificar a base de dados, o armazenamento, o correio eletrónico, o fornecedor de início de sessão e as plataformas, e para ver o que falhou recentemente. Pode anexar ao seu relatório de erro um relatório sem segredos nem conteúdo. Para recolher rastros e registos, opte por os enviar para o seu coletor OpenTelemetry.',
            },
            {
                question: 'Como atualizo e faço cópias de segurança da instalação?',
                answer: 'Leia as notas de lançamento antes de atualizar. Faça cópias de segurança da base de dados, dos ficheiros e dos segredos da instalação. Os guias de instalação e de operações cobrem os passos de cada configuração de armazenamento.',
            },
        ],
    },
    closing: {
        heading: 'Execute o Postdot no seu próprio servidor.',
        text: 'Uma imagem Docker, com SQLite ou PostgreSQL e os seus média num volume que salvaguarda. A CLI, a API e o MCP estão prontos para os seus agentes.',
        agentLabel: 'Ou entregue ao seu agente',
        copy: 'Copiar',
        copied: 'Copiado',
    },
}

export default copy
