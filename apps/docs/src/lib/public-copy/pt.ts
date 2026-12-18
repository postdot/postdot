import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Medições, fluxos de publicação e as escolhas por trás do Postdot.',
            },
            alternatives: {
                title: 'Alternativas',
                description:
                    'Compare ferramentas de publicação em redes sociais por fluxos, equipes, integrações e propriedade.',
                indexTitle: 'Alternativas de publicação em redes sociais',
                indexDescription:
                    'Compare o Postdot com Postiz, Mixpost e PostFast em projetos, canais compartilhados, equipes, idiomas, automação, plataformas e propriedade.',
            },
            features: {
                title: 'Publicar com o Postdot',
                description:
                    'Um só espaço para a sua publicação, de canais manuais a fluxos com agentes.',
            },
        },
        rssFeed: 'Feed RSS',
        readArticle: 'Ler o artigo',
        readMore: 'Leia mais',
        home: 'Início',
        breadcrumb: 'Trilha',
        byAuthor: name => `Por ${name}`,
        reviewed: 'Revisado em ',
        readAsMarkdown: 'Ler como Markdown',
        onThisPage: 'Nesta página',
        onThisPageLabel: 'Nesta página',
        installPostdot: 'Instalar o Postdot',
        comparisonTableLabel: 'Tabela de comparação',
        jumpsLabel: 'Seções da comparação',
        whichToolFits: 'Qual ferramenta combina?',
        atAGlance: 'Visão geral',
    },
    alternativesIndex: {
        intro: 'Compare o Postdot com Postiz, Mixpost e PostFast no trabalho que você faz: planejar publicações, compartilhar destinos, gerenciar pessoas e conectar suas ferramentas.',
        vsTitle: name => `Postdot contra ${name}`,
        compareCta: name => `Comparar Postdot e ${name}`,
        methodHeading: 'As mesmas perguntas, decisões diferentes',
        methodFirst:
            'Cada comparação cobre projetos e equipes, canais compartilhados e manuais, suporte a plataformas, idiomas, automação, propriedade e operação. A análise examina então o que essas diferenças mudam para o seu trabalho.',
        methodSecond:
            'O Postdot reúne espaços de trabalho, projetos e canais reutilizáveis em um só plano de publicação. Colaboradores podem trabalhar em inglês, francês, espanhol ou alemão, preparar rascunhos com agentes ou n8n e concluir publicações manuais ao lado das automatizadas.',
        methodTryBefore: 'Leia o ',
        methodGuideLink: 'guia de primeira publicação',
        methodTryMiddle: ' para experimentar o fluxo, ou ',
        methodFeaturesLink: 'explore a publicação com o Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Qual ferramenta combina com o seu fluxo?',
        choosePostdot: 'Escolha o Postdot para',
        chooseFor: name => `Escolha ${name} para`,
        tryHeading: 'Experimente o Postdot na sua própria máquina',
        tryBody:
            'Um só container Docker, com seus posts e mídias em um único volume. Instale-o em poucos comandos, adicione um canal manual e planeje seu próximo post antes de conectar qualquer conta.',
        tryInstall: 'Instalar o Postdot',
        tryNetworks: 'Redes suportadas',
        tryAlt: 'Postdot Studio: um post preparado para quatro canais, com uma prévia para cada um',
        compareHeading: 'Compare os fluxos',
        caption: 'Capacidades e edições documentadas. Cada célula linka para sua fonte.',
        scrollHint: 'Role a tabela horizontalmente para comparar edições.',
        capability: 'Capacidade',
        source: 'Fonte',
        sourceAria: (column, dimension) => `Fonte: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot e ${name}: capacidades por edição`,
        matrixAria: name => `Comparação de capacidades de ${name}`,
        readingNote:
            'Em uma tela estreita, role a tabela para comparar colunas. “Não confirmado” identifica uma capacidade que não estabelecemos a partir da documentação revisada.',
    },
    legalPage: { lastUpdated: 'Última atualização em' },
    legal: {
        title: 'Aviso legal',
        description: 'Informações sobre o editor e a hospedagem do site do Postdot.',
        updated: '23 de outubro de 2026',
        publisherHeading: 'Editor',
        publisherBefore: 'O site postdot.app é publicado por ',
        publisherAfter: ', que também é o diretor de publicação. Contato: ',
        hostingHeading: 'Hospedagem',
        softwareHeading: 'Software e conteúdo',
        softwareBefore:
            'O Postdot é código aberto sob a licença AGPL-3.0-only; o código-fonte está disponível em ',
        softwareAfter:
            '. Licenças e avisos de terceiros ficam no repositório. O nome, o logotipo e os textos deste site não são cobertos por essa licença, salvo indicação em contrário.',
        personalHeading: 'Dados pessoais',
        personalBefore: 'Veja a ',
        personalLink: 'política de privacidade',
        personalAfter: ' para saber o que o site coleta e como controlá-lo.',
    },
    privacy: {
        title: 'Política de privacidade',
        description: 'O que o site do Postdot coleta, por quê, e como controlá-lo.',
        updated: '23 de outubro de 2026',
        introFirst:
            'Esta política cobre o site e a documentação do Postdot em postdot.app. Uma instalação auto-hospedada só envia relatórios de erros do navegador se o seu administrador os ativar e escolher um rastreador.',
        introBefore: 'Para o software, leia ',
        introLinkFirst: 'Dados do aplicativo e privacidade',
        introMiddle: ' e ',
        introLinkSecond: 'Excluir dados do aplicativo',
        introAfter:
            '. O operador da sua instalação fornece sua própria política e cuida das suas solicitações de dados.',
        responsibleHeading: 'Quem é responsável',
        responsibleAfter: ' publica o site e é responsável pelos dados aqui descritos. Contato: ',
        audienceHeading: 'Medição de público',
        audienceBefore: 'O site mede visitas com ',
        audienceAfter:
            '. Essa medição não define nenhum cookie, não segue você entre sites e não mantém nenhum identificador que aponte para você. Ela respeita a configuração Do Not Track do seu navegador. Serve apenas para saber quais páginas são lidas.',
        errorHeading: 'Relatórios de erros do navegador',
        errorBefore:
            'O site envia relatórios limitados de erros do navegador para um rastreador operado pelo editor. Ele respeita o Do Not Track. Veja ',
        errorLink: 'o que um relatório de erro contém',
        errorAfter: '.',
        replayHeading: 'Reprodução de sessão e mapas de calor (só se você permitir)',
        replayFirst:
            'Se você aceitar tudo, ou ativar o Analytics nas configurações de cookies, cerca de 15 por cento das sessões podem ser gravadas com a mesma instalação: visualizações de página, cliques, rolagem e movimento do mouse. O texto que você digita é mascarado antes de sair do navegador. As gravações servem para encontrar páginas confusas e não são compartilhadas. Se você recusar, ou não responder, nada disso roda.',
        replayBefore: 'Sua escolha fica salva em um cookie chamado ',
        replayAfter: ' por 12 meses. Você pode alterá-la a qualquer momento:',
        feedbackHeading: 'Feedback nas páginas',
        feedbackBody:
            'Quando você envia feedback no fim de uma página de documentação, sua mensagem e sua avaliação são publicadas publicamente como um comentário em uma discussão no GitHub do repositório do Postdot, por um aplicativo do GitHub. Não inclua informações pessoais. O GitHub as processa segundo sua própria declaração de privacidade. Uma nota no armazenamento local do seu navegador lembra que você já avaliou uma página.',
        hostingHeading: 'Hospedagem',
        hostingBefore: 'O site é servido por ',
        hostingAfter:
            '. Como qualquer hospedagem, ela processa dados técnicos da requisição (como seu endereço IP) para entregar páginas e proteger o serviço.',
        rightsHeading: 'Seus direitos',
        rightsBody:
            'Você pode pedir acesso, correção ou exclusão dos dados sobre você, e se opor ao processamento deles, pelo canal de contato acima. Se você estiver na União Europeia, também pode reclamar à sua autoridade de proteção de dados (na França, a CNIL).',
    },
    consent: {
        intro: {
            title: 'Ajude a melhorar este site?',
            body: 'As visitas são anônimas e sempre contadas. Com sua permissão, também estudiamos uma amostra de visitas, ocultando tudo o que você digita.',
            privacyLink: 'Privacidade',
            allow: 'Permitir',
            decline: 'Recusar',
            choose: 'Escolher',
        },
        settings: {
            title: 'Sua privacidade',
            body: 'Escolha o que pode rodar neste site. Você pode mudar a qualquer momento.',
            privacyLink: 'Política de privacidade',
            save: 'Salvar opções',
        },
        categories: {
            essential: {
                label: 'Essencial',
                description: 'Mantém o site funcionando e lembra suas escolhas.',
                details:
                    'Armazena esta escolha em um cookie chamado postdot-consent por 12 meses, e seu tema e avaliações de página no seu navegador. Nada sai do seu dispositivo.',
            },
            analytics: {
                label: 'Análise',
                description:
                    'Nos ajuda a ver como os leitores se movem pelo site, para melhorá-lo.',
                details:
                    'Analisa uma amostra de visitas em nosso próprio servidor de análise, ocultando todo o texto digitado. As contagens anônimas de visitas não precisam de consentimento nem cookies; continuam ativas em ambos os casos.',
            },
        },
    },
}

export default copy
