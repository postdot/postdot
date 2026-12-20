import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Planowanie i współpraca', 'Połączenia i automatyzacja', 'Własność i działanie'],
    dimensions: {
        organization: 'Projekty i obszary robocze',
        sharing: 'Udostępnianie miejsca docelowego',
        manual: 'Miejsca docelowe ręczne',
        people: 'Użytkownicy i uprawnienia',
        review: 'Przegląd i zatwierdzanie',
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
        review: 'Przegląd szkiców w Studio, jawne planowanie i publikacja kontrolowana uprawnieniami.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook i Instagram; formaty różnią się według dostawcy.',
        languages:
            '21 języków interfejsu w Studio, w tym arabski, perski i urdu w układach od prawej do lewej.',
        agents: 'CLI, API HTTP, MCP i instalowalne skille agentów.',
        n8n: 'Węzeł społeczności dla self-hosted n8n: listowanie projektów i kanałów, tworzenie szkiców tekstowych i odczyt publikacji.',
        insights:
            'Zapisane obserwacje dostawców dla Bluesky, Mastodon i DEV.to; rozmowy Bluesky i Mastodon.',
        model: 'Aplikacja AGPL-3.0-only, bez płatnej edycji funkcji ani licencji per miejsce.',
        hosting:
            'Jedna usługa aplikacyjna. SQLite lub PostgreSQL; media lokalne lub zgodne z S3, wybierane niezależnie.',
    },
    alternatives: {
        postiz: {
            angle: 'Planowanie osobnych projektów wokół tych samych miejsc docelowych',
            summary:
                'Porównaj dostęp do projektów, ponowne użycie kanałów, publikację ręczną, raporty i automatyzację między dwoma harmonogramami open source.',
            postdotFit: [
                'Użyj ponownie jednego miejsca docelowego w kilku projektach bez duplikowania jego połączenia.',
                'Planuj wysyłki ręczne obok publikacji automatycznych.',
                'Daj współpracownikom ograniczony dostęp i używaj Studio po angielsku, francusku, hiszpańsku, niemiecku lub włosku.',
            ],
            otherFit: [
                'Publikuj do szerszego katalogu sieci, w tym YouTube, TikTok i Pinterest.',
                'Używaj linków podglądu dla klientów i szerszej analityki konta.',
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
                networks: [
                    'Dokumentuje 34 miejsca docelowe, w tym wideo, sieci społecznościowe, społeczności i platformy publikacyjne.',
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
                    'Self-hosting używa PostgreSQL, Redis i Temporal; dostępny jest też Cloud.',
                ],
            },
        },
        mixpost: {
            angle: 'Obszary robocze, języki i integracje w darmowej aplikacji',
            summary:
                'Zobacz, które możliwości należą do Mixpost Lite, które wymagają Pro, i jak Postdot traktuje zespoły, dostawców i integracje.',
            postdotFit: [
                'Używaj wszystkich dziewięciu udokumentowanych połączeń dostawców w tej samej darmowej aplikacji.',
                'Trzymaj projekty, udostępnione miejsca docelowe i kanały ręczne razem.',
                'Używaj czterech języków Studio i dostępu CLI, API i MCP bez kupowania edycji funkcji.',
            ],
            otherFit: [
                'Używaj przepływów zatwierdzania Pro, skrzynki zaangażowania i zaawansowanych raportów.',
                'Pracuj z szerszym płatnym katalogiem dostawców i języków interfejsu.',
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
                networks: [
                    'Strony Facebook, X i Mastodon.',
                    'Szerszy katalog, w tym Instagram, LinkedIn, YouTube, TikTok i Pinterest.',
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
                    'Darmowe publiczne repozytorium Lite na licencji MIT.',
                    'Komercyjna licencja jednorazowa; rok aktualizacji i wieczne używanie kupionej wersji.',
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
                'Zarządzaj obszarami roboczymi, ludźmi i rolami projektowymi bez miejsc programowych ani poziomów kont.',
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
