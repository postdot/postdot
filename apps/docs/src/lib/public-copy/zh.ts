import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: '博客',
                description: '测量数据、发布工作流，以及 Postdot 背后的选择。',
            },
            alternatives: {
                title: '替代品',
                description: '按工作流、团队、集成和所有权对比社交媒体发布工具。',
                indexTitle: '社交媒体发布替代品',
                indexDescription:
                    '在项目、共享渠道、团队、语言、自动化、平台和所有权方面，对比 Postdot 与 Postiz、Mixpost 和 PostFast。',
            },
            features: {
                title: '用 Postdot 发布',
                description: '一个工作区搞定发布，从手动渠道到智能体工作流。',
            },
        },
        rssFeed: 'RSS 源',
        readArticle: '阅读文章',
        readMore: '了解更多',
        home: '首页',
        breadcrumb: '面包屑',
        byAuthor: name => `作者：${name}`,
        reviewed: '已审核 ',
        readAsMarkdown: '以 Markdown 阅读',
        onThisPage: '本页目录',
        onThisPageLabel: '本页目录',
        installPostdot: '安装 Postdot',
        comparisonTableLabel: '对比表',
        jumpsLabel: '对比章节',
        whichToolFits: '哪个工具更合适？',
        atAGlance: '概览',
    },
    alternativesIndex: {
        intro: '按你实际的工作对比 Postdot 与 Postiz、Mixpost 和 PostFast：规划发布、共享目标渠道、管理成员和连接工具。',
        vsTitle: name => `Postdot 对比 ${name}`,
        compareCta: name => `对比 Postdot 与 ${name}`,
        methodHeading: '同一组问题，不同的决定',
        methodFirst:
            '每一次对比都涵盖项目与团队、共享和手动渠道、平台支持、语言、自动化、所有权和运维。然后分析这些差异会怎样改变你的工作。',
        methodSecond:
            'Postdot 把工作区、项目和可复用渠道放进同一个发布计划里。协作者可以用英语、法语、西班牙语或德语工作，用智能体或 n8n 准备草稿，并把手动发布和自动发布放在一起完成。',
        methodTryBefore: '先阅读',
        methodGuideLink: '首篇发布指南',
        methodTryMiddle: '试用这套工作流，或者',
        methodFeaturesLink: '了解如何用 Postdot 发布',
        methodTryAfter: '。',
    },
    comparison: {
        workflowFitHeading: '哪个工具更合你的工作流？',
        choosePostdot: '选择 Postdot 的情况',
        chooseFor: name => `选择 ${name} 的情况`,
        tryHeading: '在本机试用 Postdot',
        tryBody:
            '单个 Docker 容器，帖子和媒体都在一个卷里。用几条命令装好，加上一个手动渠道，在连接任何账号之前先规划好下一篇帖子。',
        tryInstall: '安装 Postdot',
        tryNetworks: '已支持的网络',
        tryAlt: 'Postdot Studio：一条帖子为四个渠道准备好，并为每个渠道提供预览',
        compareHeading: '对比工作流',
        caption: '已文档化的能力与版本。每个单元格都链接到其来源。',
        scrollHint: '横向滚动表格，对比各版本。',
        capability: '能力',
        source: '来源',
        sourceAria: (column, dimension) => `来源：${column}，${dimension}`,
        matrixCaption: name => `Postdot 与 ${name}：按版本划分的能力`,
        matrixAria: name => `${name} 能力对比`,
        readingNote: '窄屏上滚动表格来对比各列。“未确认”指我们还没有从已审查的文档中核实到的能力。',
    },
    legalPage: {
        lastUpdated: '最后更新',
    },
    legal: {
        title: '法律声明',
        description: 'Postdot 网站的发布者和托管信息。',
        updated: '2026年10月23日',
        publisherHeading: '发布者',
        publisherBefore: '网站 postdot.app 由 ',
        publisherAfter: ' 发布，他也是出版负责人。联系方式：',
        hostingHeading: '托管',
        softwareHeading: '软件与内容',
        softwareBefore: 'Postdot 是开源软件，采用 AGPL-3.0-only 许可证，源代码见 ',
        softwareAfter:
            '。第三方许可证和声明保存在仓库中。除非另有说明，本网站的名称、标志和文本不受该许可证覆盖。',
        personalHeading: '个人数据',
        personalBefore: '见',
        personalLink: '隐私政策',
        personalAfter: '，了解网站收集什么以及如何控制。',
    },
    privacy: {
        title: '隐私政策',
        description: 'Postdot 网站收集什么、为什么收集，以及如何控制。',
        updated: '2026年10月23日',
        introFirst:
            '本政策适用于 postdot.app 上的 Postdot 网站和文档。自托管部署只有在管理员启用且选择了跟踪器后，才会发送浏览器错误报告。',
        introBefore: '关于软件本身，请看',
        introLinkFirst: '应用数据与隐私',
        introMiddle: ' 和 ',
        introLinkSecond: '删除应用数据',
        introAfter: '。你的部署运营方提供自己的政策，并处理相关数据请求。',
        responsibleHeading: '谁负责',
        responsibleAfter: ' 发布本站，并对这里描述的数据负责。联系方式：',
        audienceHeading: '访问测量',
        audienceBefore: '本站使用 ',
        audienceAfter:
            ' 测量访问。这项测量不设置 Cookie，不跨站跟踪你，也不保留能指向你的标识符。它遵循浏览器的“请勿跟踪”设置，只用来知道哪些页面被阅读了。',
        errorHeading: '浏览器错误报告',
        errorBefore: '本站向发布方运营的跟踪器发送有限的浏览器错误报告。遵循“请勿跟踪”。见',
        errorLink: '错误报告包含什么',
        errorAfter: '。',
        replayHeading: '会话回放与热图（仅在你允许时）',
        replayFirst:
            '如果你接受全部，或在 Cookie 设置中开启 Analytics，大约 15% 的会话可能会用同一部署录制下来：页面浏览、点击、滚动和鼠标移动。你输入的文本在离开浏览器前会被遮蔽。录制只用来找出令人困惑的页面，不会共享。如果你拒绝或不作答，这些都不会运行。',
        replayBefore: '你的选择保存在名为 ',
        replayAfter: ' 的 Cookie 中，为期 12 个月。你可随时更改：',
        feedbackHeading: '页面反馈',
        feedbackBody:
            '当你在文档页面末尾发送反馈时，你的留言和评分会由一个 GitHub App 以评论形式公开张贴到 Postdot 仓库的 GitHub 讨论中。请不要包含个人信息。GitHub 会按其自身隐私声明处理这些内容。浏览器本地存储中的一条标记会记住你已经评过分。',
        hostingHeading: '托管',
        hostingBefore: '本站由 ',
        hostingAfter:
            ' 提供服务。和任何托管方一样，它会处理技术请求数据（例如你的 IP 地址），以交付页面并保护服务。',
        rightsHeading: '你的权利',
        rightsBody:
            '你可以通过上面的联系渠道，要求访问、更正或删除关于你的数据，并反对对其进行处理。如果你位于欧盟，你也可以向你的数据保护机构投诉（在法国是 CNIL）。',
    },
    consent: {
        intro: {
            title: '帮助我们改进此网站？',
            body: '访问计数是匿名的且始终开启。经您允许，我们还会研究访问样本，并隐藏您输入的任何内容。',
            privacyLink: '隐私',
            allow: '允许',
            decline: '拒绝',
            choose: '选择',
        },
        settings: {
            title: '您的隐私',
            body: '选择此网站上可以运行的内容。您可以随时更改。',
            privacyLink: '隐私政策',
            save: '保存选择',
        },
        categories: {
            essential: {
                label: '必要',
                description: '保持网站运行并记住您的选择。',
                details:
                    '将此选择存储在名为 postdot-consent 的 Cookie 中 12 个月，并将您的主题和页面评分存储在浏览器中。任何内容都不会离开您的设备。',
            },
            analytics: {
                label: '分析',
                description: '帮助我们了解读者如何浏览网站，以便改进。',
                details:
                    '在我们自己的分析服务器上分析访问样本，隐藏所有输入的文本。匿名访问计数不需要同意且不使用 Cookie；两种情况下都保持开启。',
            },
        },
    },
}

export default copy
