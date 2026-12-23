import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot：自托管社交媒体调度工具',
        description:
            '在一个开源的自托管应用中，按渠道编写、适配和安排帖子。单个 Docker 镜像，支持 SQLite 或 PostgreSQL，并为智能体提供 CLI、API 和 MCP。',
    },
    header: {
        skipToContent: '跳到内容',
        primaryNavigation: '主导航',
        home: 'Postdot 首页',
        menu: '菜单',
        install: '安装',
        product: '产品',
        alternatives: '替代品',
        blog: '博客',
        documentation: '文档',
    },
    languageMenu: {
        label: '选择语言',
    },
    footer: {
        home: 'Postdot 首页',
        documentationLinks: '文档链接',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studio 巡览',
            forAgents: '面向智能体',
            questions: '问题',
            publishingWorkflows: '发布工作流',
            alternatives: '替代品',
            blog: '博客',
        },
        guides: {
            heading: '指南',
            installation: '安装',
            apiAndCli: 'API 与 CLI',
            operations: '运维',
            stability: '稳定性',
            help: '获取帮助',
        },
        otherProjects: {
            heading: '其他项目',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: '找到 Postdot',
        },
        onNetwork: label => `${label} 上的 Postdot`,
        bottom: {
            openSource: '开源',
            legalNotice: '法律声明',
            privacy: '隐私',
            cookieSettings: 'Cookie 设置',
        },
    },
    hero: {
        titleFirst: '社交发布。',
        titleSecond: '为你和你的智能体准备。',
        intro: '写下下一条帖子，或让智能体替你准备。审查内容，适配每个目标渠道，管理即将发布的内容。',
        primaryCta: '自托管 Postdot',
        secondaryCta: '浏览文档',
        releaseSuffix: '单个 Docker 镜像，支持 Linux AMD64 和 ARM64。',
        releasePillAria: (version, released) =>
            `Postdot ${version} 发行说明${released ? `，发布于 ${released}` : ''}`,
        channelsAria: '支持的渠道',
        channelsMore: '另外20个',
        newIn: version => `v${version} 的新内容`,
    },
    steps: {
        heading: '开始使用 Postdot。',
        items: [
            {
                title: '安装',
                summary: '一个 Docker 镜像。您的帖子和媒体保留在您备份的卷中。',
            },
            {
                title: '连接渠道',
                summary: '二十六个内置网络，外加手动和自定义 HTTP 渠道。',
            },
            {
                title: '撰写和排期',
                summary: '为每个渠道调整文本、媒体和时间，然后关注日历和队列。',
            },
            {
                title: '让代理起草',
                summary: '给您的代理一个范围受限的密钥，为您准备待审核的草稿。',
            },
        ],
    },
    agent: {
        heading: '带上您的代理。',
        description: '连接您的代理，并选择它可以起草的项目。',
        linkLabel: '连接您的代理',
        logosAria: '您可以连接的代理',
        more: '等',
        ask: '根据我们的潮汐文章起草周五的帖子。',
        answer: '好了，草稿正等你审阅。',
    },
    product: {
        ariaLabel: '查看 Postdot Studio 的三个视图',
        exampleSuffix: '，使用示例项目',
        darkExampleSuffix: '，深色模式，使用示例项目',
        tabs: {
            label: 'Studio 视图',
            compose: '撰写',
            queue: '队列',
            calendar: '日历',
        },
        views: {
            compose: {
                label: '准备下一篇发布。',
                description: '准备一条帖子，适配每个目标渠道。',
                alt: 'Postdot Studio 正在编辑帖子，并显示各目标渠道的预览',
            },
            queue: {
                label: '清楚什么即将发出。',
                description: '跟踪已就绪、已安排或需要处理的内容。',
                alt: 'Postdot 发布队列，显示各渠道状态和排期时间',
            },
            calendar: {
                label: '为接下来腾出空间。',
                description: '查看未来一周的发布安排。',
                alt: 'Postdot 发布日历，显示发布排期',
            },
        },
    },
    usage: {
        heading: '连接你的工具。',
        intro: '使用 CLI、API、MCP 或 n8n，与 Studio 处理同一批发布。',
        available: '可用',
        future: '未来',
        studio: {
            description: '在浏览器中编写、审查和排期。',
            indexLabel: '动手实操。',
            alt: 'Postdot Studio：正在编辑帖子，并显示 X 预览',
        },
        mcp: {
            description: '把你的智能体连接到你的部署。',
            prompt: '准备下周的帖子。',
        },
        n8n: {
            description: '从工作流创建草稿。',
            medium: '工作流集成',
        },
        cli: {
            description: '从脚本和智能体管理发布。',
            terminalTitle: 'postdot：终端',
            replayLabel: '重播终端动画',
            terminalAria: '示意终端，显示 CLI 帮助的一段摘录',
            readyAria: '示意终端，显示 CLI 帮助的一段摘录',
            inputLabel: '示意终端，显示 CLI 帮助的一段摘录',
        },
        skills: {
            title: '智能体技能',
            description: '安装配置与发布说明。',
            review: '审查',
            schedule: '排期',
            publishFirst: '发布',
            publishSecond: '，用 Postdot。',
        },
        mobile: {
            title: '移动端',
            description: '随身携带你的工作区。',
        },
        note: {
            mobilePlanned: '移动客户端正在规划中。',
        },
    },
    capabilities: {
        heading: '容纳每个项目。',
        intro: '你的内容、媒体和协作者，各有其位。',
        projects: {
            titleFirst: '分开的项目。',
            titleSecond: '把人聚在一起。',
            text: '工作区汇集你的人员和项目。每个项目都有自己的帖子、渠道和媒体，访问权限由你控制。',
        },
        media: {
            titleFirst: '你的媒体。',
            titleSecond: '为下一条帖子就绪。',
            text: '把图片和视频保存在资料库中。使用本地存储，或连接你的 S3 兼容存储桶。',
        },
        channels: {
            titleFirst: '内置渠道。',
            titleSecond: '也有自定义选项。',
            caption: '已连接、手动或自定义。',
        },
        expression: {
            title: '做成你的样子。',
            yourWords: '用你的话，',
            yourWay: '按你的方式。',
            caption: '文本、表情符号和媒体。工具会适配网络。',
        },
        languages: {
            ariaLabel: '提供 21 种语言版本。阿拉伯语、波斯语和乌尔都语从右向左书写',
            caption: '21 种语言。阿拉伯语、波斯语和乌尔都语从右向左书写。',
        },
    },
    faq: {
        heading: '常见问题。',
        items: [
            {
                question: '我可以连接哪些目标渠道？',
                answer: 'Bluesky、Mastodon、Misskey、X、LinkedIn、Facebook、Instagram、YouTube、Telegram、Discord、Slack、DEV.to、Ghost、Hashnode、WordPress、Matrix、Discourse、Pixelfed、TikTok、Threads、Reddit、Medium、Pinterest、Lemmy、Nostr 和 Micropub，还有手动和自定义 HTTP 目标渠道。各网络支持的内容和账号要求，请查看连接指南。',
            },
            {
                question: '连接这些网络需要开发者账号吗？',
                answer: '有些平台要求你自己提交开发者应用或提供 API 凭据。它们的访问规则和收费适用于你的部署。每个网络的接入步骤都写在连接指南中。',
            },
            {
                question: '每个网络可以用不同的内容吗？',
                answer: '可以。给每个渠道单独的文本、媒体和排期。你可以独立调整某个渠道的版本，不影响原帖和已发布的任何版本。',
            },
            {
                question: '不用智能体能用 Postdot 吗？',
                answer: '可以。在 Studio 中编写、审查和排期帖子。如果想让助手帮忙起草，请管理员启用带托管模型或本地模型的 Assistant。你也可以通过 MCP、CLI 或 API 连接自己的智能体。',
            },
            {
                question: '智能体创建的草稿会自动发布吗？',
                answer: '未排期的草稿会留在队列中等待审查。排期和投递需要单独的操作和权限。仅可创建草稿的 API 密钥能让智能体准备内容，但没有发布权限。',
            },
            {
                question: '人们如何登录？',
                answer: '使用密码，如果开启了双因素认证，还要输入验证器应用的代码，或者使用通行密钥(passkey)。管理员可以要求所有人启用双因素认证，也可以从 Studio 接入你自己的身份提供商，例如 Authentik 或 Keycloak，无需改动部署。默认通过邀请加入，除非管理员通过单点登录启用自动建号。',
            },
            {
                question: '以后可以换数据库或媒体存储吗？',
                answer: '可以。镜像中包含工具，可在 SQLite 与 PostgreSQL 之间转移部署，也可在本地存储与 S3 兼容存储之间转移媒体。先停掉服务器再按转移指南操作，只改设置不会移动已有数据。',
            },
            {
                question: '出问题了怎么办？',
                answer: '如果你负责管理 Postdot，可以在 Studio 的“诊断”中检查数据库、存储、邮件、登录提供商和平台，并查看最近失败了什么。提交 bug 报告时可以附带不含密钥和内容的报告。若要收集追踪和日志，可选择发送到你的 OpenTelemetry 收集器。',
            },
            {
                question: '如何更新和备份部署？',
                answer: '更新前先看发布说明。备份数据库、媒体和部署密钥。安装与运维指南按存储方案分别介绍了步骤。',
            },
        ],
    },
    closing: {
        heading: '在您自己的服务器上运行 Postdot。',
        text: '一个 Docker 镜像，支持 SQLite 或 PostgreSQL，媒体存放在您备份的卷中。CLI、API 和 MCP 已为您的智能体准备就绪。',
        agentLabel: '或者交给你的代理',
        copy: '复制',
        copied: '已复制',
    },
}

export default copy
