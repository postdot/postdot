import type { LocaleText } from '../messages'

export const catalogVi: LocaleText = {
    approval_waiting: {
        title: 'Đã yêu cầu phê duyệt',
        body: '{post} trên {channel} đang chờ bạn phê duyệt.',
        genericBody: 'Một bài đăng đang chờ bạn phê duyệt.',
    },
    publication_failed: {
        title: 'Đăng thất bại',
        body: '{post} trên {channel} không đăng được.',
        genericBody: 'Một bài đăng không đăng được.',
    },
    publication_late: {
        title: 'Bài chưa được đăng, quá trễ',
        body: '{post} ({channel}): Giờ đăng đã qua lâu hơn mức dự án cho phép. Hãy đăng ngay, chọn giờ mới hoặc hủy.',
        genericBody:
            'Giờ đăng đã qua lâu hơn mức dự án cho phép. Hãy đăng ngay, chọn giờ mới hoặc hủy.',
    },
    manual_due: {
        title: 'Đến lúc đăng thủ công',
        body: '{post} trên {channel} đã đến lúc. Hãy đăng bằng tay ngay.',
        genericBody: 'Đến lúc đăng thủ công. Hãy đăng bằng tay ngay.',
    },
    client_review_decided: {
        approved: {
            title: 'Khách hàng đã duyệt',
            body: '{reviewer} đã duyệt {post}.',
            genericBody: 'Khách hàng đã duyệt một bài đăng.',
        },
        changesRequested: {
            title: 'Yêu cầu chỉnh sửa',
            body: '{reviewer} yêu cầu chỉnh sửa {post}.',
            genericBody: 'Khách hàng yêu cầu chỉnh sửa một bài đăng.',
        },
    },
    post_comment_mention: {
        title: 'Được nhắc trong bình luận',
        body: '{reviewer} đã nhắc bạn trong bình luận về {post}.',
        genericBody: 'Ai đó đã nhắc bạn trong bình luận.',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'Kênh cần xử lý',
            body: '{channel} cần được kết nối lại trước bài đăng tiếp theo.',
            genericBody: 'Một kênh cần được kết nối lại trước bài đăng tiếp theo.',
        },
        failing: {
            title: 'Kênh đang lỗi',
            body: 'Các lệnh gọi tới {channel} đang thất bại.',
            genericBody: 'Các lệnh gọi tới một kênh đang thất bại.',
        },
    },
    post_assigned: {
        title: 'Bài đăng đã được giao cho bạn',
        body: '{post} đã được giao cho bạn.',
        genericBody: 'Một bài đăng đã được giao cho bạn.',
    },
    actionLabel: 'Mở bài đăng',
    test: {
        title: 'Cảnh báo thử Postdot',
        body: 'Đây là cảnh báo thử từ Postdot.',
    },
}
