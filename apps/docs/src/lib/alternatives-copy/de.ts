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
        review: 'Entwurfsprüfung in Studio, ausdrückliche Planung und berechtigungsgesteuerte Veröffentlichung.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook und Instagram; Formate variieren je nach Anbieter.',
        languages:
            '21 Oberflächensprachen in Studio, darunter Arabisch, Persisch und Urdu in Rechts-nach-links-Layouts.',
        agents: 'CLI, HTTP-API, MCP und installierbare Agenten-Skills.',
        n8n: 'Community-Knoten für selbst gehostetes n8n: Projekte/Kanäle auflisten, Textentwürfe erstellen und Veröffentlichungen lesen.',
        insights:
            'Gespeicherte Anbieter-Beobachtungen für Bluesky, Mastodon und DEV.to; Bluesky- und Mastodon-Konversationen.',
        model: 'AGPL-3.0-only-Anwendung, ohne kostenpflichtige Feature-Edition oder Pro-Sitz-Lizenz.',
        hosting:
            'Ein Anwendungsdienst. SQLite oder PostgreSQL; lokale oder S3-kompatible Medien, unabhängig gewählt.',
    },
    alternatives: {
        postiz: {
            angle: 'Getrennte Projekte um dieselben Ziele planen',
            summary:
                'Vergleichen Sie Projektzugriff, Kanal-Wiederverwendung, manuelles Veröffentlichen, Berichte und Automatisierung zwischen zwei Open-Source-Publishern.',
            postdotFit: [
                'Wiederverwenden Sie ein Ziel über mehrere Projekte, ohne seine Verbindung zu duplizieren.',
                'Planen Sie manuelle Einreichungen neben automatisierten Veröffentlichungen.',
                'Geben Sie Mitarbeitern begrenzten Zugriff und nutzen Sie Studio auf Englisch, Französisch, Spanisch, Deutsch oder Italienisch.',
            ],
            otherFit: [
                'Veröffentlichen Sie in einen breiteren Netzwerk-Katalog, darunter YouTube, TikTok und Pinterest.',
                'Nutzen Sie Client-Vorschau-Links und breitere Kontoanalysen.',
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
                networks: [
                    'Dokumentiert 34 Ziele, darunter Video, soziale Netzwerke, Communities und Publishing-Plattformen.',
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
                    'Self-Hosting nutzt PostgreSQL, Redis und Temporal; Cloud ist ebenfalls verfügbar.',
                ],
            },
        },
        mixpost: {
            angle: 'Arbeitsbereiche, Sprachen und Integrationen in der kostenlosen Anwendung',
            summary:
                'Sehen Sie, welche Funktionen zu Mixpost Lite gehören, welche Pro erfordern und wie Postdot Teams, Anbieter und Integrationen behandelt.',
            postdotFit: [
                'Nutzen Sie alle neun dokumentierten Anbieterverbindungen in derselben kostenlosen Anwendung.',
                'Halten Sie Projekte, geteilte Ziele und manuelle Kanäle zusammen.',
                'Nutzen Sie vier Studio-Sprachen und CLI/API/MCP-Zugriff, ohne eine Feature-Edition zu kaufen.',
            ],
            otherFit: [
                'Nutzen Sie Pros Freigabe-Abläufe, Engagement-Inbox und erweiterte Berichte.',
                'Arbeiten Sie mit seinem breiteren kostenpflichtigen Anbieter- und Sprachkatalog.',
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
                networks: [
                    'Facebook Pages, X und Mastodon.',
                    'Breiterer Katalog, darunter Instagram, LinkedIn, YouTube, TikTok und Pinterest.',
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
                    'Kostenloses MIT-lizenziertes öffentliches Lite-Repository.',
                    'Kommerzielle Einmallizenz; ein Jahr Updates und dauerhafte Nutzung der erworbenen Version.',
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
                'Verwalten Sie Arbeitsbereiche, Personen und Projektrollen ohne Software-Sitze oder Konto-Stufen.',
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
