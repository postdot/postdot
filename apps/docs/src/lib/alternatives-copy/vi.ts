import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['Lập kế hoạch và cộng tác', 'Kết nối và tự động hóa', 'Sở hữu và vận hành'],
    dimensions: {
        organization: 'Dự án và không gian làm việc',
        sharing: 'Chia sẻ nơi đăng',
        manual: 'Nơi đăng thủ công',
        people: 'Người dùng và quyền',
        review: 'Duyệt và phê duyệt',
        editor: 'Trình chỉnh sửa ảnh',
        apps: 'Ứng dụng điện thoại',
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
        review: 'Phê duyệt giữ bản đăng lại cho đến khi thành viên có quyền quyết định, cùng liên kết duyệt có thời hạn cho khách hàng không có tài khoản.',
        editor: 'Trình chỉnh sửa có lớp, thiết kế đã lưu, mẫu và công cụ vẽ, tác nhân cũng dùng được qua API, CLI và MCP.',
        apps: 'Ứng dụng Android kết nối với bản cài đặt của bạn, phát hành dưới dạng APK cùng mỗi phiên bản; chưa có trên các cửa hàng ứng dụng.',
        networks:
            '26 mạng tích hợp sẵn, từ Bluesky, Mastodon và X đến blog, diễn đàn, nguồn cấp và trò chuyện, cộng thêm nơi đăng thủ công và HTTP tùy chỉnh; định dạng tùy từng nhà cung cấp.',
        languages:
            '21 ngôn ngữ giao diện trong Studio, bao gồm tiếng Ả Rập, tiếng Ba Tư và tiếng Urdu trong bố cục từ phải sang trái.',
        agents: 'CLI, HTTP API, MCP và kỹ năng agent, cộng thêm một trợ lý trong Studio dùng model bạn kết nối.',
        n8n: 'Node cộng đồng cho n8n tự lưu trữ: liệt kê dự án và kênh, tạo bản nháp văn bản và đọc bản đăng.',
        insights:
            'Lịch sử gửi cho mọi bản đăng, tương tác đã lưu và hộp thư bình luận khi nền tảng chia sẻ, như Bluesky, Mastodon, X, LinkedIn, Facebook, Instagram và DEV.to.',
        model: 'Ứng dụng AGPL-3.0-only, không có phiên bản tính năng trả phí hay giấy phép theo người dùng.',
        hosting:
            'Một dịch vụ ứng dụng. SQLite hoặc PostgreSQL; media cục bộ hoặc tương thích S3, chọn độc lập. Với SQLite, bản sao lưu được tạo và khôi phục ngay trong Studio.',
    },
    alternatives: {
        postiz: {
            angle: 'Lập kế hoạch các dự án riêng biệt quanh cùng những nơi đăng',
            summary:
                'So sánh quyền truy cập dự án, việc dùng lại kênh, đăng thủ công, báo cáo và tự động hóa giữa hai công cụ lên lịch mã nguồn mở.',
            postdotFit: [
                'Dùng lại một nơi đăng cho nhiều dự án mà không nhân đôi kết nối của nó.',
                'Lên kế hoạch cho những lần gửi thủ công song song với các bản đăng tự động.',
                'Giữ bản đăng lại cho đến khi có người phê duyệt và chạy tất cả trong một container.',
            ],
            otherFit: [
                'Đăng lên những nơi Postdot không kết nối, như Google Business Profile, Twitch, Tumblr và VK.',
                'Theo dõi phân tích cấp tài khoản trên nhiều mạng hơn.',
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
                editor: ['Trình thiết kế tích hợp; bản tự lưu trữ cần khóa Polotno riêng.'],
                apps: ['Chưa xác nhận.'],
                networks: [
                    'Tài liệu ghi nhận hơn 30 nơi đăng, gồm Google Business Profile, Twitch, Kick, Tumblr và VK.',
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
                hosting: [
                    'Tự lưu trữ cần PostgreSQL, Redis và Temporal, tối thiểu 2 GB bộ nhớ và khuyến nghị 8 GB; cũng có sẵn bản Cloud.',
                ],
            },
        },
        mixpost: {
            angle: 'Không gian làm việc, ngôn ngữ và tích hợp trong ứng dụng miễn phí',
            summary:
                'Xem tính năng nào thuộc Mixpost Lite, tính năng nào cần Pro, và Postdot xử lý đội ngũ, nhà cung cấp cùng tích hợp ra sao.',
            postdotFit: [
                'Dùng cả 26 kết nối nhà cung cấp đã được ghi nhận trong cùng một ứng dụng miễn phí.',
                'Giữ dự án, nơi đăng dùng chung và kênh thủ công ở cùng một chỗ.',
                'Dùng Studio bằng 21 ngôn ngữ cùng quyền truy cập CLI, API, MCP mà không phải mua phiên bản tính năng.',
            ],
            otherFit: [
                'Dùng chuỗi phê duyệt nhiều bước và báo cáo nâng cao của Pro.',
                'Đăng lên Google Business Profile, nơi Postdot không kết nối.',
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
                editor: ['Chưa xác nhận.', 'Chưa xác nhận.'],
                apps: ['Chưa xác nhận.', 'Chưa xác nhận.'],
                networks: [
                    'Facebook Pages, X, Mastodon, Bluesky và Pixelfed.',
                    'Mười hai mạng, bổ sung Instagram, LinkedIn, Threads, YouTube, TikTok, Pinterest và Google Business Profile.',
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
                    'Kho công khai miễn phí, theo AGPL-3.0 từ phiên bản 3.',
                    'Giấy phép thương mại $299 mua một lần; một năm cập nhật và dùng lâu dài phiên bản đã mua.',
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
                'Thêm tài khoản, người dùng và dự án mà không có gói nào đếm giới hạn.',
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
                editor: ['Nhập thiết kế từ Canva; chưa xác nhận có trình chỉnh sửa tích hợp.'],
                apps: ['Ứng dụng gốc cho iOS và Android.'],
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
