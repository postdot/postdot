import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Planowanie i współpraca', 'Połączenia i automatyzacja', 'Własność i działanie'],
    dimensions: {
        organization: 'Projekty i obszary robocze',
        sharing: 'Udostępnianie miejsca docelowego',
        manual: 'Miejsca docelowe ręczne',
        people: 'Użytkownicy i uprawnienia',
        review: 'Przegląd i zatwierdzanie',
        editor: 'Edytor obrazów',
        apps: 'Aplikacja na telefon',
        networks: 'Sieci i formaty',
        languages: 'Języki interfejsu',
        agents: 'Agenci i API',
        n8n: 'Integracja z n8n',
        insights: 'Analityka i zaangażowanie',
        model: 'Model oprogramowania i handlowy',
        hosting: 'Wdrażanie',
    },
    postdotTexts: {
        organization:
            'Obszary robocze zawierające projekty, grupy i dostęp ograniczony do projektu.',
        sharing:
            'Jeden kanał i połączenie ponownie użyte między projektami, ze wspólną kadencją i zajętymi terminami.',
        manual: 'Przygotuj, zaplanuj i zapisz publikacje, które dostarczasz samodzielnie.',
        people: 'Właściciel, administrator lub członek obszaru; właściciel, redaktor lub widz projektu; grupy i zaproszenia.',
        review: 'Zatwierdzenie, które wstrzymuje publikację do decyzji uprawnionego członka, oraz wygasające linki przeglądu dla klientów bez konta.',
        editor: 'Edytor z warstwami, zapisanymi projektami graficznymi, szablonami i narzędziami do rysowania, dostępny też dla agentów przez API, CLI i MCP.',
        apps: 'Aplikacja na Androida, która łączy się z Twoją instalacją, dostarczana jako plik APK z każdym wydaniem; nie ma jej jeszcze w sklepach.',
        networks:
            '26 wbudowanych sieci, od Bluesky, Mastodon i X po blogi, fora, kanały RSS i czaty, plus ręczne i własne miejsca HTTP; formaty różnią się według dostawcy.',
        languages:
            '21 języków interfejsu w Studio, w tym arabski, perski i urdu w układach od prawej do lewej.',
        agents: 'CLI, API HTTP, MCP i skille agentów, plus asystent w Studio korzystający z podłączonego modelu.',
        n8n: 'Węzeł społeczności dla self-hosted n8n: listowanie projektów i kanałów, tworzenie szkiców tekstowych i odczyt publikacji.',
        insights:
            'Historia dostarczania dla każdej publikacji, zapisane zaangażowanie i skrzynka komentarzy tam, gdzie platforma je udostępnia, m.in. Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram i DEV.to.',
        model: 'Aplikacja AGPL-3.0-only, bez płatnej edycji funkcji ani licencji per miejsce.',
        hosting:
            'Jedna usługa aplikacyjna. SQLite lub PostgreSQL; media lokalne lub zgodne z S3, wybierane niezależnie. W przypadku SQLite kopie zapasowe tworzy się i przywraca w Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Planowanie osobnych projektów wokół tych samych miejsc docelowych',
            summary:
                'Porównaj dostęp do projektów, ponowne użycie kanałów, publikację ręczną, raporty i automatyzację między dwoma harmonogramami open source.',
            postdotFit: [
                'Użyj ponownie jednego miejsca docelowego w kilku projektach bez duplikowania jego połączenia.',
                'Planuj wysyłki ręczne obok publikacji automatycznych.',
                'Wstrzymuj publikację do czasu jej zatwierdzenia i uruchamiaj całość w jednym kontenerze.',
            ],
            otherFit: [
                'Publikuj w miejscach, do których Postdot nie dociera, takich jak Google Business Profile, Twitch, Tumblr i VK.',
                'Śledź analitykę na poziomie konta w większej liczbie sieci.',
                'Wybierz zarządzaną usługę Cloud zamiast obsługiwać instalację.',
            ],
            values: {
                organization: ['Organizacje z kanałami zorganizowanymi w grupy klientów.'],
                sharing: ['Każdy kanał należy do co najwyżej jednej grupy klientów.'],
                manual: ['Niepotwierdzone.'],
                people: [
                    'Role User, Admin i Super Admin. Instalacje self-hosted obejmują członków zespołu.',
                ],
                review: [
                    'Publiczne linki podglądu z komentarzami. Planowanie pozostaje osobną czynnością; zatwierdzenie nie jest stanem blokującym.',
                ],
                editor: [
                    'Wbudowany edytor graficzny; instalacje na własnym serwerze wymagają własnego klucza Polotno.',
                ],
                apps: ['Niepotwierdzone.'],
                networks: [
                    'Dokumentuje ponad 30 miejsc docelowych, w tym Google Business Profile, Twitch, Kick, Tumblr i VK.',
                ],
                languages: [
                    'Angielski, francuski, hiszpański, niemiecki i dodatkowe języki w aktywnej konfiguracji locale.',
                ],
                agents: ['CLI, API REST i MCP, z przewodnikami konfiguracji agentów.'],
                n8n: ['Węzeł społeczności do planowania postów z przepływów n8n.'],
                insights: [
                    'Analityka na poziomie konta i postu dla obsługiwanych sieci i typów kont.',
                ],
                model: ['Aplikacja AGPL self-hosted i płatne plany Cloud.'],
                hosting: [
                    'Self-hosting wymaga PostgreSQL, Redis i Temporal, z co najmniej 2 GB pamięci i zalecanymi 8 GB; dostępny jest też Cloud.',
                ],
            },
        },
        mixpost: {
            angle: 'Obszary robocze, języki i integracje w darmowej aplikacji',
            summary:
                'Zobacz, które możliwości należą do Mixpost Lite, które wymagają Pro, i jak Postdot traktuje zespoły, dostawców i integracje.',
            postdotFit: [
                'Używaj wszystkich 26 udokumentowanych połączeń dostawców w tej samej darmowej aplikacji.',
                'Trzymaj projekty, udostępnione miejsca docelowe i kanały ręczne razem.',
                'Używaj Studio w 21 językach i dostępu CLI, API i MCP bez kupowania edycji funkcji.',
            ],
            otherFit: [
                'Używaj wieloetapowych łańcuchów zatwierdzania Pro i jego zaawansowanych raportów.',
                'Publikuj w Google Business Profile, do którego Postdot nie dociera.',
                'Wybierz wsparcie komercyjne, usługę Cloud lub funkcje Enterprise SaaS.',
            ],
            values: {
                organization: [
                    'Podstawowy zestaw planowania i zarządzania mediami.',
                    'Obszary robocze wielodostępne dla klientów i marek.',
                ],
                sharing: [
                    'Niepotwierdzone.',
                    'Izolowane obszary robocze; ponowne użycie kanałów między projektami niepotwierdzone.',
                ],
                manual: ['Niepotwierdzone.', 'Niepotwierdzone.'],
                people: [
                    'Strona cenowa pozycjonuje współpracę zespołową w Pro.',
                    'Użytkownicy obszaru roboczego, role i uprawnienia zatwierdzania.',
                ],
                review: [
                    'Przepływ zatwierdzania wymieniony w Pro.',
                    'Przepływy zatwierdzania z komentarzami przeglądowymi i historią aktywności.',
                ],
                editor: ['Niepotwierdzone.', 'Niepotwierdzone.'],
                apps: ['Niepotwierdzone.', 'Niepotwierdzone.'],
                networks: [
                    'Strony Facebook, X, Mastodon, Bluesky i Pixelfed.',
                    'Dwanaście sieci, dodając Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest i Google Business Profile.',
                ],
                languages: [
                    'Wielojęzyczny interfejs wymieniony w Pro.',
                    'Wiele języków interfejsu, w tym angielski, francuski, hiszpański i niemiecki; preferencja per użytkownik.',
                ],
                agents: [
                    'Przewodnik agentów wyraźnie wyklucza dostęp agentów z Lite.',
                    'MCP, CLI i API REST w self-hosted Pro.',
                ],
                n8n: ['Niepotwierdzone.', 'Dokumentacja API zawiera węzeł społeczności n8n.'],
                insights: [
                    'Podstawowa analityka.',
                    'Zaawansowana analityka i skrzynka zaangażowania.',
                ],
                model: [
                    'Darmowe publiczne repozytorium, na licencji AGPL-3.0 od wersji 3.',
                    'Komercyjna licencja jednorazowa za $299; rok aktualizacji i trwałe używanie kupionej wersji.',
                ],
                hosting: [
                    'Self-hosted: Docker, instalacja PHP lub istniejąca aplikacja Laravel.',
                    'Komercyjna aplikacja self-hosted; dostępna osobna oferta Cloud.',
                ],
            },
        },
        postfast: {
            angle: 'Własny obszar publikacji albo usługa zarządzana',
            summary:
                'Porównaj organizację projektów, zatwierdzanie zespołowe, dostęp agentów, n8n i limity kont z produktem hostowanym na postfa.st.',
            postdotFit: [
                'Obsługuj aplikację i wybierz sposób przechowywania jej danych i mediów.',
                'Używaj ponownie kanałów między projektami i uwzględnij miejsca ręczne w planie.',
                'Dodawaj konta, osoby i projekty bez planu, który je zlicza.',
            ],
            otherFit: [
                'Zacznij od usługi zarządzanej i wstępnie skonfigurowanych połączeń platform.',
                'Wymagaj stanu Zatwierdzony przed publikacją, z regulowanymi uprawnieniami zespołu.',
                'Używaj zweryfikowanego węzła n8n z operacjami postowania, mediów i analityki.',
            ],
            values: {
                organization: [
                    'Izolowane obszary robocze dla kont, kalendarzy, treści i członków.',
                ],
                sharing: ['Każdy obszar roboczy ma własne konta i treści.'],
                manual: ['Niepotwierdzone.'],
                people: [
                    'Role Admin, Editor i Client z uprawnieniami per użytkownik; zaproszeni recenzenci zajmują miejsca użytkowników w obszarze.',
                ],
                review: [
                    'Publikowane są tylko posty w stanie Zatwierdzony. Bramka dotyczy postów tworzonych przez ludzi lub integracje.',
                ],
                editor: ['Importuje projekty z Canva; wbudowany edytor nie został potwierdzony.'],
                apps: ['Natywne aplikacje na iOS i Androida.'],
                networks: [
                    'Reklamuje 11 sieci, w tym YouTube, TikTok, Pinterest, Threads i Google Business Profile.',
                ],
                languages: ['Niepotwierdzone.'],
                agents: ['API REST, MCP i hostowane łączniki klientów AI.'],
                n8n: [
                    'Zweryfikowany węzeł dla n8n Cloud i self-hosted n8n, w tym posty, analityka i adresy URL przesyłania multimediów.',
                ],
                insights: ['Analityka i Social Inbox; zakres zależy od planu i platformy.'],
                model: [
                    'Hostowane plany subskrypcyjne z przydziałami kont, obszarów, użytkowników i kolejek.',
                ],
                hosting: [
                    'Zarządzana usługa PostFast; operator nie wdraża aplikacji publikacyjnej.',
                ],
            },
        },
    },
}

export default texts
