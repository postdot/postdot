import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: [
        'Pianificazione e collaborazione',
        'Connessioni e automazione',
        'Proprietà e gestione',
    ],
    dimensions: {
        organization: 'Progetti e spazi di lavoro',
        sharing: 'Condividere una destinazione',
        manual: 'Destinazioni manuali',
        people: 'Utenti e permessi',
        review: 'Revisione e approvazione',
        editor: 'Editor di immagini',
        apps: 'App per il telefono',
        networks: 'Reti e formati',
        languages: 'Lingue dell’interfaccia',
        agents: 'Agenti e API',
        n8n: 'Integrazione n8n',
        insights: 'Analisi e coinvolgimento',
        model: 'Modello software e commerciale',
        hosting: 'Distribuzione',
    },
    postdotTexts: {
        organization: 'Spazi di lavoro con progetti, gruppi e accesso limitato ai progetti.',
        sharing:
            'Un canale e una connessione riutilizzati tra progetti, con cadenza condivisa e orari occupati.',
        manual: 'Prepara, programma e registra le pubblicazioni che consegni tu stesso.',
        people: 'Proprietario, amministratore o membro dello spazio; proprietario, editor o spettatore del progetto; gruppi e inviti.',
        review: 'Approvazione che trattiene una pubblicazione finché un membro autorizzato non decide, e link di revisione a scadenza per clienti senza account.',
        editor: 'Editor con livelli, design salvati, modelli e strumenti di disegno, disponibile anche per gli agenti tramite API, CLI e MCP.',
        apps: 'App Android che si collega alla tua installazione, fornita come APK con ogni versione; non ancora negli store.',
        networks:
            '26 reti integrate, da Bluesky, Mastodon e X a blog, forum, feed e chat, oltre a destinazioni manuali e HTTP personalizzate; i formati variano per fornitore.',
        languages:
            '21 lingue dell’interfaccia in Studio, tra cui arabo, persiano e urdu in layout da destra a sinistra.',
        agents: 'CLI, API HTTP, MCP e skill per agenti, più un assistente in Studio che usa il modello che colleghi.',
        n8n: 'Nodo community per n8n auto-ospitato: elenca progetti e canali, crea bozze di testo e leggi le pubblicazioni.',
        insights:
            'Cronologia di consegna per ogni pubblicazione, coinvolgimento salvato e casella commenti dove una piattaforma li condivide, come Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram e DEV.to.',
        model: 'Applicazione AGPL-3.0-only, senza edizione a pagamento né licenza per posto.',
        hosting:
            'Un unico servizio applicativo. SQLite o PostgreSQL; media locali o compatibili S3, scelti in modo indipendente. Con SQLite, i backup si creano e si ripristinano da Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Pianificare progetti separati intorno alle stesse destinazioni',
            summary:
                'Confronta accesso ai progetti, riutilizzo dei canali, pubblicazione manuale, report e automazione tra due scheduler open source.',
            postdotFit: [
                'Riutilizza una destinazione tra più progetti senza duplicare la connessione.',
                'Pianifica invii manuali accanto a pubblicazioni automatizzate.',
                'Trattieni una pubblicazione finché qualcuno non l’approva ed esegui tutto in un solo container.',
            ],
            otherFit: [
                'Pubblica su destinazioni che Postdot non raggiunge, come Google Business Profile, Twitch, Tumblr e VK.',
                'Segui le analisi per account su più reti.',
                'Scegli un servizio Cloud gestito invece di gestire un’installazione.',
            ],
            values: {
                organization: ['Organizzazioni con canali organizzati in gruppi clienti.'],
                sharing: ['Ogni canale appartiene a al massimo un gruppo clienti.'],
                manual: ['Non confermato.'],
                people: [
                    'Ruoli User, Admin e Super Admin. Le installazioni auto-ospitate includono i membri del team.',
                ],
                review: [
                    'Link di anteprima pubblici con commenti. La programmazione resta un’azione separata; l’approvazione non è uno stato bloccante.',
                ],
                editor: [
                    'Editor grafico integrato; le installazioni self-hosted richiedono una propria chiave Polotno.',
                ],
                apps: ['Non confermato.'],
                networks: [
                    'Documenta più di 30 destinazioni, inclusi Google Business Profile, Twitch, Kick, Tumblr e VK.',
                ],
                languages: [
                    'Inglese, francese, spagnolo, tedesco e altre lingue nella configurazione locale attiva.',
                ],
                agents: ['CLI, API REST e MCP, con guide di configurazione per agenti.'],
                n8n: ['Nodo community per programmare post da flussi n8n.'],
                insights: ['Analisi per account e per post per reti e tipi di account supportati.'],
                model: ['Applicazione AGPL auto-ospitata e piani Cloud a pagamento.'],
                hosting: [
                    'L’auto-hosting richiede PostgreSQL, Redis e Temporal, con almeno 2 GB di memoria e 8 GB consigliati; è disponibile anche il Cloud.',
                ],
            },
        },
        mixpost: {
            angle: 'Spazi di lavoro, lingue e integrazioni nell’app gratuita',
            summary:
                'Vedi quali funzionalità appartengono a Mixpost Lite, quali richiedono Pro, e come Postdot tratta team, fornitori e integrazioni.',
            postdotFit: [
                'Usa tutte e 26 le connessioni documentate dei fornitori nella stessa app gratuita.',
                'Tieni insieme progetti, destinazioni condivise e canali manuali.',
                'Usa Studio in 21 lingue e accesso CLI, API e MCP senza acquistare un’edizione a pagamento.',
            ],
            otherFit: [
                'Usa le catene di approvazione in più passaggi di Pro e i suoi report avanzati.',
                'Pubblica su Google Business Profile, che Postdot non raggiunge.',
                'Scegli il suo supporto commerciale, il servizio Cloud o le funzionalità Enterprise SaaS.',
            ],
            values: {
                organization: [
                    'Set essenziale di pianificazione e gestione media.',
                    'Spazi di lavoro multi-tenant per clienti e marchi.',
                ],
                sharing: [
                    'Non confermato.',
                    'Spazi di lavoro isolati; riutilizzo dei canali tra progetti non confermato.',
                ],
                manual: ['Non confermato.', 'Non confermato.'],
                people: [
                    'La pagina dei prezzi colloca la collaborazione di team in Pro.',
                    'Utenti, ruoli e permessi di approvazione per spazio di lavoro.',
                ],
                review: [
                    'Il flusso di approvazione è elencato in Pro.',
                    'Flussi di approvazione con commenti di revisione e cronologia attività.',
                ],
                editor: ['Non confermato.', 'Non confermato.'],
                apps: ['Non confermato.', 'Non confermato.'],
                networks: [
                    'Pagine Facebook, X, Mastodon, Bluesky e Pixelfed.',
                    'Dodici reti, aggiungendo Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest e Google Business Profile.',
                ],
                languages: [
                    'L’interfaccia multilingue è elencata in Pro.',
                    'Più lingue di interfaccia, inclusi inglese, francese, spagnolo e tedesco; preferenza per utente.',
                ],
                agents: [
                    'La guida per agenti esclude esplicitamente l’accesso agente da Lite.',
                    'MCP, CLI e API REST inclusi in Pro auto-ospitato.',
                ],
                n8n: ['Non confermato.', 'La documentazione API include un nodo community n8n.'],
                insights: ['Analisi di base.', 'Analisi avanzate e casella di coinvolgimento.'],
                model: [
                    'Repository pubblico gratuito, AGPL-3.0 dalla versione 3.',
                    'Licenza commerciale a $299 una tantum; un anno di aggiornamenti e uso duraturo della versione acquistata.',
                ],
                hosting: [
                    'Auto-ospitato: Docker, installazione PHP o applicazione Laravel esistente.',
                    'Applicazione commerciale auto-ospitata; è disponibile un’offerta Cloud separata.',
                ],
            },
        },
        postfast: {
            angle: 'Il tuo spazio di pubblicazione o un servizio gestito',
            summary:
                'Confronta organizzazione dei progetti, approvazioni di team, accesso degli agenti, n8n e limiti di account con il prodotto ospitato su postfa.st.',
            postdotFit: [
                'Gestisci l’applicazione e scegli come archiviare dati e media.',
                'Riutilizza i canali tra progetti e includi destinazioni manuali nel piano.',
                'Aggiungi account, persone e progetti senza un piano che li conta.',
            ],
            otherFit: [
                'Inizia con un servizio gestito e connessioni preconfigurate.',
                'Richiedi uno stato Approvato prima della pubblicazione, con permessi di team regolabili.',
                'Usa un nodo n8n verificato con operazioni di pubblicazione, media e analisi.',
            ],
            values: {
                organization: [
                    'Spazi di lavoro isolati per account, calendari, contenuti e membri.',
                ],
                sharing: ['Ogni spazio di lavoro ha i suoi account e contenuti.'],
                manual: ['Non confermato.'],
                people: [
                    'Ruoli Admin, Editor e Client con permessi per utente; i revisori invitati occupano slot utente nel loro spazio.',
                ],
                review: [
                    'Vengono pubblicati solo i post nello stato Approvato. Il cancello si applica ai post creati da persone o integrazioni.',
                ],
                editor: ['Importa i design da Canva; un editor integrato non è confermato.'],
                apps: ['App native per iOS e Android.'],
                networks: [
                    'Ne pubblicizza 11, inclusi YouTube, TikTok, Pinterest, Threads e Google Business Profile.',
                ],
                languages: ['Non confermato.'],
                agents: ['API REST, MCP e connettori ospitati per client AI.'],
                n8n: [
                    'Nodo verificato per n8n Cloud e auto-ospitato, inclusi post, analisi e URL di caricamento media.',
                ],
                insights: [
                    'Analisi e Social Inbox; l’ambito dipende dal piano e dalla piattaforma.',
                ],
                model: [
                    'Piani in abbonamento ospitati con quote di account, spazi, utenti e code.',
                ],
                hosting: [
                    'Servizio PostFast gestito; l’operatore non distribuisce l’applicazione di pubblicazione.',
                ],
            },
        },
    },
}

export default texts
