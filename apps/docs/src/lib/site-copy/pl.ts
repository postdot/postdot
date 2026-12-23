import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: samodzielnie hostowany planer social mediów',
        description:
            'Pisz, dostosowuj i planuj posty dla każdego kanału w jednej otwartej, samodzielnie hostowanej aplikacji. Jeden obraz Docker, SQLite lub PostgreSQL oraz CLI, API i MCP dla agentów.',
    },
    header: {
        skipToContent: 'Przejdź do treści',
        primaryNavigation: 'Nawigacja główna',
        home: 'Strona główna Postdot',
        menu: 'Menu',
        install: 'Instaluj',
        product: 'Produkt',
        alternatives: 'Alternatywy',
        blog: 'Blog',
        documentation: 'Dokumentacja',
    },
    languageMenu: {
        label: 'Wybierz język',
    },
    footer: {
        home: 'Strona główna Postdot',
        documentationLinks: 'Linki do dokumentacji',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Wycieczka po Studio',
            forAgents: 'Dla agentów',
            questions: 'Pytania',
            publishingWorkflows: 'Przepływy publikacji',
            alternatives: 'Alternatywy',
            blog: 'Blog',
        },
        guides: {
            heading: 'Przewodniki',
            installation: 'Instalacja',
            apiAndCli: 'API i CLI',
            operations: 'Obsługa',
            stability: 'Stabilność',
            help: 'Uzyskaj pomoc',
        },
        otherProjects: {
            heading: 'Inne projekty',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Znajdź Postdot',
        },
        onNetwork: label => `Postdot w serwisie ${label}`,
        bottom: {
            openSource: 'Otwarty kod źródłowy',
            legalNotice: 'Informacje prawne',
            privacy: 'Prywatność',
            cookieSettings: 'Ustawienia plików cookie',
        },
    },
    hero: {
        titleFirst: 'Publikowanie społecznościowe.',
        titleSecond: 'Dla Ciebie i Twoich agentów.',
        intro: 'Napisz kolejny post lub pozwól agentowi go przygotować. Przejrzyj treść, dostosuj każde miejsce docelowe i zarządzaj tym, co trafia do odbiorców.',
        primaryCta: 'Hostuj Postdot samodzielnie',
        secondaryCta: 'Przeglądaj dokumentację',
        releaseSuffix: 'Obraz Docker dla Linuxa AMD64 i ARM64.',
        releasePillAria: (version, released) =>
            `Informacje o wydaniu Postdot ${version}${released ? `, opublikowano ${released}` : ''}`,
        channelsAria: 'Obsługiwane kanały',
        channelsMore: '+20 więcej',
        newIn: version => `Nowości w v${version}`,
    },
    steps: {
        heading: 'Zacznij z Postdot.',
        items: [
            {
                title: 'Zainstaluj',
                summary:
                    'Jeden obraz Docker. Twoje posty i multimedia pozostają w wolumenie, którego kopię zapasową tworzysz.',
            },
            {
                title: 'Połącz kanały',
                summary:
                    'Dwadzieścia sześć wbudowanych sieci, plus kanały ręczne i niestandardowe HTTP.',
            },
            {
                title: 'Pisz i planuj',
                summary:
                    'Dostosuj tekst, multimedia i czas dla każdego kanału, a następnie śledź kalendarz i kolejkę.',
            },
            {
                title: 'Pozwól agentom pisać',
                summary:
                    'Daj swojemu agentowi ograniczony klucz, aby przygotował wersje robocze do przeglądu.',
            },
        ],
    },
    agent: {
        heading: 'Zabierz swojego agenta.',
        description:
            'Połącz swojego agenta i wybierz, dla których projektów może przygotowywać wersje robocze.',
        linkLabel: 'Połącz swojego agenta',
        logosAria: 'Agenci, których możesz połączyć',
        more: 'i inni',
        ask: 'Przygotuj piątkowy wpis z naszego artykułu o pływach.',
        answer: 'Gotowe. Szkic czeka na twoje sprawdzenie.',
    },
    product: {
        ariaLabel: 'Przeglądaj trzy widoki Postdot Studio',
        exampleSuffix: ', z przykładowym projektem',
        darkExampleSuffix: ', w trybie ciemnym, z przykładowym projektem',
        tabs: {
            label: 'Widoki Studio',
            compose: 'Tworzenie',
            queue: 'Kolejka',
            calendar: 'Kalendarz',
        },
        views: {
            compose: {
                label: 'Przygotuj następną publikację.',
                description: 'Przygotuj jeden post. Dostosuj każde miejsce docelowe.',
                alt: 'Postdot Studio tworzy post z podglądami dla miejsc docelowych',
            },
            queue: {
                label: 'Wiedz, co wychodzi.',
                description: 'Śledź, co jest gotowe, zaplanowane lub wymaga uwagi.',
                alt: 'Kolejka publikacji Postdot ze stanami miejsc docelowych i zaplanowanymi godzinami',
            },
            calendar: {
                label: 'Zrób miejsce na to, co nastąpi.',
                description: 'Zobacz swoje publikacje w nadchodzącym tygodniu.',
                alt: 'Kalendarz publikacji Postdot pokazujący harmonogram publikowania',
            },
        },
    },
    usage: {
        heading: 'Połącz swoje narzędzia.',
        intro: 'Użyj CLI, API, MCP lub n8n, aby pracować z tymi samymi publikacjami co w Studio.',
        available: 'Dostępne',
        future: 'Przyszłość',
        studio: {
            description: 'Pisz, przeglądaj i planuj w przeglądarce.',
            indexLabel: 'Do praktyki.',
            alt: 'Postdot Studio: tworzenie posta z podglądem X',
        },
        mcp: {
            description: 'Połącz swojego agenta ze swoją instalacją.',
            prompt: 'Przygotuj posty na przyszły tydzień.',
        },
        n8n: {
            description: 'Twórz szkice ze swoich przepływów pracy.',
            medium: 'Integracja przepływu pracy',
        },
        cli: {
            description: 'Zarządzaj publikacjami ze skryptów i agentów.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Odtwórz ponownie animację terminala',
            terminalAria: 'Ilustracyjny terminal z fragmentem pomocy CLI',
            readyAria: 'Ilustracyjny terminal z fragmentem pomocy CLI',
            inputLabel: 'Ilustracyjny terminal z fragmentem pomocy CLI',
        },
        skills: {
            title: 'Umiejętności agentów',
            description: 'Instrukcje instalacji i publikowania.',
            review: 'Przeglądaj',
            schedule: 'Planuj',
            publishFirst: 'Publikuj',
            publishSecond: 'z Postdot.',
        },
        mobile: {
            title: 'Urządzenia mobilne',
            description: 'Zabierz swoje miejsce pracy ze sobą.',
        },
        note: {
            mobilePlanned: 'Klient mobilny jest w planach.',
        },
    },
    capabilities: {
        heading: 'Miejsce dla każdego projektu.',
        intro: 'Twoje treści, media i współpracownicy, każde na swoim miejscu.',
        projects: {
            titleFirst: 'Oddzielne projekty.',
            titleSecond: 'Łącz ludzi.',
            text: 'Przestrzeń robocza grupuje Twoich ludzi i projekty. Każdy projekt przechowuje własne posty, kanały i media, z dostępem, który kontrolujesz.',
        },
        media: {
            titleFirst: 'Twoje media.',
            titleSecond: 'Gotowe na następny post.',
            text: 'Przechowuj obrazy i filmy w swojej bibliotece. Użyj magazynu lokalnego lub połącz swój zasobnik zgodny z S3.',
        },
        channels: {
            titleFirst: 'Wbudowane kanały.',
            titleSecond: 'Własne opcje też.',
            caption: 'Połączone, ręczne lub niestandardowe.',
        },
        expression: {
            title: 'Po swojemu.',
            yourWords: 'Twoje słowa,',
            yourWay: 'po Twojemu.',
            caption: 'Tekst, emoji i media. Narzędzia dostosowują się do sieci.',
        },
        languages: {
            ariaLabel:
                'Dostępne w 21 językach. Arabski, perski i urdu czyta się od prawej do lewej',
            caption: '21 języków. Arabski, perski i urdu czyta się od prawej do lewej.',
        },
    },
    faq: {
        heading: 'Często zadawane pytania.',
        items: [
            {
                question: 'Które miejsca docelowe mogę połączyć?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr i Micropub oraz ręczne i niestandardowe miejsca docelowe HTTP. Sprawdź przewodniki połączeń, aby poznać obsługiwaną treść i wymagania kont.',
            },
            {
                question: 'Czy potrzebuję kont deweloperskich dla sieci?',
                answer: 'Niektóre platformy wymagają własnej aplikacji deweloperskiej lub własnych danych uwierzytelniających API. Ich zasady dostępu i opłaty dotyczą Twojej instalacji. Przewodniki połączeń wyjaśniają konfigurację każdej sieci.',
            },
            {
                question: 'Czy każda sieć może mieć inną treść?',
                answer: 'Tak. Daj każdemu kanałowi własny tekst, media i harmonogram. Możesz dostosować wersję kanału niezależnie od oryginalnego posta i każdej już opublikowanej wersji.',
            },
            {
                question: 'Czy mogę używać Postdot bez agenta?',
                answer: 'Tak. Pisz, przeglądaj i planuj posty w Studio. Jeśli chcesz pomocy przy szkicach, poproś administratora o włączenie Asystenta z hostowanym lub lokalnym modelem. Możesz też połączyć własnego agenta przez MCP, CLI lub API.',
            },
            {
                question: 'Czy szkic utworzony przez agenta publikuje się automatycznie?',
                answer: 'Niezaplanowany szkic zostaje w Twojej kolejce do przejrzenia. Planowanie i dostarczanie wymagają osobnych działań i uprawnień. Klucz API tylko do szkiców pozwala agentowi przygotowywać treść bez uprawnienia do publikowania.',
            },
            {
                question: 'Jak ludzie się logują?',
                answer: 'Hasłem oraz kodem z aplikacji uwierzytelniającej, jeśli włączą uwierzytelnianie dwuskładnikowe, lub kluczem dostępu. Administrator może wymagać drugiego składnika od wszystkich i połączyć Twój własny dostawca tożsamości, na przykład Authentik lub Keycloak, ze Studio bez edytowania wdrożenia. Ludzie dołączają na zaproszenie, chyba że administrator włączy automatyczne konta przez logowanie jednokrotne.',
            },
            {
                question: 'Czy mogę później zmienić bazę danych lub magazyn mediów?',
                answer: 'Tak. Obraz zawiera narzędzia do przenoszenia instalacji między SQLite a PostgreSQL oraz mediów między magazynem lokalnym a zgodnym z S3. Zatrzymaj serwery i postępuj zgodnie z przewodnikiem przenoszenia: sama zmiana ustawienia nie przenosi istniejących danych.',
            },
            {
                question: 'Co zrobić, jeśli coś przestanie działać?',
                answer: 'Jeśli administrujesz Postdot, otwórz Diagnostics w Studio, aby sprawdzić bazę danych, magazyn, pocztę, dostawcę logowania i platformy oraz zobaczyć, co ostatnio się nie udało. Do zgłoszenia błędu możesz dołączyć raport bez sekretów ani treści. Aby zbierać ślady i dzienniki, wyraź zgodę na wysyłanie ich do swojego kolektora OpenTelemetry.',
            },
            {
                question: 'Jak zaktualizować i wykonać kopię zapasową instalacji?',
                answer: 'Przed aktualizacją przeczytaj informacje o wydaniu. Wykonaj kopię zapasową bazy danych, mediów i sekretów wdrożenia. Przewodniki instalacji i obsługi opisują kroki dla każdej konfiguracji magazynu.',
            },
        ],
    },
    closing: {
        heading: 'Uruchom Postdot na własnym serwerze.',
        text: 'Jeden obraz Docker z SQLite lub PostgreSQL i mediami w wolumenie, który tworzysz kopie. CLI, API i MCP są gotowe dla Twoich agentów.',
        agentLabel: 'Albo zleć to swojemu agentowi',
        copy: 'Kopiuj',
        copied: 'Skopiowano',
    },
}

export default copy
