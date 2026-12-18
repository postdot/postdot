import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blogue',
                description: 'Medições, fluxos de publicação e as decisões por trás do Postdot.',
            },
            alternatives: {
                title: 'Alternativas',
                description:
                    'Compare ferramentas de publicação em redes sociais pelos seus fluxos, equipas, integrações e propriedade.',
                indexTitle: 'Alternativas para publicar em redes sociais',
                indexDescription:
                    'Compare o Postdot com o Postiz, o Mixpost e o PostFast em projetos, canais partilhados, equipas, idiomas, automação, plataformas e propriedade.',
            },
            features: {
                title: 'Publicar com o Postdot',
                description:
                    'Um espaço de trabalho para a sua publicação, dos canais manuais aos fluxos com agentes.',
            },
        },
        rssFeed: 'Feed RSS',
        readArticle: 'Ler o artigo',
        readMore: 'Ler mais',
        home: 'Início',
        breadcrumb: 'Trilha de navegação',
        byAuthor: name => `Por ${name}`,
        reviewed: 'Revisto ',
        readAsMarkdown: 'Ler como Markdown',
        onThisPage: 'Nesta página',
        onThisPageLabel: 'Nesta página',
        installPostdot: 'Instalar o Postdot',
        comparisonTableLabel: 'Tabela de comparação',
        jumpsLabel: 'Secções da comparação',
        whichToolFits: 'Que ferramenta serve?',
        atAGlance: 'De relance',
    },
    alternativesIndex: {
        intro: 'Compare o Postdot com o Postiz, o Mixpost e o PostFast no trabalho que faz: planear publicações, partilhar destinos, gerir pessoas e ligar as suas ferramentas.',
        vsTitle: name => `Postdot vs. ${name}`,
        compareCta: name => `Comparar o Postdot com o ${name}`,
        methodHeading: 'As mesmas perguntas, decisões diferentes',
        methodFirst:
            'Todas as comparações cobrem projetos e equipas, canais partilhados e manuais, suporte de plataformas, idiomas, automação, propriedade e operação. A análise olha depois para o que essas diferenças mudam no seu trabalho.',
        methodSecond:
            'O Postdot reúne espaços de trabalho, projetos e canais reutilizáveis num único plano de publicação. Os colaboradores podem trabalhar em inglês, francês, espanhol ou alemão, preparar rascunhos com agentes ou com o n8n, e terminar publicações manuais ao lado das automáticas.',
        methodTryBefore: 'Leia o ',
        methodGuideLink: 'guia da primeira publicação',
        methodTryMiddle: ' para experimentar o fluxo, ou ',
        methodFeaturesLink: 'explore a publicação com o Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Que ferramenta serve o seu fluxo de trabalho?',
        choosePostdot: 'Escolha o Postdot para',
        chooseFor: name => `Escolha o ${name} para`,
        tryHeading: 'Experimente o Postdot na sua máquina',
        tryBody:
            'Um contentor Docker, com as suas publicações e ficheiros num único volume. Instale em poucos comandos, acrescente um canal manual e planeie a sua próxima publicação antes de ligar qualquer conta.',
        tryInstall: 'Instalar o Postdot',
        tryNetworks: 'Redes suportadas',
        tryAlt: 'Postdot Studio: uma publicação preparada para quatro canais, com pré-visualização de cada um',
        compareHeading: 'Compare os fluxos de trabalho',
        caption: 'Capacidades e edições documentadas. Cada célula aponta para a sua fonte.',
        scrollHint: 'Desloque a tabela na horizontal para comparar as edições.',
        capability: 'Capacidade',
        source: 'Fonte',
        sourceAria: (column, dimension) => `Fonte: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot e ${name}: capacidades por edição`,
        matrixAria: name => `Comparação de capacidades do ${name}`,
        readingNote:
            'Num ecrã estreito, desloque a tabela para comparar as colunas. “Não confirmado” assinala uma capacidade que não conseguimos estabelecer a partir da documentação revista.',
    },
    legalPage: {
        lastUpdated: 'Última atualização',
    },
    legal: {
        title: 'Informação legal',
        description: 'Informação sobre o editor e o alojamento do sítio do Postdot.',
        updated: '23 de outubro de 2026',
        publisherHeading: 'Editor',
        publisherBefore: 'O sítio postdot.app é publicado por ',
        publisherAfter: ', que é também o diretor de publicação. Contacto: ',
        hostingHeading: 'Alojamento',
        softwareHeading: 'Software e conteúdo',
        softwareBefore:
            'O Postdot é de código aberto ao abrigo da licença AGPL-3.0-only; o código-fonte está disponível em ',
        softwareAfter:
            '. As licenças e menções de terceiros ficam no repositório. O nome, o logótipo e os textos deste sítio não estão abrangidos por essa licença, salvo indicação em contrário.',
        personalHeading: 'Dados pessoais',
        personalBefore: 'Consulte a ',
        personalLink: 'política de privacidade',
        personalAfter: ' para saber o que o sítio recolhe e como o controlar.',
    },
    privacy: {
        title: 'Política de privacidade',
        description: 'O que o sítio do Postdot recolhe, porquê, e como o controlar.',
        updated: '23 de outubro de 2026',
        introFirst:
            'Esta política abrange o sítio e a documentação do Postdot em postdot.app. Uma instalação alojada por si só envia relatórios de erros do navegador se o administrador os ativar e escolher um rastreador.',
        introBefore: 'Quanto ao software, leia ',
        introLinkFirst: 'Dados e privacidade da aplicação',
        introMiddle: ' e ',
        introLinkSecond: 'Eliminar os dados da aplicação',
        introAfter:
            '. O operador da sua instalação fornece a sua própria política e trata dos seus pedidos de dados.',
        responsibleHeading: 'Quem é responsável',
        responsibleAfter: ' publica o sítio e é responsável pelos dados aqui descritos. Contacto: ',
        audienceHeading: 'Medição de audiência',
        audienceBefore: 'O sítio mede as visitas com ',
        audienceAfter:
            '. Esta medição não cria cookies, não o segue entre sítios e não guarda qualquer identificador que aponte para si. Respeita a definição Não Rastrear do seu navegador. Serve apenas para saber que páginas são lidas.',
        errorHeading: 'Relatórios de erros do navegador',
        errorBefore:
            'O sítio envia relatórios limitados de erros do navegador para um rastreador que o editor opera. Respeita a definição Não Rastrear. Consulte ',
        errorLink: 'o que contém um relatório de erro',
        errorAfter: '.',
        replayHeading: 'Reprodução de sessões e mapas de calor (só se autorizar)',
        replayFirst:
            'Se aceitar tudo, ou ativar as estatísticas nas definições de cookies, cerca de 15 por cento das sessões podem ser gravadas com a mesma instalação: visitas a páginas, cliques, deslocamento e movimento do rato. O texto que escreve é mascarado antes de sair do navegador. As gravações servem para encontrar páginas confusas e não são partilhadas. Se recusar, ou não responder, nada disto corre.',
        replayBefore: 'A sua escolha fica guardada num cookie chamado ',
        replayAfter: ' durante 12 meses. Pode alterá-la a qualquer momento:',
        feedbackHeading: 'Comentários nas páginas',
        feedbackBody:
            'Quando envia um comentário no fim de uma página da documentação, a sua mensagem e a sua avaliação são publicadas publicamente como comentário numa discussão do GitHub do repositório do Postdot, por uma GitHub App. Não inclua informação pessoal. A GitHub trata os dados ao abrigo da sua própria declaração de privacidade. Uma nota no armazenamento local do seu navegador recorda que já avaliou uma página.',
        hostingHeading: 'Alojamento',
        hostingBefore: 'O sítio é servido pela ',
        hostingAfter:
            '. Como qualquer alojamento, trata dados técnicos dos pedidos (como o seu endereço IP) para entregar as páginas e proteger o serviço.',
        rightsHeading: 'Os seus direitos',
        rightsBody:
            'Pode pedir o acesso, a retificação ou a eliminação dos dados que lhe dizem respeito, e opor-se ao seu tratamento, através do canal de contacto acima. Se estiver na União Europeia, pode também reclamar junto da sua autoridade de proteção de dados (em França, a CNIL).',
    },
    consent: {
        intro: {
            title: 'Ajude a melhorar este site?',
            body: 'As visitas são anónimas e estão sempre ativas. Com a sua permissão, também estudamos uma amostra de visitas, ocultando tudo o que escreve.',
            privacyLink: 'Privacidade',
            allow: 'Permitir',
            decline: 'Recusar',
            choose: 'Escolher',
        },
        settings: {
            title: 'A sua privacidade',
            body: 'Escolha o que pode ser executado neste site. Pode alterar a qualquer momento.',
            privacyLink: 'Política de privacidade',
            save: 'Guardar opções',
        },
        categories: {
            essential: {
                label: 'Essencial',
                description: 'Mantém o site a funcionar e memoriza as suas escolhas.',
                details:
                    'Armazena esta escolha num cookie chamado postdot-consent durante 12 meses, e o seu tema e avaliações de página no seu navegador. Nada sai do seu dispositivo.',
            },
            analytics: {
                label: 'Análise',
                description:
                    'Ajuda-nos a ver como os leitores se movem pelo site, para o melhorar.',
                details:
                    'Analisa uma amostra de visitas no nosso próprio servidor de análise, ocultando todo o texto escrito. As contagens anónimas de visitas não precisam de consentimento nem cookies; mantêm-se ativas em ambos os casos.',
            },
        },
    },
}

export default copy
