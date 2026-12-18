import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description:
                    'Messwerte, Veröffentlichungsabläufe und die Entscheidungen hinter Postdot.',
            },
            alternatives: {
                title: 'Alternativen',
                description:
                    'Vergleichen Sie Social-Media-Publishing-Tools nach Abläufen, Teams, Integrationen und Eigentum.',
                indexTitle: 'Alternativen für Social-Media-Publishing',
                indexDescription:
                    'Vergleichen Sie Postdot mit Postiz, Mixpost und PostFast bei Projekten, geteilten Kanälen, Teams, Sprachen, Automatisierung, Plattformen und Eigentum.',
            },
            features: {
                title: 'Veröffentlichen mit Postdot',
                description:
                    'Ein Arbeitsbereich für Ihre Veröffentlichungen, von manuellen Kanälen bis zu Agenten-Abläufen.',
            },
        },
        rssFeed: 'RSS-Feed',
        readArticle: 'Artikel lesen',
        readMore: 'Weiterlesen',
        home: 'Startseite',
        breadcrumb: 'Brotkrumen',
        byAuthor: name => `Von ${name}`,
        reviewed: 'Geprüft am ',
        readAsMarkdown: 'Als Markdown lesen',
        onThisPage: 'Auf dieser Seite',
        onThisPageLabel: 'Auf dieser Seite',
        installPostdot: 'Postdot installieren',
        comparisonTableLabel: 'Vergleichstabelle',
        jumpsLabel: 'Abschnitte des Vergleichs',
        whichToolFits: 'Welches Tool passt?',
        atAGlance: 'Auf einen Blick',
    },
    alternativesIndex: {
        intro: 'Vergleichen Sie Postdot mit Postiz, Mixpost und PostFast bei Ihrer Arbeit: Veröffentlichungen planen, Ziele teilen, Personen verwalten und Ihre Tools verbinden.',
        vsTitle: name => `Postdot gegen ${name}`,
        compareCta: name => `Postdot und ${name} vergleichen`,
        methodHeading: 'Dieselben Fragen, andere Entscheidungen',
        methodFirst:
            'Jeder Vergleich behandelt Projekte und Teams, geteilte und manuelle Kanäle, Plattformunterstützung, Sprachen, Automatisierung, Eigentum und Betrieb. Die Analyse betrachtet dann, was diese Unterschiede für Ihre Arbeit verändern.',
        methodSecond:
            'Postdot bringt Arbeitsbereiche, Projekte und wiederverwendbare Kanäle in einen Veröffentlichungsplan. Mitarbeiter können auf Englisch, Französisch, Spanisch oder Deutsch arbeiten, Entwürfe mit Agenten oder n8n vorbereiten und manuelle Veröffentlichungen neben automatisierten abschließen.',
        methodTryBefore: 'Lesen Sie den ',
        methodGuideLink: 'Leitfaden für Ihre erste Veröffentlichung',
        methodTryMiddle: ', um den Ablauf auszuprobieren, oder ',
        methodFeaturesLink: 'entdecken Sie das Veröffentlichen mit Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Welches Tool passt zu Ihrem Ablauf?',
        choosePostdot: 'Wählen Sie Postdot für',
        chooseFor: name => `Wählen Sie ${name} für`,
        tryHeading: 'Probieren Sie Postdot auf Ihrer eigenen Maschine',
        tryBody:
            'Ein Docker-Container, mit Ihren Beiträgen und Medien in einem Volume. Installieren Sie ihn mit wenigen Befehlen, fügen Sie einen manuellen Kanal hinzu und planen Sie Ihren nächsten Beitrag, bevor Sie ein Konto verbinden.',
        tryInstall: 'Postdot installieren',
        tryNetworks: 'Unterstützte Netzwerke',
        tryAlt: 'Postdot Studio: ein Beitrag für vier Kanäle vorbereitet, mit einer Vorschau für jeden',
        compareHeading: 'Vergleichen Sie die Abläufe',
        caption: 'Dokumentierte Funktionen und Editionen. Jede Zelle verlinkt zu ihrer Quelle.',
        scrollHint: 'Scrollen Sie die Tabelle horizontal, um Editionen zu vergleichen.',
        capability: 'Funktion',
        source: 'Quelle',
        sourceAria: (column, dimension) => `Quelle: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot und ${name}: Funktionen nach Edition`,
        matrixAria: name => `Funktionsvergleich für ${name}`,
        readingNote:
            'Scrollen Sie auf schmalen Bildschirmen in der Tabelle, um Spalten zu vergleichen. „Nicht bestätigt“ kennzeichnet eine Funktion, die wir aus der geprüften Dokumentation nicht feststellen konnten.',
    },
    legalPage: { lastUpdated: 'Zuletzt aktualisiert am' },
    legal: {
        title: 'Impressum',
        description: 'Anbieter- und Hostinginformationen für die Postdot-Website.',
        updated: '23. Oktober 2026',
        publisherHeading: 'Anbieter',
        publisherBefore: 'Die Website postdot.app wird von ',
        publisherAfter: ' herausgegeben, der zugleich für den Inhalt verantwortlich ist. Kontakt: ',
        hostingHeading: 'Hosting',
        softwareHeading: 'Software und Inhalt',
        softwareBefore:
            'Postdot ist Open Source unter der AGPL-3.0-only-Lizenz; der Quellcode ist verfügbar unter ',
        softwareAfter:
            '. Lizenzen und Hinweise Dritter werden im Repository aufbewahrt. Name, Logo und Texte dieser Website sind von dieser Lizenz nicht erfasst, sofern nicht anders angegeben.',
        personalHeading: 'Personenbezogene Daten',
        personalBefore: 'Siehe die ',
        personalLink: 'Datenschutzerklärung',
        personalAfter: ', was die Website erhebt und wie Sie es steuern.',
    },
    privacy: {
        title: 'Datenschutzerklärung',
        description: 'Was die Postdot-Website erhebt, warum, und wie Sie es steuern.',
        updated: '23. Oktober 2026',
        introFirst:
            'Diese Erklärung gilt für die Postdot-Website und -Dokumentation auf postdot.app. Eine selbst gehostete Installation sendet Browser-Fehlerberichte nur, wenn ihr Administrator sie aktiviert und einen Tracker wählt.',
        introBefore: 'Für die Software lesen Sie ',
        introLinkFirst: 'Anwendungsdaten und Datenschutz',
        introMiddle: ' und ',
        introLinkSecond: 'Anwendungsdaten löschen',
        introAfter:
            '. Der Betreiber Ihrer Installation stellt seine eigene Erklärung bereit und bearbeitet Ihre Datenanfragen.',
        responsibleHeading: 'Wer verantwortlich ist',
        responsibleAfter:
            ' veröffentlicht die Website und ist für die hier beschriebenen Daten verantwortlich. Kontakt: ',
        audienceHeading: 'Besuchermessung',
        audienceBefore: 'Die Website misst Besuche mit ',
        audienceAfter:
            '. Diese Messung setzt kein Cookie, verfolgt Sie nicht über Websites hinweg und speichert keinen Identifikator, der auf Sie verweist. Sie respektiert die Do-Not-Track-Einstellung Ihres Browsers. Sie dient nur dazu zu wissen, welche Seiten gelesen werden.',
        errorHeading: 'Browser-Fehlerberichte',
        errorBefore:
            'Die Website sendet begrenzte Browser-Fehlerberichte an einen Tracker, den der Anbieter betreibt. Sie respektiert Do Not Track. Siehe ',
        errorLink: 'was ein Fehlerbericht enthält',
        errorAfter: '.',
        replayHeading: 'Sitzungsaufzeichnung und Heatmaps (nur mit Ihrer Erlaubnis)',
        replayFirst:
            'Wenn Sie alles akzeptieren oder Analytics in den Cookie-Einstellungen aktivieren, können etwa 15 Prozent der Sitzungen mit derselben Installation aufgezeichnet werden: Seitenaufrufe, Klicks, Scrollen und Mausbewegungen. Der Text, den Sie tippen, wird maskiert, bevor er Ihren Browser verlässt. Aufzeichnungen dienen dazu, verwirrende Seiten zu finden, und werden nicht geteilt. Wenn Sie ablehnen oder nicht antworten, läuft nichts davon.',
        replayBefore: 'Ihre Auswahl wird in einem Cookie namens ',
        replayAfter: ' für 12 Monate gespeichert. Sie können sie jederzeit ändern:',
        feedbackHeading: 'Feedback auf Seiten',
        feedbackBody:
            'Wenn Sie am Ende einer Dokumentationsseite Feedback senden, werden Ihre Nachricht und Ihre Bewertung öffentlich als Kommentar in einer GitHub-Diskussion des Postdot-Repositorys veröffentlicht, durch eine GitHub-App. Fügen Sie keine personenbezogenen Informationen hinzu. GitHub verarbeitet sie nach seiner eigenen Datenschutzerklärung. Ein Hinweis im lokalen Speicher Ihres Browsers merkt sich, dass Sie eine Seite bereits bewertet haben.',
        hostingHeading: 'Hosting',
        hostingBefore: 'Die Website wird von ',
        hostingAfter:
            '. Wie jeder Host verarbeitet er technische Anfraagedaten (etwa Ihre IP-Adresse), um Seiten zu liefern und den Dienst zu schützen.',
        rightsHeading: 'Ihre Rechte',
        rightsBody:
            'Sie können über den oben genannten Kontaktkanal Auskunft, Berichtigung oder Löschung der Daten über Sie verlangen und der Verarbeitung widersprechen. Wenn Sie in der Europäischen Union sind, können Sie sich auch bei Ihrer Datenschutzaufsichtsbehörde beschweren (in Frankreich bei der CNIL).',
    },
    consent: {
        intro: {
            title: 'Helfen Sie, diese Site zu verbessern?',
            body: 'Besuchszählungen sind anonym und immer aktiv. Mit Ihrer Erlaubnis untersuchen wir auch eine Stichprobe von Besuchen, wobei alles Eingetippte maskiert wird.',
            privacyLink: 'Datenschutz',
            allow: 'Erlauben',
            decline: 'Ablehnen',
            choose: 'Auswählen',
        },
        settings: {
            title: 'Ihre Privatsphäre',
            body: 'Wählen Sie, was auf dieser Site laufen darf. Sie können es jederzeit ändern.',
            privacyLink: 'Datenschutzerklärung',
            save: 'Auswahl speichern',
        },
        categories: {
            essential: {
                label: 'Notwendig',
                description: 'Hält die Site am Laufen und merkt sich Ihre Entscheidungen.',
                details:
                    'Speichert diese Entscheidung in einem Cookie namens postdot-consent für 12 Monate sowie Ihr Theme und Ihre Seitenbewertungen in Ihrem Browser. Nichts verlässt Ihr Gerät.',
            },
            analytics: {
                label: 'Analytik',
                description:
                    'Hilft uns zu sehen, wie Leser durch die Site navigieren, um sie zu verbessern.',
                details:
                    'Analysiert eine Stichprobe von Besuchen auf unserem eigenen Analyseserver, wobei alle eingetippten Texte maskiert werden. Anonyme Besuchszählungen benötigen keine Einwilligung und keine Cookies; sie bleiben in beiden Fällen aktiv.',
            },
        },
    },
}

export default copy
