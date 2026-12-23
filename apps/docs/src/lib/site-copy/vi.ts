import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: công cụ lên lịch mạng xã hội tự lưu trữ',
        description:
            'Viết, điều chỉnh và lên lịch bài đăng cho từng kênh trong một ứng dụng mã nguồn mở, tự lưu trữ. Một image Docker, SQLite hoặc PostgreSQL, cùng CLI, API và MCP cho agent.',
    },
    header: {
        skipToContent: 'Chuyển tới nội dung',
        primaryNavigation: 'Điều hướng chính',
        home: 'Trang chủ Postdot',
        menu: 'Menu',
        install: 'Cài đặt',
        product: 'Sản phẩm',
        alternatives: 'So sánh',
        blog: 'Blog',
        documentation: 'Tài liệu',
    },
    languageMenu: {
        label: 'Chọn ngôn ngữ',
    },
    footer: {
        home: 'Trang chủ Postdot',
        documentationLinks: 'Liên kết tài liệu',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Tham quan Studio',
            forAgents: 'Dành cho agent',
            questions: 'Câu hỏi',
            publishingWorkflows: 'Quy trình đăng bài',
            alternatives: 'So sánh',
            blog: 'Blog',
        },
        guides: {
            heading: 'Hướng dẫn',
            installation: 'Cài đặt',
            apiAndCli: 'API và CLI',
            operations: 'Vận hành',
            stability: 'Độ ổn định',
            help: 'Trợ giúp',
        },
        otherProjects: {
            heading: 'Dự án khác',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Tìm Postdot',
        },
        onNetwork: label => `Postdot trên ${label}`,
        bottom: {
            openSource: 'Mã nguồn mở',
            legalNotice: 'Thông tin pháp lý',
            privacy: 'Quyền riêng tư',
            cookieSettings: 'Cài đặt cookie',
        },
    },
    hero: {
        titleFirst: 'Đăng bài mạng xã hội.',
        titleSecond: 'Dành cho bạn và các agent.',
        intro: 'Viết bài tiếp theo, hoặc để agent chuẩn bị. Duyệt nội dung, điều chỉnh cho từng nơi đăng và quản lý những gì được công bố.',
        primaryCta: 'Tự lưu trữ Postdot',
        secondaryCta: 'Xem tài liệu',
        releaseSuffix: 'Một image Docker cho Linux AMD64 và ARM64.',
        releasePillAria: (version, released) =>
            `Ghi chú phát hành Postdot ${version}${released ? `, phát hành ngày ${released}` : ''}`,
        channelsAria: 'Kênh được hỗ trợ',
        channelsMore: '+20 kênh nữa',
        newIn: version => `Có gì mới trong v${version}`,
    },
    steps: {
        heading: 'Bắt đầu với Postdot.',
        items: [
            {
                title: 'Cài đặt',
                summary:
                    'Một image Docker. Bài đăng và media của bạn nằm trong volume bạn sao lưu.',
            },
            {
                title: 'Kết nối kênh',
                summary: 'Hai mươi sáu mạng tích hợp, cùng kênh thủ công và HTTP tùy chỉnh.',
            },
            {
                title: 'Viết và lên lịch',
                summary:
                    'Điều chỉnh văn bản, media và thời gian cho từng kênh, rồi theo dõi lịch và hàng đợi.',
            },
            {
                title: 'Để tác nhân soạn thảo',
                summary: 'Cấp cho tác nhân của bạn khóa giới hạn để chuẩn bị bản nháp bạn xem xét.',
            },
        ],
    },
    agent: {
        heading: 'Mang theo tác nhân của bạn.',
        description:
            'Kết nối tác nhân của bạn và chọn những dự án mà tác nhân có thể soạn bản nháp.',
        linkLabel: 'Kết nối tác nhân',
        logosAria: 'Tác nhân bạn có thể kết nối',
        more: 'và các tác nhân khác',
        ask: 'Soạn bài cho thứ Sáu từ bài viết về thủy triều của chúng ta.',
        answer: 'Xong. Bản nháp đang chờ bạn xem lại.',
    },
    product: {
        ariaLabel: 'Xem ba góc nhìn của Postdot Studio',
        exampleSuffix: ', với một dự án mẫu',
        darkExampleSuffix: ', ở chế độ tối, với một dự án mẫu',
        tabs: {
            label: 'Chế độ xem Studio',
            compose: 'Soạn',
            queue: 'Hàng đợi',
            calendar: 'Lịch',
        },
        views: {
            compose: {
                label: 'Chuẩn bị bản đăng tiếp theo.',
                description: 'Soạn một bài đăng. Điều chỉnh cho từng nơi đăng.',
                alt: 'Postdot Studio đang soạn bài đăng kèm bản xem trước cho từng nơi đăng',
            },
            queue: {
                label: 'Nắm được nội dung sắp phát.',
                description: 'Theo dõi nội dung đã sẵn sàng, đã lên lịch hoặc cần xử lý.',
                alt: 'Hàng đợi bản đăng của Postdot với trạng thái từng nơi đăng và thời gian đã lên lịch',
            },
            calendar: {
                label: 'Dành chỗ cho những gì tiếp theo.',
                description: 'Xem các bản đăng trải dài trong tuần tới.',
                alt: 'Lịch đăng bài của Postdot hiển thị lịch công bố',
            },
        },
    },
    usage: {
        heading: 'Kết nối công cụ của bạn.',
        intro: 'Dùng CLI, API, MCP hoặc n8n để làm việc với chính những bản đăng như trong Studio.',
        available: 'Đã có',
        future: 'Sắp có',
        studio: {
            description: 'Viết, duyệt và lên lịch ngay trên trình duyệt.',
            indexLabel: 'Dành cho người thao tác trực tiếp.',
            alt: 'Postdot Studio: đang soạn bài đăng kèm bản xem trước của X',
        },
        mcp: {
            description: 'Kết nối agent với bản cài đặt của bạn.',
            prompt: 'Chuẩn bị bài đăng cho tuần tới.',
        },
        n8n: {
            description: 'Tạo bản nháp từ quy trình của bạn.',
            medium: 'Tích hợp quy trình',
        },
        cli: {
            description: 'Quản lý bản đăng từ script và agent.',
            terminalTitle: 'postdot: terminal',
            replayLabel: 'Phát lại hoạt ảnh terminal',
            terminalAria: 'Terminal minh họa hiển thị một phần trợ giúp của CLI',
            readyAria: 'Terminal minh họa hiển thị một phần trợ giúp của CLI',
            inputLabel: 'Terminal minh họa hiển thị một phần trợ giúp của CLI',
        },
        skills: {
            title: 'Kỹ năng cho agent',
            description: 'Cài hướng dẫn thiết lập và đăng bài.',
            review: 'Duyệt',
            schedule: 'Lên lịch',
            publishFirst: 'Đăng bài',
            publishSecond: 'với Postdot.',
        },
        mobile: {
            title: 'Di động',
            description: 'Mang không gian làm việc theo bên mình.',
        },
        note: {
            mobilePlanned: 'Ứng dụng di động đang được lên kế hoạch.',
        },
    },
    capabilities: {
        heading: 'Đủ chỗ cho mọi dự án.',
        intro: 'Nội dung, media và cộng sự của bạn, mỗi thứ đều có một chỗ riêng.',
        projects: {
            titleFirst: 'Tách riêng dự án.',
            titleSecond: 'Gắn kết mọi người.',
            text: 'Không gian làm việc gom người và dự án của bạn lại. Mỗi dự án giữ bài đăng, kênh và media riêng, với quyền truy cập do bạn kiểm soát.',
        },
        media: {
            titleFirst: 'Media của bạn.',
            titleSecond: 'Sẵn sàng cho bài tiếp theo.',
            text: 'Lưu ảnh và video trong thư viện. Dùng lưu trữ cục bộ hoặc kết nối bucket tương thích S3 của bạn.',
        },
        channels: {
            titleFirst: 'Kênh có sẵn.',
            titleSecond: 'Cả tùy chọn riêng.',
            caption: 'Đã kết nối, thủ công hoặc tùy chỉnh.',
        },
        expression: {
            title: 'Mang dấu ấn của bạn.',
            yourWords: 'Lời của bạn,',
            yourWay: 'theo cách của bạn.',
            caption: 'Văn bản, emoji và media. Công cụ tự thích ứng với từng mạng xã hội.',
        },
        languages: {
            ariaLabel:
                'Có sẵn bằng 21 ngôn ngữ. Tiếng Ả Rập, tiếng Ba Tư và tiếng Urdu đọc từ phải sang trái',
            caption: '21 ngôn ngữ. Tiếng Ả Rập, tiếng Ba Tư và tiếng Urdu đọc từ phải sang trái.',
        },
    },
    faq: {
        heading: 'Câu hỏi thường gặp.',
        items: [
            {
                question: 'Có thể kết nối những nơi đăng nào?',
                answer: 'Bluesky, Mastodon, Misskey, X, LinkedIn, Facebook, Instagram, YouTube, Telegram, Discord, Slack, DEV.to, Ghost, Hashnode, WordPress, Matrix, Discourse, Pixelfed, TikTok, Threads, Reddit, Medium, Pinterest, Lemmy, Nostr và Micropub, cùng các nơi đăng thủ công và HTTP tùy chỉnh. Xem hướng dẫn kết nối để biết nội dung được hỗ trợ và yêu cầu tài khoản.',
            },
            {
                question: 'Các mạng có bắt buộc tài khoản nhà phát triển không?',
                answer: 'Một số nền tảng yêu cầu ứng dụng nhà phát triển hoặc thông tin xác thực API của riêng bạn. Quy định truy cập và chi phí của họ áp dụng cho bản cài đặt của bạn. Hướng dẫn kết nối giải thích cách thiết lập cho từng mạng.',
            },
            {
                question: 'Mỗi mạng có thể có nội dung khác nhau không?',
                answer: 'Có. Mỗi kênh có văn bản, media và lịch riêng. Có thể điều chỉnh bản của một kênh độc lập với bài đăng gốc và với bất kỳ bản nào đã đăng.',
            },
            {
                question: 'Có thể dùng Postdot mà không cần agent không?',
                answer: 'Có. Viết, duyệt và lên lịch bài đăng ngay trong Studio. Nếu cần hỗ trợ soạn nháp, hãy đề nghị quản trị viên bật Assistant với model chạy trên máy chủ hoặc chạy cục bộ. Cũng có thể kết nối agent của riêng bạn qua MCP, CLI hoặc API.',
            },
            {
                question: 'Bản nháp do agent tạo có tự động được đăng không?',
                answer: 'Bản nháp chưa lên lịch sẽ nằm trong hàng đợi để duyệt. Việc lên lịch và gửi cần thao tác và quyền riêng. Khóa API chỉ cho phép tạo nháp giúp agent chuẩn bị nội dung mà không có quyền đăng.',
            },
            {
                question: 'Mọi người đăng nhập như thế nào?',
                answer: 'Bằng mật khẩu, kèm mã từ ứng dụng xác thực nếu bật xác thực hai yếu tố, hoặc bằng passkey. Quản trị viên có thể bắt buộc xác thực hai yếu tố cho tất cả mọi người và kết nối nhà cung cấp danh tính của bạn, như Authentik hoặc Keycloak, ngay trong Studio mà không cần sửa bản triển khai. Mọi người tham gia qua lời mời, trừ khi quản trị viên bật tạo tài khoản tự động qua đăng nhập một lần.',
            },
            {
                question: 'Có thể đổi cơ sở dữ liệu hoặc nơi lưu media sau này không?',
                answer: 'Có. Image có sẵn công cụ để chuyển bản cài đặt giữa SQLite và PostgreSQL, và chuyển media giữa lưu trữ cục bộ và lưu trữ tương thích S3. Dừng các máy chủ và làm theo hướng dẫn chuyển đổi; chỉ đổi một thiết lập không làm dữ liệu sẵn có dịch chuyển.',
            },
            {
                question: 'Nếu có gì đó ngừng hoạt động thì sao?',
                answer: 'Nếu quản trị Postdot, hãy mở Chẩn đoán trong Studio để kiểm tra cơ sở dữ liệu, lưu trữ, email, nhà cung cấp đăng nhập và các nền tảng, đồng thời xem lỗi gần đây. Có thể đính kèm báo cáo không chứa bí mật hay nội dung vào báo cáo lỗi. Để thu thập trace và log, hãy chọn gửi chúng tới trình thu thập OpenTelemetry của bạn.',
            },
            {
                question: 'Cập nhật và sao lưu bản cài đặt như thế nào?',
                answer: 'Đọc ghi chú phát hành trước khi cập nhật. Sao lưu cơ sở dữ liệu, media và bí mật triển khai. Hướng dẫn cài đặt và vận hành nêu các bước cho từng cách lưu trữ.',
            },
        ],
    },
    closing: {
        heading: 'Chạy Postdot trên máy chủ của bạn.',
        text: 'Một image Docker, với SQLite hoặc PostgreSQL và phương tiện của bạn trong một volume bạn sao lưu. CLI, API và MCP sẵn sàng cho các tác nhân của bạn.',
        agentLabel: 'Hoặc giao cho tác nhân của bạn',
        copy: 'Sao chép',
        copied: 'Đã sao chép',
    },
}

export default copy
