import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Lập kế hoạch và cộng tác', 'Kết nối và tự động hóa', 'Sở hữu và vận hành'],
    dimensions: {
        organization: 'Dự án và không gian làm việc',
        sharing: 'Chia sẻ nơi đăng',
        manual: 'Nơi đăng thủ công',
        people: 'Người dùng và quyền',
        review: 'Duyệt và phê duyệt',
        networks: 'Mạng và định dạng',
        languages: 'Ngôn ngữ giao diện',
        agents: 'Agent và API',
        n8n: 'Tích hợp n8n',
        insights: 'Phân tích và tương tác',
        model: 'Phần mềm và mô hình thương mại',
        hosting: 'Triển khai',
    },
    postdotTexts: {
        organization: 'Không gian làm việc chứa dự án, nhóm và quyền truy cập theo phạm vi dự án.',
        sharing:
            'Một kênh và kết nối được dùng lại qua nhiều dự án, với nhịp đăng chung và khung giờ đã chiếm.',
        manual: 'Chuẩn bị, lên lịch và ghi nhận những bản đăng bạn tự thực hiện.',
        people: 'Chủ sở hữu, quản trị viên hoặc thành viên không gian làm việc; chủ sở hữu, biên tập viên hoặc người xem dự án; nhóm và lời mời.',
        review: 'Duyệt bản nháp trong Studio, lên lịch rõ ràng và đăng bài theo quyền được kiểm soát.',
        networks:
            'Bluesky, Mastodon, DEV.to, Discord, X, LinkedIn, Telegram, Facebook và Instagram; định dạng tùy từng nhà cung cấp.',
        languages:
            '21 ngôn ngữ giao diện trong Studio, bao gồm tiếng Ả Rập, tiếng Ba Tư và tiếng Urdu trong bố cục từ phải sang trái.',
        agents: 'CLI, HTTP API, MCP và các kỹ năng agent cài đặt được.',
        n8n: 'Node cộng đồng cho n8n tự lưu trữ: liệt kê dự án và kênh, tạo bản nháp văn bản và đọc bản đăng.',
        insights:
            'Dữ liệu quan sát đã lưu từ nhà cung cấp cho Bluesky, Mastodon và DEV.to; hội thoại trên Bluesky và Mastodon.',
        model: 'Ứng dụng AGPL-3.0-only, không có phiên bản tính năng trả phí hay giấy phép theo người dùng.',
        hosting:
            'Một dịch vụ ứng dụng. SQLite hoặc PostgreSQL; media cục bộ hoặc tương thích S3, chọn độc lập.',
    },
    alternatives: {
        postiz: {
            angle: 'Lập kế hoạch các dự án riêng biệt quanh cùng những nơi đăng',
            summary:
                'So sánh quyền truy cập dự án, việc dùng lại kênh, đăng thủ công, báo cáo và tự động hóa giữa hai công cụ lên lịch mã nguồn mở.',
            postdotFit: [
                'Dùng lại một nơi đăng cho nhiều dự án mà không nhân đôi kết nối của nó.',
                'Lên kế hoạch cho những lần gửi thủ công song song với các bản đăng tự động.',
                'Cấp quyền truy cập theo phạm vi cho cộng sự và dùng Studio bằng tiếng Anh, tiếng Pháp, tiếng Tây Ban Nha, tiếng Đức hoặc tiếng Ý.',
            ],
            otherFit: [
                'Đăng lên danh mục mạng rộng hơn, gồm YouTube, TikTok và Pinterest.',
                'Dùng liên kết xem trước dành cho khách hàng và phân tích cấp tài khoản rộng hơn.',
                'Chọn dịch vụ Cloud được quản lý thay vì tự vận hành một bản cài đặt.',
            ],
            values: {
                organization: ['Tổ chức với các kênh được xếp vào nhóm khách hàng.'],
                sharing: ['Mỗi kênh chỉ thuộc tối đa một nhóm khách hàng.'],
                manual: ['Chưa xác nhận.'],
                people: [
                    'Các vai trò User, Admin và Super Admin. Bản cài đặt tự lưu trữ bao gồm thành viên nhóm.',
                ],
                review: [
                    'Liên kết xem trước công khai kèm bình luận. Lên lịch vẫn là thao tác riêng; phê duyệt không phải trạng thái chặn.',
                ],
                networks: [
                    'Tài liệu ghi nhận 34 nơi đăng, gồm video, mạng xã hội, cộng đồng và nền tảng đăng bài.',
                ],
                languages: [
                    'Tiếng Anh, tiếng Pháp, tiếng Tây Ban Nha, tiếng Đức và các ngôn ngữ bổ sung trong cấu hình locale đang dùng.',
                ],
                agents: ['CLI, REST API và MCP, kèm hướng dẫn thiết lập agent.'],
                n8n: ['Node cộng đồng để lên lịch bài đăng từ quy trình n8n.'],
                insights: [
                    'Phân tích cấp tài khoản và theo từng bài đăng cho các mạng và loại tài khoản được hỗ trợ.',
                ],
                model: ['Ứng dụng AGPL tự lưu trữ và các gói Cloud trả phí.'],
                hosting: ['Tự lưu trữ dùng PostgreSQL, Redis và Temporal; cũng có sẵn bản Cloud.'],
            },
        },
        mixpost: {
            angle: 'Không gian làm việc, ngôn ngữ và tích hợp trong ứng dụng miễn phí',
            summary:
                'Xem tính năng nào thuộc Mixpost Lite, tính năng nào cần Pro, và Postdot xử lý đội ngũ, nhà cung cấp cùng tích hợp ra sao.',
            postdotFit: [
                'Dùng cả chín kết nối nhà cung cấp đã được ghi nhận trong cùng một ứng dụng miễn phí.',
                'Giữ dự án, nơi đăng dùng chung và kênh thủ công ở cùng một chỗ.',
                'Dùng bốn ngôn ngữ của Studio cùng quyền truy cập CLI, API, MCP mà không phải mua phiên bản tính năng.',
            ],
            otherFit: [
                'Dùng quy trình phê duyệt, hộp thư tương tác và báo cáo nâng cao của Pro.',
                'Làm việc với danh mục nhà cung cấp và ngôn ngữ giao diện trả phí rộng hơn của công cụ này.',
                'Chọn hỗ trợ thương mại, dịch vụ Cloud hoặc các tính năng Enterprise SaaS của họ.',
            ],
            values: {
                organization: [
                    'Bộ tính năng lên lịch và quản lý media thiết yếu.',
                    'Không gian làm việc đa đối tượng cho khách hàng và thương hiệu.',
                ],
                sharing: [
                    'Chưa xác nhận.',
                    'Không gian làm việc tách biệt; chưa xác nhận việc dùng lại kênh giữa các dự án.',
                ],
                manual: ['Chưa xác nhận.', 'Chưa xác nhận.'],
                people: [
                    'Trang giá xếp cộng tác nhóm vào gói Pro.',
                    'Người dùng, vai trò và quyền phê duyệt trong không gian làm việc.',
                ],
                review: [
                    'Quy trình phê duyệt được nêu trong Pro.',
                    'Quy trình phê duyệt kèm bình luận duyệt và lịch sử hoạt động.',
                ],
                networks: [
                    'Facebook Pages, X và Mastodon.',
                    'Danh mục rộng hơn gồm Instagram, LinkedIn, YouTube, TikTok và Pinterest.',
                ],
                languages: [
                    'Giao diện đa ngôn ngữ được nêu trong Pro.',
                    'Nhiều ngôn ngữ giao diện, gồm tiếng Anh, tiếng Pháp, tiếng Tây Ban Nha và tiếng Đức; tùy chọn theo từng người dùng.',
                ],
                agents: [
                    'Hướng dẫn agent nói rõ bản Lite không có quyền truy cập cho agent.',
                    'MCP, CLI và REST API có trong bản Pro tự lưu trữ.',
                ],
                n8n: ['Chưa xác nhận.', 'Tài liệu API có node cộng đồng cho n8n.'],
                insights: ['Phân tích cơ bản.', 'Phân tích nâng cao và hộp thư tương tác.'],
                model: [
                    'Kho Lite công khai, miễn phí theo giấy phép MIT.',
                    'Giấy phép thương mại mua một lần; một năm cập nhật và dùng vĩnh viễn phiên bản đã mua.',
                ],
                hosting: [
                    'Tự lưu trữ: Docker, cài bằng PHP hoặc dùng ứng dụng Laravel sẵn có.',
                    'Ứng dụng thương mại tự lưu trữ; có thêm một dịch vụ Cloud riêng.',
                ],
            },
        },
        postfast: {
            angle: 'Không gian đăng bài của riêng bạn hay một dịch vụ được quản lý',
            summary:
                'So sánh cách tổ chức dự án, phê duyệt trong nhóm, quyền truy cập cho agent, n8n và giới hạn tài khoản với sản phẩm được lưu trữ tại postfa.st.',
            postdotFit: [
                'Tự vận hành ứng dụng và chọn cách lưu dữ liệu cùng media.',
                'Dùng lại kênh giữa các dự án và đưa nơi đăng thủ công vào kế hoạch.',
                'Quản lý không gian làm việc, người và vai trò dự án mà không có ghế phần mềm hay bậc tài khoản.',
            ],
            otherFit: [
                'Bắt đầu với một dịch vụ được quản lý và các kết nối nền tảng cấu hình sẵn.',
                'Bắt buộc trạng thái Approved trước khi đăng, kèm quyền trong nhóm có thể điều chỉnh.',
                'Dùng node n8n đã xác minh với thao tác đăng bài, media và phân tích.',
            ],
            values: {
                organization: [
                    'Không gian làm việc tách biệt cho tài khoản, lịch, nội dung và thành viên.',
                ],
                sharing: ['Mỗi không gian làm việc có tài khoản và nội dung riêng.'],
                manual: ['Chưa xác nhận.'],
                people: [
                    'Các vai trò Admin, Editor và Client với quyền riêng cho từng người dùng; người duyệt được mời vẫn tính vào giới hạn của không gian làm việc.',
                ],
                review: [
                    'Chỉ bài ở trạng thái Approved mới được đăng. Cổng này áp dụng cho cả bài do người và do tích hợp tạo.',
                ],
                networks: [
                    'Công bố 11 mạng, gồm YouTube, TikTok, Pinterest, Threads và Google Business Profile.',
                ],
                languages: ['Chưa xác nhận.'],
                agents: ['REST API, MCP và trình kết nối tới các ứng dụng AI được lưu trữ.'],
                n8n: [
                    'Node đã xác minh cho n8n Cloud và n8n tự lưu trữ, gồm đăng bài, phân tích và URL tải media lên.',
                ],
                insights: ['Phân tích và Social Inbox; phạm vi phụ thuộc gói và nền tảng.'],
                model: [
                    'Các gói đăng ký được lưu trữ với hạn mức tài khoản, không gian làm việc, người dùng và hàng đợi.',
                ],
                hosting: [
                    'Dịch vụ PostFast được quản lý; đơn vị vận hành không tự triển khai ứng dụng đăng bài.',
                ],
            },
        },
    },
}

export default texts
