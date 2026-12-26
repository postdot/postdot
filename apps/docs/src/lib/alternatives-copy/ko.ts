import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['기획과 협업', '연결과 자동화', '소유권과 운영'],
    dimensions: {
        organization: '프로젝트와 워크스페이스',
        sharing: '게시 대상 공유하기',
        manual: '수동 게시 대상',
        people: '사용자와 권한',
        review: '검토와 승인',
        editor: '이미지 편집기',
        apps: '휴대폰 앱',
        networks: '네트워크와 형식',
        languages: '인터페이스 언어',
        agents: '에이전트와 API',
        n8n: 'n8n 연동',
        insights: '분석과 참여',
        model: '소프트웨어 및 상업 모델',
        hosting: '배포',
    },
    postdotTexts: {
        organization: '프로젝트, 그룹, 프로젝트 범위 접근을 포함하는 워크스페이스입니다.',
        sharing:
            '채널과 연결을 여러 프로젝트에서 재사용하며 공유 케이던스와 점유 시간을 함께 사용합니다.',
        manual: '직접 전달하는 발행을 준비하고 예약하고 기록하세요.',
        people: '워크스페이스 소유자, 관리자 또는 멤버; 프로젝트 소유자, 편집자 또는 조회자; 그룹과 초대입니다.',
        review: '권한이 있는 멤버가 결정할 때까지 발행을 보류하는 승인과, 계정이 없는 고객을 위한 만료되는 검토 링크입니다.',
        editor: '레이어, 저장된 디자인, 템플릿, 그리기 도구를 갖춘 편집기로, 에이전트도 API, CLI, MCP를 통해 사용할 수 있습니다.',
        apps: '내 설치에 연결되는 Android 앱으로, 릴리스마다 APK로 제공됩니다. 아직 앱 스토어에는 없습니다.',
        networks:
            'Bluesky, Mastodon, X부터 블로그, 포럼, 피드, 채팅까지 26개 내장 네트워크에 더해 수동 및 맞춤 HTTP 게시 대상을 지원합니다. 형식은 제공자마다 다릅니다.',
        languages:
            'Studio는 21개 인터페이스 언어를 지원합니다. 아랍어, 페르시아어, 우르두어는 오른쪽에서 왼쪽으로 씁니다.',
        agents: 'CLI, HTTP API, MCP, 에이전트 스킬에 더해 연결한 모델을 사용하는 Studio 내 어시스턴트를 제공합니다.',
        n8n: '자체 호스팅 n8n용 커뮤니티 노드: 프로젝트와 채널 목록, 텍스트 초안 생성, 발행 조회입니다.',
        insights:
            '모든 발행의 전달 기록, 저장된 참여 지표, 플랫폼이 공유하는 경우 댓글 인박스(Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram, DEV.to 등)를 제공합니다.',
        model: '유료 기능 에디션이나 좌석 라이선스가 없는 AGPL-3.0-only 애플리케이션입니다.',
        hosting:
            '애플리케이션 서비스 하나입니다. SQLite 또는 PostgreSQL; 로컬 또는 S3 호환 미디어를 독립적으로 선택합니다. SQLite를 쓰면 백업은 Studio에서 만들고 복원합니다.',
    },
    alternatives: {
        postiz: {
            angle: '같은 게시 대상을 중심으로 분리된 프로젝트를 계획하세요',
            summary:
                '프로젝트 접근, 채널 재사용, 수동 발행, 보고, 자동화를 두 오픈 소스 스케줄러 간에 비교합니다.',
            postdotFit: [
                '연결을 복제하지 않고 하나의 게시 대상을 여러 프로젝트에서 재사용하세요.',
                '자동 발행과 함께 수동 제출을 계획하세요.',
                '누군가 승인할 때까지 발행을 보류하고, 이 모든 것을 컨테이너 하나에서 실행하세요.',
            ],
            otherFit: [
                'Google Business Profile, Twitch, Tumblr, VK 등 Postdot이 연결하지 않는 게시 대상에 발행하세요.',
                '더 많은 네트워크에서 계정 수준 분석을 추적하세요.',
                '설치를 운영하지 않고 관리형 Cloud 서비스를 선택하세요.',
            ],
            values: {
                organization: ['채널이 고객 그룹으로 조직된 조직입니다.'],
                sharing: ['각 채널은 최대 하나의 고객 그룹에 속합니다.'],
                manual: ['확인되지 않았습니다.'],
                people: [
                    'User, Admin, Super Admin 역할입니다. 자체 호스팅 설치에는 팀 멤버가 포함됩니다.',
                ],
                review: [
                    '댓글 기능이 있는 공개 미리보기 링크입니다. 예약은 별도 작업으로 남으며 승인은 차단 상태가 아닙니다.',
                ],
                editor: ['내장 디자인 편집기. 셀프 호스팅 설치에는 자체 Polotno 키가 필요합니다.'],
                apps: ['확인되지 않았습니다.'],
                networks: [
                    'Google Business Profile, Twitch, Kick, Tumblr, VK를 포함해 30개 이상의 게시 대상을 문서화합니다.',
                ],
                languages: [
                    '활성 로캘 구성에서 영어, 프랑스어, 스페인어, 독일어와 추가 언어를 지원합니다.',
                ],
                agents: ['CLI, REST API, MCP와 에이전트 설정 가이드입니다.'],
                n8n: ['n8n 워크플로에서 게시물을 예약하는 커뮤니티 노드입니다.'],
                insights: ['지원 네트워크와 계정 유형에 대한 계정 수준 및 게시물별 분석입니다.'],
                model: ['AGPL 자체 호스팅 애플리케이션과 유료 Cloud 요금제입니다.'],
                hosting: [
                    '자체 호스팅에는 PostgreSQL, Redis, Temporal이 필요하며 최소 2 GB 메모리, 권장 8 GB 메모리가 필요합니다. Cloud도 제공합니다.',
                ],
            },
        },
        mixpost: {
            angle: '무료 애플리케이션의 워크스페이스, 언어, 연동',
            summary:
                '어떤 기능이 Mixpost Lite에 속하고 어떤 기능이 Pro가 필요한지, Postdot이 팀, 제공자, 연동을 어떻게 처리하는지 확인하세요.',
            postdotFit: [
                '문서화된 26개 제공자 연결을 같은 무료 애플리케이션에서 모두 사용하세요.',
                '프로젝트, 공유 게시 대상, 수동 채널을 하나로 유지하세요.',
                '유료 기능 에디션을 사지 않고 21개 언어로 Studio와 CLI, API, MCP 접근을 사용하세요.',
            ],
            otherFit: [
                'Pro의 다단계 승인 체인과 고급 보고를 사용하세요.',
                'Postdot이 연결하지 않는 Google Business Profile에 발행하세요.',
                '상업 지원, Cloud 서비스, Enterprise SaaS 기능 중 하나를 선택하세요.',
            ],
            values: {
                organization: [
                    '필수 예약 및 미디어 관리 기능입니다.',
                    '고객과 브랜드를 위한 멀티테넌트 워크스페이스입니다.',
                ],
                sharing: [
                    '확인되지 않았습니다.',
                    '격리된 워크스페이스; 프로젝트 간 채널 재사용은 확인되지 않았습니다.',
                ],
                manual: ['확인되지 않았습니다.', '확인되지 않았습니다.'],
                people: [
                    '요금제 페이지에서는 팀 협업을 Pro에 배치합니다.',
                    '워크스페이스 사용자, 역할, 승인 권한입니다.',
                ],
                review: [
                    '승인 흐름은 Pro에 나열되어 있습니다.',
                    '검토 댓글과 활동 기록이 있는 승인 워크플로입니다.',
                ],
                editor: ['확인되지 않았습니다.', '확인되지 않았습니다.'],
                apps: ['확인되지 않았습니다.', '확인되지 않았습니다.'],
                networks: [
                    'Facebook 페이지, X, Mastodon, Bluesky, Pixelfed입니다.',
                    'Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest, Google Business Profile을 더한 12개 네트워크입니다.',
                ],
                languages: [
                    '다국어 UI는 Pro에 나열되어 있습니다.',
                    '영어, 프랑스어, 스페인어, 독일어를 포함한 여러 인터페이스 언어를 지원하며 사용자별 설정을 제공합니다.',
                ],
                agents: [
                    '에이전트 가이드는 Lite의 에이전트 접근을 명시적으로 제외합니다.',
                    'MCP, CLI, REST API가 자체 호스팅 Pro에 포함됩니다.',
                ],
                n8n: ['확인되지 않았습니다.', 'API 문서에 n8n 커뮤니티 노드가 포함됩니다.'],
                insights: ['기본 분석입니다.', '고급 분석과 참여 인박스입니다.'],
                model: [
                    '무료 공개 저장소이며 버전 3부터 AGPL-3.0입니다.',
                    '$299 일회성 상업 라이선스; 1년 업데이트와 구매 버전의 지속적 사용을 포함합니다.',
                ],
                hosting: [
                    '자체 호스팅: Docker, PHP 설치 또는 기존 Laravel 애플리케이션입니다.',
                    '자체 호스팅 상업 애플리케이션; 별도 Cloud 제공도 있습니다.',
                ],
            },
        },
        postfast: {
            angle: '자체 발행 워크스페이스 또는 관리형 서비스',
            summary:
                'postfa.st의 호스팅 제품과 프로젝트 조직, 팀 승인, 에이전트 접근, n8n, 계정 제한을 비교합니다.',
            postdotFit: [
                '애플리케이션을 운영하고 데이터와 미디어 저장 방식을 선택하세요.',
                '프로젝트 간 채널을 재사용하고 계획에 수동 게시 대상을 포함하세요.',
                '개수를 세는 요금제 없이 계정, 사람, 프로젝트를 추가하세요.',
            ],
            otherFit: [
                '사전 구성된 플랫폼 연결이 있는 관리형 서비스로 시작하세요.',
                '발행 전에 승인됨 상태를 요구하고 팀 권한을 조정하세요.',
                '게시, 미디어, 분석 작업을 갖춘 검증된 n8n 노드를 사용하세요.',
            ],
            values: {
                organization: ['계정, 캘린더, 콘텐츠, 멤버를 위한 격리된 워크스페이스입니다.'],
                sharing: ['각 워크스페이스마다 자체 계정과 콘텐츠가 있습니다.'],
                manual: ['확인되지 않았습니다.'],
                people: [
                    '사용자별 권한이 있는 Admin, Editor, Client 역할입니다. 초대된 검토자는 워크스페이스 제한에 포함됩니다.',
                ],
                review: [
                    '승인된 게시물만 발행됩니다. 이 관문은 사람이나 연동이 만든 게시물에 적용됩니다.',
                ],
                editor: ['Canva 디자인을 가져옵니다. 내장 편집기는 확인되지 않았습니다.'],
                apps: ['iOS 및 Android 네이티브 앱.'],
                networks: [
                    'YouTube, TikTok, Pinterest, Threads, Google Business Profile을 포함해 11개 네트워크를 안내합니다.',
                ],
                languages: ['확인되지 않았습니다.'],
                agents: ['REST API, MCP, AI 클라이언트용 호스팅 커넥터입니다.'],
                n8n: [
                    '게시, 분석, 미디어 업로드 URL을 포함한 n8n Cloud 및 자체 호스팅 n8n용 검증 노드입니다.',
                ],
                insights: ['분석과 소셜 인박스입니다. 범위는 요금제와 플랫폼에 따라 다릅니다.'],
                model: ['계정, 워크스페이스, 사용자, 큐 할당량이 있는 호스팅 구독 요금제입니다.'],
                hosting: [
                    '관리형 PostFast 서비스입니다. 운영자는 발행 애플리케이션을 배포하지 않습니다.',
                ],
            },
        },
    },
}

export default texts
