import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'Blog',
                description: 'Các phép đo, quy trình đăng bài và những lựa chọn đằng sau Postdot.',
            },
            alternatives: {
                title: 'Lựa chọn thay thế',
                description:
                    'So sánh các công cụ đăng mạng xã hội theo quy trình làm việc, đội ngũ, tích hợp và quyền sở hữu.',
                indexTitle: 'Các lựa chọn thay thế cho công cụ đăng mạng xã hội',
                indexDescription:
                    'So sánh Postdot với Postiz, Mixpost và PostFast về dự án, kênh dùng chung, đội ngũ, ngôn ngữ, tự động hóa, nền tảng và quyền sở hữu.',
            },
            features: {
                title: 'Đăng bài với Postdot',
                description:
                    'Một không gian làm việc cho việc đăng bài, từ kênh thủ công đến quy trình cho agent.',
            },
        },
        rssFeed: 'Nguồn cấp RSS',
        readArticle: 'Đọc bài viết',
        readMore: 'Đọc tiếp',
        home: 'Trang chủ',
        breadcrumb: 'Đường dẫn phân cấp',
        byAuthor: name => `Bởi ${name}`,
        reviewed: 'Đã duyệt ',
        readAsMarkdown: 'Đọc dưới dạng Markdown',
        onThisPage: 'Trong trang này',
        onThisPageLabel: 'Trong trang này',
        installPostdot: 'Cài Postdot',
        comparisonTableLabel: 'Bảng so sánh',
        jumpsLabel: 'Các mục so sánh',
        whichToolFits: 'Công cụ nào phù hợp?',
        atAGlance: 'Tổng quan nhanh',
    },
    alternativesIndex: {
        intro: 'So sánh Postdot với Postiz, Mixpost và PostFast theo chính công việc đang làm: lập kế hoạch đăng bài, chia sẻ nơi đăng, quản lý người và kết nối công cụ.',
        vsTitle: name => `Postdot so với ${name}`,
        compareCta: name => `So sánh Postdot và ${name}`,
        methodHeading: 'Cùng câu hỏi, khác lựa chọn',
        methodFirst:
            'Mọi so sánh đều xem xét dự án và đội ngũ, kênh dùng chung và kênh thủ công, hỗ trợ nền tảng, ngôn ngữ, tự động hóa, quyền sở hữu và vận hành. Phần phân tích sau đó nêu những khác biệt ấy thay đổi điều gì trong công việc của bạn.',
        methodSecond:
            'Postdot gom không gian làm việc, dự án và kênh dùng lại được vào một kế hoạch đăng bài. Cộng sự có thể làm việc bằng tiếng Anh, tiếng Pháp, tiếng Tây Ban Nha hoặc tiếng Đức, chuẩn bị bản nháp bằng agent hoặc n8n, và hoàn tất những lần đăng thủ công song song với những lần đăng tự động.',
        methodTryBefore: 'Đọc ',
        methodGuideLink: 'hướng dẫn đăng bài đầu tiên',
        methodTryMiddle: ' để thử quy trình, hoặc ',
        methodFeaturesLink: 'xem cách đăng bài với Postdot',
        methodTryAfter: '.',
    },
    comparison: {
        workflowFitHeading: 'Công cụ nào phù hợp với quy trình của bạn?',
        choosePostdot: 'Chọn Postdot khi cần',
        chooseFor: name => `Chọn ${name} khi cần`,
        tryHeading: 'Thử Postdot trên máy của bạn',
        tryBody:
            'Một container Docker, với bài đăng và media trong cùng một volume. Cài bằng vài lệnh, thêm một kênh thủ công và lên kế hoạch cho bài tiếp theo trước khi kết nối bất kỳ tài khoản nào.',
        tryInstall: 'Cài Postdot',
        tryNetworks: 'Mạng được hỗ trợ',
        tryAlt: 'Postdot Studio: một bài đăng đã chuẩn bị cho bốn kênh, kèm bản xem trước cho từng kênh',
        compareHeading: 'So sánh các quy trình',
        caption: 'Các tính năng đã được ghi nhận và từng phiên bản. Mỗi ô đều liên kết tới nguồn.',
        scrollHint: 'Cuộn bảng theo chiều ngang để so sánh các phiên bản.',
        capability: 'Tính năng',
        source: 'Nguồn',
        sourceAria: (column, dimension) => `Nguồn: ${column}, ${dimension}`,
        matrixCaption: name => `Postdot và ${name}: tính năng theo từng phiên bản`,
        matrixAria: name => `So sánh tính năng của ${name}`,
        readingNote:
            'Trên màn hình hẹp, hãy cuộn bảng để so sánh các cột. “Chưa xác nhận” đánh dấu một tính năng mà chúng tôi chưa xác định được từ tài liệu đã xem.',
    },
    legalPage: {
        lastUpdated: 'Cập nhật lần cuối',
    },
    legal: {
        title: 'Thông tin pháp lý',
        description: 'Thông tin về nhà xuất bản và nơi lưu trữ website Postdot.',
        updated: '23 tháng 10, 2026',
        publisherHeading: 'Nhà xuất bản',
        publisherBefore: 'Website postdot.app được xuất bản bởi ',
        publisherAfter: ', người đồng thời là giám đốc ấn phẩm. Liên hệ: ',
        hostingHeading: 'Lưu trữ',
        softwareHeading: 'Phần mềm và nội dung',
        softwareBefore:
            'Postdot là phần mềm mã nguồn mở theo giấy phép AGPL-3.0-only; mã nguồn có tại ',
        softwareAfter:
            '. Giấy phép và thông báo của bên thứ ba được lưu trong kho mã. Tên, logo và nội dung của website này không thuộc phạm vi giấy phép đó, trừ khi có ghi chú khác.',
        personalHeading: 'Dữ liệu cá nhân',
        personalBefore: 'Xem ',
        personalLink: 'chính sách quyền riêng tư',
        personalAfter: ' để biết website thu thập những gì và cách kiểm soát chúng.',
    },
    privacy: {
        title: 'Chính sách quyền riêng tư',
        description: 'Website Postdot thu thập những gì, vì sao, và cách kiểm soát.',
        updated: '23 tháng 10, 2026',
        introFirst:
            'Chính sách này áp dụng cho website và tài liệu Postdot tại postdot.app. Một bản cài đặt tự lưu trữ chỉ gửi báo cáo lỗi trình duyệt khi quản trị viên bật tính năng này và chọn một trình theo dõi.',
        introBefore: 'Về phần mềm, hãy đọc ',
        introLinkFirst: 'Dữ liệu ứng dụng và quyền riêng tư',
        introMiddle: ' và ',
        introLinkSecond: 'Xóa dữ liệu ứng dụng',
        introAfter:
            '. Đơn vị vận hành bản cài đặt của bạn tự cung cấp chính sách riêng và xử lý các yêu cầu về dữ liệu của bản cài đặt đó.',
        responsibleHeading: 'Ai chịu trách nhiệm',
        responsibleAfter:
            ' xuất bản website và chịu trách nhiệm về dữ liệu được mô tả ở đây. Liên hệ: ',
        audienceHeading: 'Đo lường truy cập',
        audienceBefore: 'Website đo lượt truy cập bằng ',
        audienceAfter:
            '. Phép đo này không đặt cookie, không theo dõi bạn qua các website khác và không lưu mã định danh nào trỏ tới bạn. Nó tôn trọng thiết lập Do Not Track của trình duyệt. Dữ liệu chỉ dùng để biết trang nào được đọc.',
        errorHeading: 'Báo cáo lỗi trình duyệt',
        errorBefore:
            'Website gửi báo cáo lỗi trình duyệt có giới hạn tới một trình theo dõi do nhà xuất bản vận hành. Nó tôn trọng Do Not Track. Xem ',
        errorLink: 'những gì có trong báo cáo lỗi',
        errorAfter: '.',
        replayHeading: 'Ghi lại phiên và bản đồ nhiệt (chỉ khi được cho phép)',
        replayFirst:
            'Nếu chấp nhận tất cả, hoặc bật Analytics trong phần cài đặt cookie, khoảng 15 phần trăm số phiên có thể được ghi lại bằng cùng bản cài đặt đó: lượt xem trang, lượt nhấp, cuộn và di chuyển chuột. Văn bản nhập vào được che trước khi rời trình duyệt. Bản ghi dùng để tìm những trang khó hiểu và không được chia sẻ. Nếu từ chối hoặc không trả lời, sẽ không có gì được chạy.',
        replayBefore: 'Lựa chọn của bạn được lưu trong cookie tên ',
        replayAfter: ' trong 12 tháng. Có thể thay đổi bất cứ lúc nào:',
        feedbackHeading: 'Phản hồi trên trang',
        feedbackBody:
            'Khi gửi phản hồi ở cuối một trang tài liệu, tin nhắn và đánh giá của bạn được một GitHub App công khai dưới dạng bình luận trong thảo luận GitHub của kho Postdot. Không nên đưa thông tin cá nhân vào đó. GitHub xử lý dữ liệu theo tuyên bố quyền riêng tư của chính họ. Một ghi chú trong bộ nhớ cục bộ của trình duyệt ghi nhớ rằng trang đã được đánh giá.',
        hostingHeading: 'Lưu trữ',
        hostingBefore: 'Website được phục vụ bởi ',
        hostingAfter:
            '. Như mọi nhà cung cấp, đơn vị này xử lý dữ liệu kỹ thuật của yêu cầu (chẳng hạn địa chỉ IP) để phân phối trang và bảo vệ dịch vụ.',
        rightsHeading: 'Quyền của bạn',
        rightsBody:
            'Có thể yêu cầu truy cập, chỉnh sửa hoặc xóa dữ liệu về mình, và phản đối việc xử lý dữ liệu, qua kênh liên hệ ở trên. Nếu đang ở Liên minh châu Âu, bạn cũng có thể khiếu nại lên cơ quan bảo vệ dữ liệu (ở Pháp là CNIL).',
    },
    consent: {
        intro: {
            title: 'Giúp chúng tôi cải thiện trang web này?',
            body: 'Lượt đếm truy cập là ẩn danh và luôn bật. Với sự cho phép của bạn, chúng tôi cũng nghiên cứu mẫu truy cập, ẩn mọi thứ bạn nhập.',
            privacyLink: 'Quyền riêng tư',
            allow: 'Cho phép',
            decline: 'Từ chối',
            choose: 'Chọn',
        },
        settings: {
            title: 'Quyền riêng tư của bạn',
            body: 'Chọn những gì có thể chạy trên trang web này. Bạn có thể thay đổi bất cứ lúc nào.',
            privacyLink: 'Chính sách quyền riêng tư',
            save: 'Lưu lựa chọn',
        },
        categories: {
            essential: {
                label: 'Thiết yếu',
                description: 'Giữ trang web hoạt động và ghi nhớ lựa chọn của bạn.',
                details:
                    'Lưu lựa chọn này trong cookie có tên postdot-consent trong 12 tháng, cùng với chủ đề và đánh giá trang trong trình duyệt của bạn. Không có gì rời khỏi thiết bị của bạn.',
            },
            analytics: {
                label: 'Phân tích',
                description:
                    'Giúp chúng tôi xem độc giả di chuyển trong trang web như thế nào, để cải thiện.',
                details:
                    'Phân tích mẫu truy cập trên máy chủ phân tích riêng của chúng tôi, ẩn toàn bộ văn bản đã nhập. Lượt đếm truy cập ẩn danh không cần sự đồng ý hay cookie; chúng vẫn bật trong cả hai trường hợp.',
            },
        },
    },
}

export default copy
