import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: Self-Hosting für soziale Beiträge',
        description:
            'Schreiben Sie, passen Sie an und planen Sie Beiträge pro Kanal in einer Open-Source-Anwendung auf Ihrem eigenen Server. Ein Docker-Image, SQLite oder PostgreSQL und eine CLI, API und MCP für Agenten.',
    },
    header: {
        skipToContent: 'Zum Inhalt springen',
        primaryNavigation: 'Hauptnavigation',
        home: 'Postdot Startseite',
        menu: 'Menü',
        install: 'Installieren',
        product: 'Produkt',
        alternatives: 'Alternativen',
        blog: 'Blog',
        documentation: 'Dokumentation',
    },
    languageMenu: {
        label: 'Sprache wählen',
    },
    footer: {
        home: 'Postdot Startseite',
        documentationLinks: 'Links zur Dokumentation',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studio-Rundgang',
            forAgents: 'Für Agenten',
            questions: 'Fragen',
            publishingWorkflows: 'Veröffentlichungsabläufe',
            alternatives: 'Alternativen',
            blog: 'Blog',
        },
        guides: {
            heading: 'Anleitungen',
            installation: 'Installation',
            apiAndCli: 'API und CLI',
            operations: 'Betrieb',
            stability: 'Stabilität',
            help: 'Hilfe erhalten',
        },
        otherProjects: {
            heading: 'Andere Projekte',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Postdot finden',
        },
        onNetwork: label => `Postdot auf ${label}`,
        bottom: {
            openSource: 'Open Source',
            legalNotice: 'Impressum',
            privacy: 'Datenschutz',
            cookieSettings: 'Cookie-Einstellungen',
        },
    },
    hero: {
        titleFirst: 'Soziale Veröffentlichungen.',
        titleSecond: 'Für Sie und Ihre Agenten.',
        intro: 'Schreiben Sie Ihren nächsten Beitrag oder lassen Sie einen Agenten ihn vorbereiten. Prüfen Sie den Inhalt, passen Sie jedes Ziel an und verwalten Sie, was veröffentlicht wird.',
        primaryCta: 'Postdot selbst hosten',
        secondaryCta: 'Dokumentation entdecken',
        releaseSuffix: 'Ein Docker-Image für Linux AMD64 und ARM64.',
        releasePillAria: (version, released) =>
            `Postdot-${version}-Versionshinweise${released ? `, veröffentlicht am ${released}` : ''}`,
        channelsAria: 'Unterstützte Kanäle',
        channelsMore: '+20 weitere',
        newIn: version => `Neu in v${version}`,
    },
    steps: {
        heading: 'Starten Sie mit Postdot.',
        items: [
            {
                title: 'Installieren',
                summary:
                    'Ein Docker-Image. Ihre Beiträge und Medien bleiben in einem Volume, das Sie sichern.',
            },
            {
                title: 'Kanäle verbinden',
                summary:
                    'Sechsundzwanzig integrierte Netzwerke, plus manuelle und benutzerdefinierte HTTP-Kanäle.',
            },
            {
                title: 'Schreiben und planen',
                summary:
                    'Passen Sie Text, Medien und Zeit für jeden Kanal an und folgen Sie Kalender und Warteschlange.',
            },
            {
                title: 'Agenten entwerfen lassen',
                summary:
                    'Geben Sie Ihrem Agenten einen begrenzten Schlüssel, um Entwürfe zur Prüfung vorzubereiten.',
            },
        ],
    },
    agent: {
        heading: 'Bringen Sie Ihren Agenten mit.',
        description:
            'Verbinden Sie Ihren Agenten und wählen Sie, für welche Projekte er Entwürfe vorbereiten kann.',
        linkLabel: 'Agenten verbinden',
        logosAria: 'Agenten, die Sie verbinden können',
        more: 'und weitere',
        ask: 'Entwirf den Beitrag für Freitag aus unserem Artikel über die Gezeiten.',
        answer: 'Fertig. Der Entwurf wartet auf Ihre Prüfung.',
    },
    product: {
        ariaLabel: 'Drei Ansichten von Postdot Studio entdecken',
        exampleSuffix: ', mit einem Beispielprojekt',
        darkExampleSuffix: ', im Dunkelmodus, mit einem Beispielprojekt',
        tabs: {
            label: 'Studio-Ansichten',
            compose: 'Verfassen',
            queue: 'Warteschlange',
            calendar: 'Kalender',
        },
        views: {
            compose: {
                label: 'Bereiten Sie Ihre nächste Veröffentlichung vor.',
                description: 'Bereiten Sie einen Beitrag vor. Passen Sie jedes Ziel an.',
                alt: 'Postdot Studio entwirft einen Beitrag mit Zielvorschauen',
            },
            queue: {
                label: 'Wissen Sie, was herausgeht.',
                description:
                    'Verfolgen Sie, was bereit, geplant oder aufmerksamkeitsbedürftig ist.',
                alt: 'Postdot Veröffentlichungswarteschlange mit Zielzuständen und geplanten Zeiten',
            },
            calendar: {
                label: 'Machen Sie Platz für das, was folgt.',
                description: 'Sehen Sie Ihre Veröffentlichungen in der kommenden Woche.',
                alt: 'Postdot Veröffentlichungskalender mit dem Veröffentlichungsplan',
            },
        },
    },
    usage: {
        heading: 'Verbinden Sie Ihre Werkzeuge.',
        intro: 'Nutzen Sie CLI, API, MCP oder n8n, um mit denselben Veröffentlichungen wie in Studio zu arbeiten.',
        available: 'Verfügbar',
        future: 'Geplant',
        studio: {
            description: 'Schreiben, prüfen und planen Sie in Ihrem Browser.',
            indexLabel: 'Zum Ausprobieren.',
            alt: 'Postdot Studio: einen Beitrag mit einer X-Vorschau verfassen',
        },
        mcp: {
            description: 'Verbinden Sie Ihren Agenten mit Ihrer Installation.',
            prompt: 'Bereite die Beiträge für nächste Woche vor.',
        },
        n8n: {
            description: 'Erstellen Sie Entwürfe aus Ihren Arbeitsabläufen.',
            medium: 'Workflow-Integration',
        },
        cli: {
            description: 'Verwalten Sie Veröffentlichungen aus Skripten und Agenten.',
            terminalTitle: 'postdot: Terminal',
            replayLabel: 'Terminalanimation wiederholen',
            terminalAria: 'Illustratives Terminal mit einem Auszug aus der CLI-Hilfe',
            readyAria: 'Illustratives Terminal mit einem Auszug aus der CLI-Hilfe',
            inputLabel: 'Illustratives Terminal mit einem Auszug aus der CLI-Hilfe',
        },
        skills: {
            title: 'Agenten-Fähigkeiten',
            description: 'Anweisungen zu Installation und Veröffentlichung.',
            review: 'Prüfen',
            schedule: 'Planen',
            publishFirst: 'Veröffentlichen',
            publishSecond: 'Sie mit Postdot.',
        },
        mobile: {
            title: 'Mobil',
            description: 'Nehmen Sie Ihren Arbeitsbereich mit.',
        },
        note: {
            mobilePlanned: 'Der mobile Client ist geplant.',
        },
    },
    capabilities: {
        heading: 'Platz für jedes Projekt.',
        intro: 'Ihre Inhalte, Medien und Mitarbeitenden, jedes an seinem Platz.',
        projects: {
            titleFirst: 'Getrennte Projekte.',
            titleSecond: 'Menschen zusammenbringen.',
            text: 'Ein Arbeitsbereich bündelt Ihre Personen und Projekte. Jedes Projekt behält seine eigenen Beiträge, Kanäle und Medien, mit Zugriff, den Sie kontrollieren.',
        },
        media: {
            titleFirst: 'Ihre Medien.',
            titleSecond: 'Bereit für den nächsten Beitrag.',
            text: 'Bewahren Sie Bilder und Videos in Ihrer Bibliothek auf. Nutzen Sie lokalen Speicher oder verbinden Sie Ihren S3-kompatiblen Bucket.',
        },
        channels: {
            titleFirst: 'Integrierte Kanäle.',
            titleSecond: 'Auch eigene Optionen.',
            caption: 'Verbunden, manuell oder angepasst.',
        },
        expression: {
            title: 'Ganz nach Ihrem Geschmack.',
            yourWords: 'Ihre Worte,',
            yourWay: 'auf Ihre Weise.',
            caption: 'Text, Emojis und Medien. Werkzeuge passen sich dem Netzwerk an.',
        },
        languages: {
            ariaLabel:
                'Verfügbar in 21 Sprachen. Arabisch, Persisch und Urdu werden von rechts nach links gelesen',
            caption:
                '21 Sprachen. Arabisch, Persisch und Urdu werden von rechts nach links gelesen.',
        },
    },
    faq: {
        heading: 'Häufige Fragen.',
        items: [
            {
                question: 'Welche Ziele kann ich verbinden?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr und Micropub, plus manuelle und eigene HTTP-Ziele. Lesen Sie in den Verbindungsanleitungen nach, welche Inhalte und Kontoanforderungen unterstützt werden.',
            },
            {
                question: 'Brauche ich Entwicklerkonten für die Netzwerke?',
                answer: 'Manche Plattformen verlangen Ihre eigene Entwickleranwendung oder Ihre eigenen API-Zugangsdaten. Ihre Zugangsregeln und Gebühren gelten für Ihre Installation. Die Verbindungsanleitungen erklären die Einrichtung für jedes Netzwerk.',
            },
            {
                question: 'Kann jedes Netzwerk anderen Inhalt haben?',
                answer: 'Ja. Geben Sie jedem Kanal seinen eigenen Text, seine eigenen Medien und seinen eigenen Zeitplan. Sie können eine Kanalversion unabhängig vom ursprünglichen Beitrag und von jeder bereits veröffentlichten Version anpassen.',
            },
            {
                question: 'Kann ich Postdot ohne einen Agenten nutzen?',
                answer: 'Ja. Schreiben, prüfen und planen Sie Ihre Beiträge in Studio. Wenn Sie Hilfe bei Entwürfen wünschen, bitten Sie eine Administration, Assistant mit einem gehosteten oder lokalen Modell zu aktivieren. Sie können auch Ihren eigenen Agenten über MCP, die CLI oder die API verbinden.',
            },
            {
                question:
                    'Wird ein von einem Agenten erstellter Entwurf automatisch veröffentlicht?',
                answer: 'Ein ungeplanter Entwurf bleibt in Ihrer Warteschlange zur Prüfung. Planung und Zustellung erfordern getrennte Aktionen und Berechtigungen. Ein API-Schlüssel nur für Entwürfe erlaubt einem Agenten, Inhalte vorzubereiten, ohne veröffentlichen zu dürfen.',
            },
            {
                question: 'Wie melden sich Personen an?',
                answer: 'Mit einem Passwort, plus einem Code aus einer Authenticator-App, wenn sie die Zwei-Faktor-Authentifizierung einschalten, oder mit einem Passkey. Eine Administration kann Zwei-Faktor für alle verlangen und Ihren eigenen Identitätsanbieter, etwa Authentik oder Keycloak, aus Studio heraus verbinden, ohne die Bereitstellung zu bearbeiten. Personen treten auf Einladung bei, sofern die Administration keine automatischen Konten über Single Sign-On aktiviert.',
            },
            {
                question: 'Kann ich Datenbanken oder Medienspeicher später wechseln?',
                answer: 'Ja. Das Image enthält Werkzeuge, um eine Installation zwischen SQLite und PostgreSQL zu übertragen und Medien zwischen lokalem und S3-kompatiblem Speicher. Stoppen Sie die Server und folgen Sie der Übertragungsanleitung: Eine Einstellung allein zu ändern bewegt keine vorhandenen Daten.',
            },
            {
                question: 'Was tun, wenn etwas nicht mehr funktioniert?',
                answer: 'Wenn Sie Postdot administrieren, öffnen Sie Diagnose in Studio, um Datenbank, Speicher, E-Mail, Anmeldeanbieter und Plattformen zu prüfen und zu sehen, was zuletzt fehlgeschlagen ist. Sie können Ihrem Fehlerbericht einen Bericht ohne Geheimnisse oder Inhalte beilegen. Um Traces und Logs zu sammeln, stimmen Sie dem Versand an Ihren OpenTelemetry-Collector zu.',
            },
            {
                question: 'Wie aktualisiere und sichere ich meine Installation?',
                answer: 'Lesen Sie die Versionshinweise vor dem Aktualisieren. Sichern Sie Ihre Datenbank, Ihre Medien und Ihre Bereitstellungsgeheimnisse. Die Anleitungen zu Installation und Betrieb beschreiben die Schritte für jede Speichereinrichtung.',
            },
        ],
    },
    closing: {
        heading: 'Betreiben Sie Postdot auf Ihrem eigenen Server.',
        text: 'Ein Docker-Image mit SQLite oder PostgreSQL und Ihren Medien in einem Volume, das Sie sichern. CLI, API und MCP sind für Ihre Agenten bereit.',
        agentLabel: 'Oder überlassen Sie es Ihrem Agenten',
        copy: 'Kopieren',
        copied: 'Kopiert',
    },
}

export default copy
