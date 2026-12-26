import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: [
        'Planung und Zusammenarbeit',
        'Verbindungen und Automatisierung',
        'Eigentum und Betrieb',
    ],
    dimensions: {
        organization: 'Projekte und Arbeitsbereiche',
        sharing: 'Ein Ziel teilen',
        manual: 'Manuelle Ziele',
        people: 'Benutzer und Berechtigungen',
        review: 'Prüfung und Freigabe',
        editor: 'Bildeditor',
        apps: 'Telefon-App',
        networks: 'Netzwerke und Formate',
        languages: 'Oberflächensprachen',
        agents: 'Agenten und API',
        n8n: 'n8n-Integration',
        insights: 'Analysen und Engagement',
        model: 'Software- und Lizenzmodell',
        hosting: 'Bereitstellung',
    },
    postdotTexts: {
        organization: 'Arbeitsbereiche mit Projekten, Gruppen und projektbezogenem Zugriff.',
        sharing:
            'Ein Kanal und eine Verbindung über Projekte wiederverwendet, mit gemeinsamem Takt und belegten Zeiten.',
        manual: 'Bereiten, planen und erfassen Sie Veröffentlichungen, die Sie selbst zustellen.',
        people: 'Arbeitsbereich-Eigentümer, Admin oder Mitglied; Projekt-Eigentümer, Editor oder Viewer; Gruppen und Einladungen.',
        review: 'Freigabe, die eine Veröffentlichung zurückhält, bis ein berechtigtes Mitglied entscheidet, sowie ablaufende Prüflinks für Kunden ohne Konto.',
        editor: 'Editor mit Ebenen, gespeicherten Designs, Vorlagen und Zeichenwerkzeugen, auch für Agenten über API, CLI und MCP.',
        apps: 'Android-App, die sich mit deiner Installation verbindet, als APK bei jedem Release; noch nicht in den App-Stores.',
        networks:
            '26 integrierte Netzwerke, von Bluesky, Mastodon und X bis zu Blogs, Foren, Feeds und Chat, plus manuelle und eigene HTTP-Ziele; Formate variieren je nach Anbieter.',
        languages:
            '21 Oberflächensprachen in Studio, darunter Arabisch, Persisch und Urdu in Rechts-nach-links-Layouts.',
        agents: 'CLI, HTTP-API, MCP und Agenten-Skills sowie ein Assistent in Studio, der das von Ihnen verbundene Modell nutzt.',
        n8n: 'Community-Knoten für selbst gehostetes n8n: Projekte/Kanäle auflisten, Textentwürfe erstellen und Veröffentlichungen lesen.',
        insights:
            'Zustellungsverlauf für jede Veröffentlichung, gespeichertes Engagement und ein Kommentar-Posteingang, wo eine Plattform sie teilt, etwa Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram und DEV.to.',
        model: 'AGPL-3.0-only-Anwendung, ohne kostenpflichtige Feature-Edition oder Pro-Sitz-Lizenz.',
        hosting:
            'Ein Anwendungsdienst. SQLite oder PostgreSQL; lokale oder S3-kompatible Medien, unabhängig gewählt. Mit SQLite werden Backups in Studio erstellt und wiederhergestellt.',
    },
    alternatives: {
        postiz: {
            angle: 'Getrennte Projekte um dieselben Ziele planen',
            summary:
                'Vergleichen Sie Projektzugriff, Kanal-Wiederverwendung, manuelles Veröffentlichen, Berichte und Automatisierung zwischen zwei Open-Source-Publishern.',
            postdotFit: [
                'Wiederverwenden Sie ein Ziel über mehrere Projekte, ohne seine Verbindung zu duplizieren.',
                'Planen Sie manuelle Einreichungen neben automatisierten Veröffentlichungen.',
                'Halten Sie eine Veröffentlichung zurück, bis sie jemand freigibt, und betreiben Sie alles in einem Container.',
            ],
            otherFit: [
                'Veröffentlichen Sie auf Zielen, die Postdot nicht erreicht, etwa Google Business Profile, Twitch, Tumblr und VK.',
                'Verfolgen Sie Kontoanalysen auf mehr Netzwerken.',
                'Wählen Sie einen verwalteten Cloud-Dienst statt eine Installation zu betreiben.',
            ],
            values: {
                organization: ['Organisationen mit Kanälen in Kundengruppen organisiert.'],
                sharing: ['Jeder Kanal gehört zu höchstens einer Kundengruppe.'],
                manual: ['Nicht bestätigt.'],
                people: [
                    'Rollen User, Admin und Super Admin. Selbst gehostete Installationen umfassen Teammitglieder.',
                ],
                review: [
                    'Öffentliche Vorschau-Links mit Kommentaren. Die Planung bleibt eine separate Aktion; Freigabe ist kein blockierender Zustand.',
                ],
                editor: [
                    'Integrierter Design-Editor; selbst gehostete Installationen brauchen einen eigenen Polotno-Schlüssel.',
                ],
                apps: ['Nicht bestätigt.'],
                networks: [
                    'Dokumentiert mehr als 30 Ziele, darunter Google Business Profile, Twitch, Kick, Tumblr und VK.',
                ],
                languages: [
                    'Englisch, Französisch, Spanisch, Deutsch und weitere Sprachen in der aktiven Locale-Konfiguration.',
                ],
                agents: ['CLI, REST-API und MCP, mit Anleitungen zur Agenten-Einrichtung.'],
                n8n: ['Community-Knoten zum Planen von Beiträgen aus n8n-Workflows.'],
                insights: [
                    'Konto- und Beitragsanalysen für unterstützte Netzwerke und Kontotypen.',
                ],
                model: ['AGPL-selbst gehostete Anwendung und kostenpflichtige Cloud-Pläne.'],
                hosting: [
                    'Self-Hosting benötigt PostgreSQL, Redis und Temporal mit mindestens 2 GB Arbeitsspeicher und empfohlenen 8 GB; Cloud ist ebenfalls verfügbar.',
                ],
            },
        },
        mixpost: {
            angle: 'Arbeitsbereiche, Sprachen und Integrationen in der kostenlosen Anwendung',
            summary:
                'Sehen Sie, welche Funktionen zu Mixpost Lite gehören, welche Pro erfordern und wie Postdot Teams, Anbieter und Integrationen behandelt.',
            postdotFit: [
                'Nutzen Sie alle 26 dokumentierten Anbieterverbindungen in derselben kostenlosen Anwendung.',
                'Halten Sie Projekte, geteilte Ziele und manuelle Kanäle zusammen.',
                'Nutzen Sie Studio in 21 Sprachen und CLI/API/MCP-Zugriff, ohne eine Feature-Edition zu kaufen.',
            ],
            otherFit: [
                'Nutzen Sie Pros mehrstufige Freigabeketten und seine erweiterten Berichte.',
                'Veröffentlichen Sie auf Google Business Profile, das Postdot nicht erreicht.',
                'Wählen Sie seinen kommerziellen Support, Cloud-Dienst oder Enterprise-SaaS-Funktionen.',
            ],
            values: {
                organization: [
                    'Wesentliche Funktionen für Planung und Medienverwaltung.',
                    'Multi-Tenant-Arbeitsbereiche für Kunden und Marken.',
                ],
                sharing: [
                    'Nicht bestätigt.',
                    'Isolierte Arbeitsbereiche; kanalübergreifende Wiederverwendung nicht bestätigt.',
                ],
                manual: ['Nicht bestätigt.', 'Nicht bestätigt.'],
                people: [
                    'Die Preis-Seite verortet Teamzusammenarbeit in Pro.',
                    'Arbeitsbereich-Benutzer, Rollen und Freigabeberechtigungen.',
                ],
                review: [
                    'Freigabe-Ablauf ist in Pro gelistet.',
                    'Freigabe-Abläufe mit Prüfkommentaren und Aktivitätsverlauf.',
                ],
                editor: ['Nicht bestätigt.', 'Nicht bestätigt.'],
                apps: ['Nicht bestätigt.', 'Nicht bestätigt.'],
                networks: [
                    'Facebook Pages, X, Mastodon, Bluesky und Pixelfed.',
                    'Zwölf Netzwerke, zusätzlich mit Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest und Google Business Profile.',
                ],
                languages: [
                    'Mehrsprachige Oberfläche ist in Pro gelistet.',
                    'Mehrere Oberflächensprachen, darunter Englisch, Französisch, Spanisch und Deutsch; Einstellung pro Benutzer.',
                ],
                agents: [
                    'Der Agenten-Leitfaden schließt Lite-Agentenzugriff ausdrücklich aus.',
                    'MCP, CLI und REST-API in selbst gehostetem Pro enthalten.',
                ],
                n8n: [
                    'Nicht bestätigt.',
                    'Die API-Dokumentation enthält einen n8n-Community-Knoten.',
                ],
                insights: ['Basisanalysen.', 'Erweiterte Analysen und Engagement-Inbox.'],
                model: [
                    'Kostenloses öffentliches Repository, AGPL-3.0 seit Version 3.',
                    'Kommerzielle Lizenz für einmalig $299; ein Jahr Updates und dauerhafte Nutzung der erworbenen Version.',
                ],
                hosting: [
                    'Selbst gehostet: Docker, PHP-Installation oder bestehende Laravel-Anwendung.',
                    'Kommerzielle selbst gehostete Anwendung; ein separates Cloud-Angebot ist verfügbar.',
                ],
            },
        },
        postfast: {
            angle: 'Ihr eigener Veröffentlichungs-Arbeitsbereich oder ein verwalteter Dienst',
            summary:
                'Vergleichen Sie Projektorganisation, Teamfreigaben, Agentenzugriff, n8n und Kontolimits mit dem gehosteten Produkt auf postfa.st.',
            postdotFit: [
                'Betreiben Sie die Anwendung und wählen Sie, wie Sie ihre Daten und Medien speichern.',
                'Wiederverwenden Sie Kanäle über Projekte und schließen Sie manuelle Ziele in den Plan ein.',
                'Fügen Sie Konten, Personen und Projekte ohne Tarif hinzu, der sie zählt.',
            ],
            otherFit: [
                'Starten Sie mit einem verwalteten Dienst und vorkonfigurierten Plattformverbindungen.',
                'Verlangen Sie vor der Veröffentlichung einen genehmigten Zustand, mit anpassbaren Teamrechten.',
                'Nutzen Sie einen verifizierten n8n-Knoten mit Posting-, Medien- und Analyseoperationen.',
            ],
            values: {
                organization: [
                    'Isolierte Arbeitsbereiche für Konten, Kalender, Inhalte und Mitglieder.',
                ],
                sharing: ['Jeder Arbeitsbereich hat eigene Konten und Inhalte.'],
                manual: ['Nicht bestätigt.'],
                people: [
                    'Rollen Admin, Editor und Client mit Berechtigungen pro Benutzer; eingeladene Prüfer zählen zu den Limits des Arbeitsbereichs.',
                ],
                review: [
                    'Nur genehmigte Beiträge werden veröffentlicht. Das Gate gilt für Beiträge von Personen oder Integrationen.',
                ],
                editor: [
                    'Importiert Designs aus Canva; ein integrierter Editor ist nicht bestätigt.',
                ],
                apps: ['Native Apps für iOS und Android.'],
                networks: [
                    'Wirbt mit 11 Netzwerken, darunter YouTube, TikTok, Pinterest, Threads und Google Business Profile.',
                ],
                languages: ['Nicht bestätigt.'],
                agents: ['REST-API, MCP und gehostete KI-Client-Konnektoren.'],
                n8n: [
                    'Verifizierter Knoten für n8n Cloud und selbst gehostetes n8n, darunter Posts, Analysen und Upload-URLs.',
                ],
                insights: ['Analysen und Social Inbox; Umfang hängt von Plan und Plattform ab.'],
                model: [
                    'Gehostete Abo-Pläne mit Konten-, Arbeitsbereichs-, Benutzer- und Warteschlangen-Kontingenten.',
                ],
                hosting: [
                    'Verwalteter PostFast-Dienst; der Betreiber stellt die Publishing-Anwendung nicht bereit.',
                ],
            },
        },
    },
}

export default texts
