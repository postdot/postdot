import type { LocaleText } from '../messages'

export const catalogHi: LocaleText = {
    approval_waiting: {
        title: 'अनुमोदन का अनुरोध किया गया',
        body: '{channel} पर {post} आपके अनुमोदन की प्रतीक्षा कर रहा है।',
        genericBody: 'एक प्रकाशन आपके अनुमोदन की प्रतीक्षा कर रहा है।',
    },
    publication_failed: {
        title: 'प्रकाशन विफल रहा',
        body: '{channel} पर {post} प्रकाशित नहीं हो सका।',
        genericBody: 'एक प्रकाशन प्रकाशित नहीं हो सका।',
    },
    manual_due: {
        title: 'प्रकाशन देय है',
        body: '{channel} पर {post} देय है। इसे अभी हाथ से प्रकाशित करें।',
        genericBody: 'मैन्युअल प्रकाशन देय है। इसे अभी हाथ से प्रकाशित करें।',
    },
    client_review_decided: {
        approved: {
            title: 'ग्राहक ने स्वीकृति दी',
            body: '{reviewer} ने {post} स्वीकृत किया।',
            genericBody: 'ग्राहक ने एक प्रकाशन स्वीकृत किया।',
        },
        changesRequested: {
            title: 'बदलाव का अनुरोध',
            body: '{reviewer} ने {post} में बदलाव का अनुरोध किया।',
            genericBody: 'ग्राहक ने एक प्रकाशन में बदलाव का अनुरोध किया।',
        },
    },
    post_comment_mention: {
        title: 'टिप्पणी में उल्लेख किया गया',
        body: '{reviewer} ने {post} पर टिप्पणी में आपका उल्लेख किया।',
        genericBody: 'किसी ने टिप्पणी में आपका उल्लेख किया।',
    },
    post_assigned: {
        title: 'आपको एक पोस्ट सौंपी गई',
        body: '{post} आपको सौंपी गई।',
        genericBody: 'आपको एक पोस्ट सौंपी गई।',
    },
    actionLabel: 'पोस्ट खोलें',
    test: {
        title: 'Postdot परीक्षण अलर्ट',
        body: 'यह Postdot का परीक्षण अलर्ट है।',
    },
}
