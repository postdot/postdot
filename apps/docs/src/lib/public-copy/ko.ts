import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: '블로그',
                description: '측정 결과, 발행 워크플로, Postdot의 선택에 관한 글입니다.',
            },
            alternatives: {
                title: '대안',
                description:
                    '워크플로, 팀, 연동, 소유권을 기준으로 소셜 미디어 발행 도구를 비교합니다.',
                indexTitle: '소셜 미디어 발행 대안',
                indexDescription:
                    '프로젝트, 공유 채널, 팀, 언어, 자동화, 플랫폼, 소유권을 기준으로 Postdot과 Postiz, Mixpost, PostFast를 비교합니다.',
            },
            features: {
                title: 'Postdot으로 발행하기',
                description:
                    '수동 채널부터 에이전트 워크플로까지 발행을 위한 하나의 워크스페이스입니다.',
            },
        },
        rssFeed: 'RSS 피드',
        readArticle: '글 읽기',
        readMore: '자세히 보기',
        home: '홈',
        breadcrumb: '브레드크럼',
        byAuthor: name => `By ${name}`,
        reviewed: '검토일: ',
        readAsMarkdown: 'Markdown으로 읽기',
        onThisPage: '이 페이지에서',
        onThisPageLabel: '이 페이지에서',
        installPostdot: 'Postdot 설치하기',
        comparisonTableLabel: '비교표',
        jumpsLabel: '비교 섹션',
        whichToolFits: '어떤 도구가 맞나요?',
        atAGlance: '한눈에 보기',
    },
    alternativesIndex: {
        intro: '계획 수립, 게시 대상 공유, 인력 관리, 도구 연결 등 실제 작업을 기준으로 Postdot과 Postiz, Mixpost, PostFast를 비교합니다.',
        vsTitle: name => `Postdot vs ${name}`,
        compareCta: name => `Compare Postdot and ${name}`,
        methodHeading: '같은 질문, 다른 결정',
        methodFirst:
            '모든 비교는 프로젝트와 팀, 공유 채널과 수동 채널, 플랫폼 지원, 언어, 자동화, 소유권, 운영을 다룹니다. 그런 다음 그 차이가 실제 작업에 어떤 변화를 주는지 분석합니다.',
        methodSecond:
            'Postdot은 워크스페이스, 프로젝트, 재사용 가능한 채널을 하나의 발행 계획으로 모읍니다. 협업자는 영어, 프랑스어, 스페인어, 독일어로 작업하고 에이전트나 n8n으로 초안을 준비하며 자동 발행과 수동 발행을 함께 마무리할 수 있습니다.',
        methodTryBefore: '워크플로를 사용해 보려면 ',
        methodGuideLink: '첫 발행 가이드',
        methodTryMiddle: '를 읽거나, ',
        methodFeaturesLink: 'Postdot으로 발행하기 살펴보기',
        methodTryAfter: '를 확인하세요.',
    },
    comparison: {
        workflowFitHeading: '워크플로에 어떤 도구가 맞나요?',
        choosePostdot: 'Postdot을 선택하세요: ',
        chooseFor: name => `Choose ${name} for`,
        tryHeading: '내 컴퓨터에서 Postdot 사용해 보기',
        tryBody:
            '게시물과 미디어가 볼륨 하나에 담긴 Docker 컨테이너 하나입니다. 몇 개 명령으로 설치하고 수동 채널을 추가한 뒤 어떤 계정도 연결하기 전에 다음 게시물을 계획해 보세요.',
        tryInstall: 'Postdot 설치하기',
        tryNetworks: '지원 네트워크',
        tryAlt: '네 개 채널로 준비된 게시물 하나와 각 채널 미리보기를 보여 주는 Postdot Studio',
        compareHeading: '워크플로 비교하기',
        caption: '문서화된 기능과 에디션. 각 셀에서 출처로 연결됩니다.',
        scrollHint: '에디션을 비교하려면 표를 가로로 스크롤하세요.',
        capability: '기능',
        source: '출처',
        sourceAria: (column, dimension) => `Source: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot and ${name}: capabilities by edition`,
        matrixAria: name => `${name} capability comparison`,
        readingNote:
            '좁은 화면에서는 표를 스크롤해 열을 비교하세요. "확인되지 않음"은 검토한 문서에서 확인하지 못한 기능을 나타냅니다.',
    },
    legalPage: {
        lastUpdated: '마지막 업데이트',
    },
    legal: {
        title: '법적 고지',
        description: 'Postdot 웹사이트의 발행자와 호스팅 정보입니다.',
        updated: 'October 23, 2026',
        publisherHeading: '발행자',
        publisherBefore: '웹사이트 postdot.app은 ',
        publisherAfter: '님이 발행하며 발행 책임자이기도 합니다. 연락처: ',
        hostingHeading: '호스팅',
        softwareHeading: '소프트웨어 및 콘텐츠',
        softwareBefore: 'Postdot은 AGPL-3.0-only 라이선스의 오픈 소스입니다. 소스 코드는 ',
        softwareAfter:
            '에서 확인할 수 있습니다. 서드파티 라이선스와 고지는 저장소에 보관되어 있습니다. 달리 명시하지 않는 한 이 웹사이트의 이름, 로고, 텍스트는 해당 라이선스 대상이 아닙니다.',
        personalHeading: '개인 데이터',
        personalBefore: '자세한 내용은 ',
        personalLink: '개인정보 처리방침',
        personalAfter: '에서 웹사이트가 수집하는 내용과 제어 방법을 확인하세요.',
    },
    privacy: {
        title: '개인정보 처리방침',
        description: 'Postdot 웹사이트가 수집하는 내용, 이유, 제어 방법입니다.',
        updated: 'October 23, 2026',
        introFirst:
            '이 정책은 postdot.app의 Postdot 웹사이트와 문서를 대상으로 합니다. 자체 호스팅 설치는 관리자가 오류 보고를 활성화하고 추적기를 선택한 경우에만 브라우저 오류 보고를 보냅니다.',
        introBefore: '소프트웨어에 대해서는 ',
        introLinkFirst: '애플리케이션 데이터 및 개인정보',
        introMiddle: '와 ',
        introLinkSecond: '애플리케이션 데이터 삭제',
        introAfter: '. 설치 운영자는 자체 정책을 제공하고 데이터 관련 요청을 처리합니다.',
        responsibleHeading: '책임자',
        responsibleAfter: '은(는) 사이트를 발행하고 여기에 설명된 데이터를 책임집니다. 연락처: ',
        audienceHeading: '방문자 측정',
        audienceBefore: '사이트는 방문을 ',
        audienceAfter:
            '로 측정합니다. 이 측정은 쿠키를 설정하지 않고 다른 사이트에서 추적하지 않으며 사용자를 지목하는 식별자를 보관하지 않습니다. 브라우저의 Do Not Track 설정을 존중합니다. 어떤 페이지를 읽는지 아는 데만 사용됩니다.',
        errorHeading: '브라우저 오류 보고',
        errorBefore:
            '사이트는 발행자가 운영하는 추적기로 제한된 브라우저 오류 보고를 보냅니다. Do Not Track을 존중합니다. ',
        errorLink: '오류 보고서에 포함되는 내용',
        errorAfter: '을 확인하세요.',
        replayHeading: '세션 리플레이와 히트맵 (허용한 경우만)',
        replayFirst:
            '모두 수락하거나 쿠키 설정에서 Analytics를 켜면 같은 설치에서 약 15%의 세션이 다음 주 게시물을 준비해 주세요. 페이지 조회, 클릭, 스크롤, 마우스 움직임이 기록될 수 있습니다. 입력한 텍스트는 브라우저를 떠나기 전에 가려집니다. 기록은 헷갈리는 페이지를 찾는 데 사용되며 공유되지 않습니다. 거부하거나 답하지 않으면 아무것도 실행되지 않습니다.',
        replayBefore: '선택한 내용은 ',
        replayAfter: '라는 이름의 쿠키에 12개월간 저장됩니다. 언제든지 변경할 수 있습니다: ',
        feedbackHeading: '페이지 피드백',
        feedbackBody:
            '문서 페이지 끝에서 피드백을 보내면 GitHub App이 메시지와 평점을 Postdot 저장소의 GitHub 토론 댓글로 공개 게시합니다. 개인정보를 포함하지 마세요. GitHub는 자체 개인정보 정책에 따라 처리합니다. 페이지를 이미 평가했다는 사실을 브라우저 로컬 스토리지에 저장한 메모가 기억합니다.',
        hostingHeading: '호스팅',
        hostingBefore: '사이트는 ',
        hostingAfter:
            '에서 제공됩니다. 다른 호스트와 마찬가지로 페이지를 전달하고 서비스를 보호하기 위해 IP 주소 같은 기술 요청 데이터를 처리합니다.',
        rightsHeading: '내 권리',
        rightsBody:
            '위 연락 채널을 통해 본인에 관한 데이터에 대한 접근, 수정, 삭제를 요청하고 처리에 반대할 수 있습니다. 유럽 연합 회원이라면 데이터 보호 당국에 शिकायत할 수도 있습니다 (프랑스에서는 CNIL).',
    },
    consent: {
        intro: {
            title: '사이트 개선에 도움이 되시겠습니까?',
            body: '방문 횟수는 익명으로 항상 집계됩니다. 허락하시면 입력하신 내용을 숨긴 채 방문 샘플도 연구합니다.',
            privacyLink: '개인정보',
            allow: '허용',
            decline: '거부',
            choose: '선택',
        },
        settings: {
            title: '개인정보 보호',
            body: '이 사이트에서 실행할 수 있는 것을 선택하세요. 언제든지 변경할 수 있습니다.',
            privacyLink: '개인정보 처리방침',
            save: '선택 저장',
        },
        categories: {
            essential: {
                label: '필수',
                description: '사이트를 작동시키고 선택을 기억합니다.',
                details:
                    '이 선택을 postdot-consent라는 쿠키에 12개월 동안 저장하고, 테마와 페이지 평가를 브라우저에 저장합니다. 아무것도 기기 밖으로 나가지 않습니다.',
            },
            analytics: {
                label: '분석',
                description:
                    '독자가 사이트를 어떻게 이동하는지 파악하여 개선하는 데 도움을 줍니다.',
                details:
                    '자체 분석 서버에서 방문 샘플을 분석하며 입력한 모든 텍스트를 숨깁니다. 익명 방문 횟수는 동의나 쿠키가 필요 없으며 어느 경우든 계속 켜져 있습니다.',
            },
        },
    },
}

export default copy
