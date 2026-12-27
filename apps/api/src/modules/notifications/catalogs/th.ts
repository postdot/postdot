import type { LocaleText } from '../messages'

export const catalogTh: LocaleText = {
    approval_waiting: {
        title: 'ขออนุมัติแล้ว',
        body: '{post} ใน {channel} รออนุมัติจากคุณ',
        genericBody: 'การเผยแพร่รออนุมัติจากคุณ',
    },
    publication_failed: {
        title: 'เผยแพร่ไม่สำเร็จ',
        body: 'ไม่สามารถเผยแพร่ {post} ใน {channel} ได้',
        genericBody: 'ไม่สามารถเผยแพร่ได้',
    },
    publication_late: {
        title: 'ไม่ได้เผยแพร่โพสต์ ช้าเกินไป',
        body: '{post} ({channel}): เลยเวลามานานกว่าที่โปรเจกต์นี้อนุญาต เผยแพร่ตอนนี้ เลือกเวลาใหม่ หรือยกเลิก',
        genericBody: 'เลยเวลามานานกว่าที่โปรเจกต์นี้อนุญาต เผยแพร่ตอนนี้ เลือกเวลาใหม่ หรือยกเลิก',
    },
    manual_due: {
        title: 'ถึงเวลาเผยแพร่',
        body: '{post} ใน {channel} ถึงเวลาแล้ว โปรดเผยแพร่ด้วยตนเองตอนนี้',
        genericBody: 'ถึงเวลาเผยแพร่ด้วยตนเองแล้ว โปรดดำเนินการตอนนี้',
    },
    client_review_decided: {
        approved: {
            title: 'ลูกค้าอนุมัติแล้ว',
            body: '{reviewer} อนุมัติ {post} แล้ว',
            genericBody: 'ลูกค้าอนุมัติการเผยแพร่แล้ว',
        },
        changesRequested: {
            title: 'ขอให้แก้ไข',
            body: '{reviewer} ขอให้แก้ไข {post}',
            genericBody: 'ลูกค้าขอให้แก้ไขการเผยแพร่',
        },
    },
    post_comment_mention: {
        title: 'ถูกกล่าวถึงในความคิดเห็น',
        body: '{reviewer} กล่าวถึงคุณในความคิดเห็นเกี่ยวกับ {post}',
        genericBody: 'มีผู้กล่าวถึงคุณในความคิดเห็น',
    },
    connection_needs_attention: {
        reconnect: {
            title: 'ช่องทางต้องได้รับการดูแล',
            body: 'ต้องเชื่อมต่อ {channel} ใหม่ก่อนโพสต์ถัดไป',
            genericBody: 'ต้องเชื่อมต่อช่องทางใหม่ก่อนโพสต์ถัดไป',
        },
        failing: {
            title: 'ช่องทางมีข้อผิดพลาด',
            body: 'การเรียกไปยัง {channel} ล้มเหลว',
            genericBody: 'การเรียกไปยังช่องทางล้มเหลว',
        },
    },
    post_assigned: {
        title: 'โพสต์ถูกมอบหมายให้คุณ',
        body: '{post} ถูกมอบหมายให้คุณ',
        genericBody: 'โพสต์ถูกมอบหมายให้คุณ',
    },
    actionLabel: 'เปิดโพสต์',
    test: {
        title: 'การแจ้งเตือนทดสอบ Postdot',
        body: 'นี่คือการแจ้งเตือนทดสอบจาก Postdot',
    },
}
