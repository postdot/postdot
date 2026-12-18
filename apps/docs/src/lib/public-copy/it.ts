import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Misurazioni, flussi di pubblicazione e le scelte dietro Postdot.',
            },
            alternatives: {
                title: 'Alternative',
                description:
                    'Confronta strumenti di pubblicazione social per flussi, team, integrazioni e proprietà.',
                indexTitle: 'Alternative per la pubblicazione social',
                indexDescription:
                    'Confronta Postdot con Postiz, Mixpost e PostFast su progetti, canali condivisi, team, lingue, automazione, piattaforme e proprietà.',
            },
            features: {
                title: 'Pubblicare con Postdot',
                description:
                    'Uno spazio unico per la pubblicazione, dai canali manuali ai flussi con agenti.',
            },
        },
        rssFeed: 'Feed RSS',
        readArticle: 'Leggi l’articolo',
        readMore: 'Leggi di più',
        home: 'Home',
        breadcrumb: 'Percorso',
        byAuthor: name => `Di ${name}`,
        reviewed: 'Revisionato il ',
        readAsMarkdown: 'Leggi come Markdown',
        onThisPage: 'In questa pagina',
        onThisPageLabel: 'In questa pagina',
        installPostdot: 'Installa Postdot',
        comparisonTableLabel: 'Tabella di confronto',
        jumpsLabel: 'Sezioni del confronto',
        whichToolFits: 'Quale strumento fa per te?',
        atAGlance: 'A colpo d’occhio',
    },
    alternativesIndex: {
        intro: 'Confronta Postdot con Postiz, Mixpost e PostFast sul lavoro che fai: pianificare pubblicazioni, condividere destinazioni, gestire persone e collegare i tuoi strumenti.',
        vsTitle: name => `Postdot contro ${name}`,
        compareCta: name => `Confronta Postdot e ${name}`,
        methodHeading: 'Le stesse domande, decisioni diverse',
        methodFirst:
            'Ogni confronto copre progetti e team, canali condivisi e manuali, supporto alle piattaforme, lingue, automazione, proprietà e gestione. L’analisi esamina poi cosa cambiano quelle differenze per il tuo lavoro.',
        methodSecond:
            'Postdot riunisce spazi di lavoro, progetti e canali riutilizzabili in un unico piano di pubblicazione. I collaboratori possono lavorare in inglese, francese, spagnolo o tedesco, preparare bozze con agenti o n8n e completare pubblicazioni manuali accanto a quelle automatizzate.',
        methodTryBefore: 'Leggi la ',
        methodGuideLink: 'guida alla prima pubblicazione',
        methodTryMiddle: ' per provare il flusso, oppure ',
        methodFeaturesLink: 'esplora la pubblicazione con Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Quale strumento si adatta al tuo flusso?',
        choosePostdot: 'Scegli Postdot per',
        chooseFor: name => `Scegli ${name} per`,
        tryHeading: 'Prova Postdot sulla tua macchina',
        tryBody:
            'Un solo container Docker, con post e media in un unico volume. Installalo in pochi comandi, aggiungi un canale manuale e pianifica il prossimo post prima di collegare qualsiasi account.',
        tryInstall: 'Installa Postdot',
        tryNetworks: 'Reti supportate',
        tryAlt: 'Postdot Studio: un post preparato per quattro canali, con un’anteprima per ciascuno',
        compareHeading: 'Confronta i flussi',
        caption: 'Funzionalità ed edizioni documentate. Ogni cella rimanda alla sua fonte.',
        scrollHint: 'Scorri la tabella orizzontalmente per confrontare le edizioni.',
        capability: 'Funzionalità',
        source: 'Fonte',
        sourceAria: (column, dimension) => `Fonte: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot e ${name}: funzionalità per edizione`,
        matrixAria: name => `Confronto delle funzionalità di ${name}`,
        readingNote:
            'Su uno schermo stretto, scorri la tabella per confrontare le colonne. «Non confermato» identifica una funzionalità che non abbiamo stabilito dalla documentazione esaminata.',
    },
    legalPage: { lastUpdated: 'Ultimo aggiornamento il' },
    legal: {
        title: 'Note legali',
        description: 'Informazioni su editore e hosting del sito Postdot.',
        updated: '23 ottobre 2026',
        publisherHeading: 'Editore',
        publisherBefore: 'Il sito postdot.app è pubblicato da ',
        publisherAfter: ', che è anche direttore responsabile. Contatto: ',
        hostingHeading: 'Hosting',
        softwareHeading: 'Software e contenuti',
        softwareBefore:
            'Postdot è open source con licenza AGPL-3.0-only; il codice sorgente è disponibile su ',
        softwareAfter:
            '. Licenze e avvisi di terzi sono conservati nel repository. Nome, logo e testi di questo sito non sono coperti da quella licenza salvo diversa indicazione.',
        personalHeading: 'Dati personali',
        personalBefore: 'Vedi l’',
        personalLink: 'informativa sulla privacy',
        personalAfter: ' per cosa raccoglie il sito e come controllarlo.',
    },
    privacy: {
        title: 'Informativa sulla privacy',
        description: 'Cosa raccoglie il sito Postdot, perché, e come controllarlo.',
        updated: '23 ottobre 2026',
        introFirst:
            'Questa informativa copre il sito web e la documentazione Postdot su postdot.app. Un’installazione auto-ospitata invia segnalazioni di errori del browser solo se il suo amministratore le abilita e sceglie un tracker.',
        introBefore: 'Per il software, leggi ',
        introLinkFirst: 'Dati dell’applicazione e privacy',
        introMiddle: ' e ',
        introLinkSecond: 'Elimina i dati dell’applicazione',
        introAfter:
            '. Il gestore della tua installazione fornisce la propria informativa e gestisce le richieste sui dati.',
        responsibleHeading: 'Chi è responsabile',
        responsibleAfter: ' pubblica il sito ed è responsabile dei dati qui descritti. Contatto: ',
        audienceHeading: 'Misurazione del pubblico',
        audienceBefore: 'Il sito misura le visite con ',
        audienceAfter:
            '. Questa misurazione non imposta alcun cookie, non ti segue tra i siti e non conserva alcun identificatore che rimandi a te. Rispetta l’impostazione Do Not Track del browser. Serve solo a sapere quali pagine vengono lette.',
        errorHeading: 'Segnalazioni di errori del browser',
        errorBefore:
            'Il sito invia segnalazioni limitate di errori del browser a un tracker gestito dall’editore. Rispetta Do Not Track. Vedi ',
        errorLink: 'cosa contiene una segnalazione di errore',
        errorAfter: '.',
        replayHeading: 'Replay di sessione e heatmap (solo se lo consenti)',
        replayFirst:
            'Se accetti tutto, o attivi Analytics nelle impostazioni dei cookie, circa il 15 percento delle sessioni può essere registrato con la stessa installazione: visualizzazioni, clic, scorrimento e movimento del mouse. Il testo che digiti viene mascherato prima di lasciare il browser. Le registrazioni servono a trovare pagine confuse e non sono condivise. Se rifiuti, o non rispondi, nulla di tutto questo viene eseguito.',
        replayBefore: 'La tua scelta è salvata in un cookie chiamato ',
        replayAfter: ' per 12 mesi. Puoi modificarla in qualsiasi momento:',
        feedbackHeading: 'Feedback sulle pagine',
        feedbackBody:
            'Quando invii feedback alla fine di una pagina di documentazione, il tuo messaggio e la tua valutazione vengono pubblicati pubblicamente come commento in una discussione GitHub del repository Postdot, tramite un’app GitHub. Non includere informazioni personali. GitHub li elabora secondo la propria informativa sulla privacy. Una nota nella memoria locale del browser ricorda che hai già valutato una pagina.',
        hostingHeading: 'Hosting',
        hostingBefore: 'Il sito è servito da ',
        hostingAfter:
            '. Come ogni host, elabora dati tecnici delle richieste (come il tuo indirizzo IP) per consegnare le pagine e proteggere il servizio.',
        rightsHeading: 'I tuoi diritti',
        rightsBody:
            'Puoi chiedere accesso, correzione o cancellazione dei dati che ti riguardano e opporti al loro trattamento tramite il canale di contatto sopra. Se sei nell’Unione Europea puoi anche reclamare alla tua autorità per la protezione dei dati (in Francia, la CNIL).',
    },
    consent: {
        intro: {
            title: 'Aiutaci a migliorare questo sito?',
            body: 'Le visite sono anonime e sempre conteggiate. Con il tuo permesso, studiamo anche un campione di visite, mascherando tutto ciò che digiti.',
            privacyLink: 'Privacy',
            allow: 'Consenti',
            decline: 'Rifiuta',
            choose: 'Scegli',
        },
        settings: {
            title: 'La tua privacy',
            body: 'Scegli cosa può essere eseguito su questo sito. Puoi cambiarlo in qualsiasi momento.',
            privacyLink: 'Informativa sulla privacy',
            save: 'Salva scelte',
        },
        categories: {
            essential: {
                label: 'Essenziale',
                description: 'Mantiene il sito funzionante e ricorda le tue scelte.',
                details:
                    'Salva questa scelta in un cookie chiamato postdot-consent per 12 mesi, e il tuo tema e le tue valutazioni delle pagine nel tuo browser. Nulla lascia il tuo dispositivo.',
            },
            analytics: {
                label: 'Analitica',
                description:
                    'Ci aiuta a vedere come i lettori si muovono nel sito, per migliorarlo.',
                details:
                    'Analizza un campione di visite sul nostro server di analitica, mascherando tutto il testo digitato. I conteggi anonimi delle visite non richiedono consenso né cookie; restano attivi in entrambi i casi.',
            },
        },
    },
}

export default copy
