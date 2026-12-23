import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: pianificatore social self-hosted',
        description:
            'Scrivi, adatta e programma i post per canale in un’unica app open source self-hosted. Un’immagine Docker, SQLite o PostgreSQL, e una CLI, un’API e un MCP per gli agenti.',
    },
    header: {
        skipToContent: 'Vai al contenuto',
        primaryNavigation: 'Navigazione principale',
        home: 'Home di Postdot',
        menu: 'Menu',
        install: 'Installa',
        product: 'Prodotto',
        alternatives: 'Alternative',
        blog: 'Blog',
        documentation: 'Documentazione',
    },
    languageMenu: {
        label: 'Scegli la lingua',
    },
    footer: {
        home: 'Home di Postdot',
        documentationLinks: 'Collegamenti alla documentazione',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Visita a Studio',
            forAgents: 'Per gli agenti',
            questions: 'Domande',
            publishingWorkflows: 'Flussi di pubblicazione',
            alternatives: 'Alternative',
            blog: 'Blog',
        },
        guides: {
            heading: 'Guide',
            installation: 'Installazione',
            apiAndCli: 'API e CLI',
            operations: 'Operazioni',
            stability: 'Stabilità',
            help: 'Ottieni aiuto',
        },
        otherProjects: {
            heading: 'Altri progetti',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Trova Postdot',
        },
        onNetwork: label => `Postdot su ${label}`,
        bottom: {
            openSource: 'Open source',
            legalNotice: 'Note legali',
            privacy: 'Privacy',
            cookieSettings: 'Impostazioni cookie',
        },
    },
    hero: {
        titleFirst: 'Pubblicazione social.',
        titleSecond: 'Per te e i tuoi agenti.',
        intro: 'Scrivi il tuo prossimo post o lascia che un agente lo prepari. Rivedi il contenuto, adatta ogni destinazione e gestisci ciò che viene pubblicato.',
        primaryCta: 'Installa Postdot in autonomia',
        secondaryCta: 'Esplora la documentazione',
        releaseSuffix: 'Un’immagine Docker per Linux AMD64 e ARM64.',
        releasePillAria: (version, released) =>
            `Note di rilascio di Postdot ${version}${released ? `, pubblicato il ${released}` : ''}`,
        channelsAria: 'Canali supportati',
        channelsMore: '+20 altri',
        newIn: version => `Novità della v${version}`,
    },
    steps: {
        heading: 'Inizia con Postdot.',
        items: [
            {
                title: 'Installa',
                summary:
                    'Un’immagine Docker. I tuoi post e media restano in un volume di cui fai il backup.',
            },
            {
                title: 'Collega i canali',
                summary: 'Ventisei reti integrate, più canali manuali e HTTP personalizzati.',
            },
            {
                title: 'Scrivi e programma',
                summary:
                    'Adatta testo, media e orario per ogni canale, poi segui calendario e coda.',
            },
            {
                title: 'Fai scrivere agli agenti',
                summary:
                    'Dai al tuo agente una chiave limitata per preparare bozze da revisionare.',
            },
        ],
    },
    agent: {
        heading: 'Porta il tuo agente.',
        description: 'Collega il tuo agente e scegli per quali progetti può preparare bozze.',
        linkLabel: 'Collega il tuo agente',
        logosAria: 'Agenti che puoi collegare',
        more: 'e altri',
        ask: 'Prepara il post di venerdì dal nostro articolo sulle maree.',
        answer: 'Fatto. La bozza aspetta la tua revisione.',
    },
    product: {
        ariaLabel: 'Esplora tre viste di Postdot Studio',
        exampleSuffix: ', con un progetto di esempio',
        darkExampleSuffix: ', in modalità scura, con un progetto di esempio',
        tabs: {
            label: 'Viste di Studio',
            compose: 'Componi',
            queue: 'Coda',
            calendar: 'Calendario',
        },
        views: {
            compose: {
                label: 'Prepara la tua prossima pubblicazione.',
                description: 'Prepara un post. Adatta ogni destinazione.',
                alt: 'Postdot Studio compone un post con anteprime per destinazione',
            },
            queue: {
                label: 'Sai cosa sta per uscire.',
                description: 'Segui ciò che è pronto, programmato o richiede attenzione.',
                alt: 'Coda di pubblicazione Postdot con stati delle destinazioni e orari programmati',
            },
            calendar: {
                label: 'Fai spazio a ciò che verrà.',
                description: 'Vedi le tue pubblicazioni nella settimana a venire.',
                alt: 'Calendario di pubblicazione Postdot con il programma di pubblicazione',
            },
        },
    },
    usage: {
        heading: 'Collega i tuoi strumenti.',
        intro: 'Usa CLI, API, MCP o n8n per lavorare con le stesse pubblicazioni di Studio.',
        available: 'Disponibile',
        future: 'Futuro',
        studio: {
            description: 'Scrivi, rivedi e programma nel browser.',
            indexLabel: 'Per la pratica.',
            alt: 'Postdot Studio: composizione di un post con un’anteprima X',
        },
        mcp: {
            description: 'Collega il tuo agente alla tua installazione.',
            prompt: 'Prepara i post della prossima settimana.',
        },
        n8n: {
            description: 'Crea bozze dai tuoi flussi di lavoro.',
            medium: 'Integrazione dei flussi di lavoro',
        },
        cli: {
            description: 'Gestisci le pubblicazioni da script e agenti.',
            terminalTitle: 'postdot: terminale',
            replayLabel: 'Riproduci l’animazione del terminale',
            terminalAria: 'Terminale illustrativo con un estratto della guida CLI',
            readyAria: 'Terminale illustrativo con un estratto della guida CLI',
            inputLabel: 'Terminale illustrativo con un estratto della guida CLI',
        },
        skills: {
            title: 'Competenze per agenti',
            description: 'Istruzioni di installazione e pubblicazione.',
            review: 'Rivedi',
            schedule: 'Programma',
            publishFirst: 'Pubblica',
            publishSecond: 'con Postdot.',
        },
        mobile: {
            title: 'Mobile',
            description: 'Porta con te il tuo spazio di lavoro.',
        },
        note: {
            mobilePlanned: 'Il client mobile è previsto.',
        },
    },
    capabilities: {
        heading: 'Spazio per ogni progetto.',
        intro: 'I tuoi contenuti, media e collaboratori, ognuno al suo posto.',
        projects: {
            titleFirst: 'Progetti separati.',
            titleSecond: 'Persone riunite.',
            text: 'Uno spazio di lavoro raggruppa le tue persone e i tuoi progetti. Ogni progetto conserva i suoi post, canali e media, con gli accessi che controlli tu.',
        },
        media: {
            titleFirst: 'I tuoi media.',
            titleSecond: 'Pronti per il prossimo post.',
            text: 'Conserva immagini e video nella tua libreria. Usa l’archiviazione locale o collega il tuo bucket compatibile con S3.',
        },
        channels: {
            titleFirst: 'Canali integrati.',
            titleSecond: 'Anche opzioni personalizzate.',
            caption: 'Connessi, manuali o personalizzati.',
        },
        expression: {
            title: 'A modo tuo.',
            yourWords: 'Le tue parole,',
            yourWay: 'a modo tuo.',
            caption: 'Testo, emoji e media. Gli strumenti si adattano alla rete.',
        },
        languages: {
            ariaLabel:
                'Disponibile in 21 lingue. Arabo, persiano e urdu si leggono da destra a sinistra',
            caption: '21 lingue. Arabo, persiano e urdu si leggono da destra a sinistra.',
        },
    },
    faq: {
        heading: 'Domande frequenti.',
        items: [
            {
                question: 'Quali destinazioni posso collegare?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr e Micropub, più destinazioni manuali e HTTP personalizzate. Consulta le guide di connessione per contenuti supportati e requisiti degli account.',
            },
            {
                question: 'Mi servono account sviluppatore per le reti?',
                answer: 'Alcune piattaforme richiedono la tua applicazione sviluppatore o le tue credenziali API. Le loro regole di accesso e i loro costi si applicano alla tua installazione. Le guide di connessione spiegano la configurazione di ogni rete.',
            },
            {
                question: 'Ogni rete può avere un contenuto diverso?',
                answer: 'Sì. Dai a ogni canale testo, media e programma propri. Puoi adattare la versione di un canale in modo indipendente dal post originale e da ogni versione già pubblicata.',
            },
            {
                question: 'Posso usare Postdot senza un agente?',
                answer: 'Sì. Scrivi, rivedi e programma i post in Studio. Se vuoi aiuto con le bozze, chiedi a un amministratore di abilitare Assistant con un modello ospitato o locale. Puoi anche collegare il tuo agente tramite MCP, la CLI o l’API.',
            },
            {
                question: 'Una bozza creata da un agente viene pubblicata automaticamente?',
                answer: 'Una bozza non programmata resta nella tua coda per la revisione. Programmazione e consegna richiedono azioni e permessi separati. Una chiave API di sola bozza consente a un agente di preparare contenuti senza permesso di pubblicare.',
            },
            {
                question: 'Come accedono le persone?',
                answer: 'Con una password, più un codice da un’app di autenticazione se attivi l’autenticazione a due fattori, oppure con una passkey. Un amministratore può imporre il secondo fattore a tutti e collegare il tuo provider di identità, come Authentik o Keycloak, da Studio senza modificare la distribuzione. Le persone si uniscono su invito, a meno che l’amministratore non abiliti gli account automatici con l’accesso unico.',
            },
            {
                question: 'Posso cambiare database o archiviazione in seguito?',
                answer: 'Sì. L’immagine include strumenti per trasferire un’installazione tra SQLite e PostgreSQL e i media tra archiviazione locale e compatibile con S3. Ferma i server e segui la guida al trasferimento: cambiare da sola un’impostazione non sposta i dati esistenti.',
            },
            {
                question: 'Cosa faccio se qualcosa smette di funzionare?',
                answer: 'Se amministri Postdot, apri Diagnostics in Studio per controllare database, archiviazione, email, provider di accesso e piattaforme, e vedere cosa è fallito di recente. Puoi allegare alla segnalazione un rapporto senza segreti né contenuti. Per raccogliere tracce e log, accetta di inviarli al tuo collettore OpenTelemetry.',
            },
            {
                question: 'Come aggiorno e faccio il backup della mia installazione?',
                answer: 'Leggi le note di rilascio prima di aggiornare. Esegui il backup di database, media e segreti di distribuzione. Le guide all’installazione e alle operazioni illustrano i passaggi per ogni configurazione di archiviazione.',
            },
        ],
    },
    closing: {
        heading: 'Esegui Postdot sul tuo server.',
        text: 'Un’immagine Docker, con SQLite o PostgreSQL e i tuoi media in un volume di cui fai il backup. CLI, API e MCP sono pronti per i tuoi agenti.',
        agentLabel: 'Oppure affidalo al tuo agente',
        copy: 'Copia',
        copied: 'Copiato',
    },
}

export default copy
