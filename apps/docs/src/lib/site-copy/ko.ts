import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: 자체 호스팅 소셜 미디어 스케줄러',
        description:
            '한 곳에서 채널별로 글을 작성하고 조정해 예약하는 오픈 소스 자체 호스팅 앱입니다. Docker 이미지 하나, SQLite 또는 PostgreSQL, 그리고 에이전트용 CLI, API, MCP를 제공합니다.',
    },
    header: {
        skipToContent: '본문으로 건너뛰기',
        primaryNavigation: '주요 탐색',
        home: 'Postdot 홈',
        menu: '메뉴',
        install: '설치하기',
        product: '제품',
        alternatives: '대안',
        blog: '블로그',
        documentation: '문서',
    },
    languageMenu: {
        label: '언어 선택하기',
    },
    footer: {
        home: 'Postdot 홈',
        documentationLinks: '문서 링크',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studio 둘러보기',
            forAgents: '에이전트용',
            questions: '질문',
            publishingWorkflows: '발행 워크플로',
            alternatives: '대안',
            blog: '블로그',
        },
        guides: {
            heading: '가이드',
            installation: '설치',
            apiAndCli: 'API 및 CLI',
            operations: '운영',
            stability: '안정성',
            help: '도움말 받기',
        },
        otherProjects: {
            heading: '다른 프로젝트',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Postdot 찾기',
        },
        onNetwork: label => `Postdot on ${label}`,
        bottom: {
            openSource: '오픈 소스',
            legalNotice: '법적 고지',
            privacy: '개인정보 처리방침',
            cookieSettings: '쿠키 설정',
        },
    },
    hero: {
        titleFirst: '소셜 발행.',
        titleSecond: '당신과 에이전트를 위해.',
        intro: '다음 글을 직접 작성하거나 에이전트에게 맡겨 보세요. 내용을 검토하고 각 게시 대상에 맞게 조정하며 배포되는 내용을 관리합니다.',
        primaryCta: 'Postdot 자체 호스팅하기',
        secondaryCta: '문서 살펴보기',
        releaseSuffix: 'Linux AMD64 및 ARM64용 Docker 이미지입니다.',
        releasePillAria: (version, released) =>
            `Postdot ${version} 릴리스 노트${released ? `, ${released} 출시` : ''}`,
        channelsAria: '지원되는 채널',
        channelsMore: '+20개 더',
        newIn: version => `v${version} 새로운 기능`,
    },
    steps: {
        heading: 'Postdot 시작하기.',
        items: [
            {
                title: '설치',
                summary: 'Docker 이미지 하나. 게시물과 미디어는 백업하는 볼륨에 남습니다.',
            },
            {
                title: '채널 연결',
                summary: '26개 기본 제공 네트워크에 수동 및 사용자 지정 HTTP 채널 추가.',
            },
            {
                title: '작성 및 예약',
                summary:
                    '채널별로 텍스트, 미디어, 시간을 조정한 다음 캘린더와 대기열을 확인하세요.',
            },
            {
                title: '에이전트가 초안 작성',
                summary: '에이전트에 범위가 지정된 키를 주어 검토할 초안을 준비하게 하세요.',
            },
        ],
    },
    agent: {
        heading: '에이전트를 데려오세요.',
        description: '에이전트를 연결하고 초안을 작성할 수 있는 프로젝트를 선택하세요.',
        linkLabel: '에이전트 연결',
        logosAria: '연결할 수 있는 에이전트',
        more: '외',
        ask: '조석표 기사로 금요일 게시물 초안을 써 줘.',
        answer: '완료했습니다. 초안이 검토를 기다리고 있습니다.',
    },
    product: {
        ariaLabel: 'Postdot Studio의 세 가지 화면 살펴보기',
        exampleSuffix: ', 예제 프로젝트 사용',
        darkExampleSuffix: ', 다크 모드, 예제 프로젝트 사용',
        tabs: {
            label: 'Studio 보기',
            compose: '작성',
            queue: '대기열',
            calendar: '캘린더',
        },
        views: {
            compose: {
                label: '다음 발행을 준비하세요.',
                description: '게시물 하나를 준비하세요. 각 게시 대상에 맞게 조정하세요.',
                alt: '게시 대상 미리보기와 함께 게시물을 작성하는 Postdot Studio',
            },
            queue: {
                label: '무엇이 나갈지 확인하세요.',
                description: '준비되었거나 예약되었거나 주의가 필요한 항목을 확인하세요.',
                alt: '게시 대상 상태와 예약 시간이 보이는 Postdot 발행 큐',
            },
            calendar: {
                label: '다음을 위한 자리를 마련하세요.',
                description: '앞으로 일주일 동안의 발행을 확인하세요.',
                alt: '발행 일정이 보이는 Postdot 발행 달력',
            },
        },
    },
    usage: {
        heading: '도구를 연결하세요.',
        intro: 'CLI, API, MCP 또는 n8n으로 Studio와 같은 발행을 작업하세요.',
        available: '사용 가능',
        future: '예정',
        studio: {
            description: '브라우저에서 작성하고 검토하고 예약하세요.',
            indexLabel: '직접 해보는 분들을 위해.',
            alt: 'X 미리보기와 함께 게시물을 작성하는 Postdot Studio',
        },
        mcp: {
            description: '설치에 에이전트를 연결하세요.',
            prompt: '다음 주 게시물을 준비해 주세요.',
        },
        n8n: {
            description: '워크플로에서 초안을 만드세요.',
            medium: '워크플로 연동',
        },
        cli: {
            description: '스크립트와 에이전트에서 발행을 관리하세요.',
            terminalTitle: 'postdot: 터미널',
            replayLabel: '터미널 애니메이션 다시 보기',
            terminalAria: 'CLI 도움말의 일부를 보여 주는 예시 터미널',
            readyAria: 'CLI 도움말의 일부를 보여 주는 예시 터미널',
            inputLabel: 'CLI 도움말의 일부를 보여 주는 예시 터미널',
        },
        skills: {
            title: '에이전트 스킬',
            description: '설치와 발행 지침을 설치하세요.',
            review: '검토',
            schedule: '예약',
            publishFirst: '발행',
            publishSecond: 'Postdot와 함께.',
        },
        mobile: {
            title: '모바일',
            description: '워크스페이스를 함께 가져가세요.',
        },
        note: {
            mobilePlanned: '모바일 클라이언트는 예정되어 있습니다.',
        },
    },
    capabilities: {
        heading: '모든 프로젝트를 위한 공간.',
        intro: '콘텐츠, 미디어, 협업자 각각에게 자리가 있습니다.',
        projects: {
            titleFirst: '프로젝트를 분리하세요.',
            titleSecond: '사람들을 함께 모으세요.',
            text: '워크스페이스가 사람과 프로젝트를 그룹화합니다. 각 프로젝트는 자체 게시물, 채널, 미디어를 유지하며 접근 권한은 직접 제어합니다.',
        },
        media: {
            titleFirst: '내 미디어.',
            titleSecond: '다음 게시물을 준비하세요.',
            text: '이미지와 동영상을 라이브러리에 보관하세요. 로컬 스토리지를 사용하거나 S3 호환 버킷을 연결하세요.',
        },
        channels: {
            titleFirst: '내장 채널.',
            titleSecond: '맞춤 옵션도 함께.',
            caption: '연결됨, 수동 또는 맞춤.',
        },
        expression: {
            title: '나답게 꾸미세요.',
            yourWords: '내 말로,',
            yourWay: '내 방식으로.',
            caption: '텍스트, 이모지, 미디어. 도구가 네트워크에 맞게 조정됩니다.',
        },
        languages: {
            ariaLabel:
                '21개 언어로 제공됩니다. 아랍어, 페르시아어, 우르두어는 오른쪽에서 왼쪽으로 씁니다',
            caption: '21개 언어. 아랍어, 페르시아어, 우르두어는 오른쪽에서 왼쪽으로 씁니다.',
        },
    },
    faq: {
        heading: '자주 묻는 질문.',
        items: [
            {
                question: '어떤 게시 대상을 연결할 수 있나요?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr, Micropub에 수동 및 맞춤 HTTP 게시 대상을 더한 목록입니다. 지원 콘텐츠와 계정 요건은 연결 가이드를 확인하세요.',
            },
            {
                question: '네트워크마다 개발자 계정이 필요한가요?',
                answer: '일부 플랫폼은 자체 개발자 애플리케이션이나 API 자격 증명을 요구합니다. 접근 규칙과 요금은 설치 환경에 적용됩니다. 연결 가이드에서 네트워크별 설정을 설명합니다.',
            },
            {
                question: '네트워크마다 다른 콘텐츠를 사용할 수 있나요?',
                answer: '네. 각 채널에 자체 텍스트, 미디어, 일정을 지정할 수 있습니다. 채널 버전을 원본 게시물이나 이미 발행한 버전과 독립적으로 조정할 수 있습니다.',
            },
            {
                question: '에이전트 없이 Postdot을 사용할 수 있나요?',
                answer: '네. Studio에서 게시물을 작성하고 검토하고 예약하세요. 초안 작성이 필요하면 관리자에게 호스팅 모델이나 로컬 모델로 Assistant를 활성화해 달라고 요청하세요. MCP, CLI, API로 자체 에이전트를 연결할 수도 있습니다.',
            },
            {
                question: '에이전트가 만든 초안은 자동으로 발행되나요?',
                answer: '예약되지 않은 초안은 검토를 위해 큐에 남아 있습니다. 예약과 전달에는 별도 작업과 권한이 필요합니다. 초안 전용 API 키를 사용하면 에이전트가 발행 권한 없이 콘텐츠를 준비할 수 있습니다.',
            },
            {
                question: '사람들은 어떻게 로그인하나요?',
                answer: '비밀번호로 로그인하며, 2단계 인증을 켜면 인증 앱 코드를 함께 사용하거나 패스키를 사용할 수 있습니다. 관리자는 모든 사용자에게 2단계 인증을 요구하고 배포를 수정하지 않고도 Studio에서 Authentik이나 Keycloak 같은 자체 ID 제공자를 연결할 수 있습니다. 사람들은 초대로 참여하며, 관리자가 SSO로 자동 계정을 활성화한 경우에만 자동 가입이 가능합니다.',
            },
            {
                question: '나중에 데이터베이스나 미디어 스토리지를 변경할 수 있나요?',
                answer: '네. 이미지에는 SQLite와 PostgreSQL 간 설치 이전 도구와 로컬 및 S3 호환 스토리지 간 미디어 이전 도구가 포함되어 있습니다. 서버를 중지하고 이전 가이드를 따르세요. 설정만 변경해서는 기존 데이터가 이동하지 않습니다.',
            },
            {
                question: '작동이 멈추면 어떻게 하나요?',
                answer: 'Postdot을 관리한다면 Studio의 진단을 열어 데이터베이스, 스토리지, 이메일, 로그인 제공자, 플랫폼을 확인하고 최근 실패 내용을 살펴보세요. 비밀 정보나 콘텐츠 없는 보고서를 버그 보고서에 첨부할 수 있습니다. 추적과 로그를 수집하려면 OpenTelemetry 컬렉터로 보내도록 선택하세요.',
            },
            {
                question: '설치를 어떻게 업데이트하고 백업하나요?',
                answer: '업데이트 전에 릴리스 노트를 읽으세요. 데이터베이스, 미디어, 배포 비밀 정보를 백업하세요. 설치 및 운영 가이드에서 스토리지 구성별 단계를 다룹니다.',
            },
        ],
    },
    closing: {
        heading: '내 서버에서 Postdot를 실행하세요.',
        text: 'Docker 이미지 하나로 SQLite 또는 PostgreSQL을 사용하고 백업하는 볼륨에 미디어를 보관합니다. CLI, API, MCP는 에이전트를 위해 준비되어 있습니다.',
        agentLabel: '또는 에이전트에게 맡기세요',
        copy: '복사',
        copied: '복사됨',
    },
}

export default copy
