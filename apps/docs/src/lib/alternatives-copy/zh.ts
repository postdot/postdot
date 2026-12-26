import type { AlternativesTexts } from './types'

const texts: AlternativesTexts = {
    groupTitles: ['规划与协作', '连接与自动化', '所有权与运维'],
    dimensions: {
        organization: '项目与工作区',
        sharing: '共享目标渠道',
        manual: '手动目标渠道',
        people: '用户与权限',
        review: '审阅与批准',
        editor: '图片编辑器',
        apps: '手机应用',
        networks: '网络与格式',
        languages: '界面语言',
        agents: '智能体与 API',
        n8n: 'n8n 集成',
        insights: '分析与互动',
        model: '软件与商业模式',
        hosting: '部署',
    },
    postdotTexts: {
        organization: '包含项目、分组和按项目限制访问的工作区。',
        sharing: '一个渠道和一次连接可在多个项目间复用，共享节奏并占用时段。',
        manual: '准备、排期并记录由你亲自交付的发布。',
        people: '工作区所有者、管理员或成员；项目所有者、编辑者或读者；分组与邀请。',
        review: '在有权限的成员决定前暂停发布的审批机制，以及面向无账号客户的有时效审阅链接。',
        editor: '编辑器支持图层、已保存的设计、模板和绘图工具，智能体也可通过 API、CLI 和 MCP 使用。',
        apps: '连接到您自己安装实例的 Android 应用，随每个版本以 APK 提供；尚未上架应用商店。',
        networks:
            '内置 26 个网络，涵盖 Bluesky、Mastodon 和 X 到博客、论坛、订阅源与聊天工具，另有手动和自定义 HTTP 目标渠道；格式因提供方而异。',
        languages: 'Studio 提供 21 种界面语言，包括从右向左布局的阿拉伯语、波斯语和乌尔都语。',
        agents: 'CLI、HTTP API、MCP 和智能体技能，以及 Studio 内使用你所连接模型的助手。',
        n8n: '面向自托管 n8n 的社区节点：列出项目和渠道，创建文本草稿并读取发布。',
        insights:
            '每次发布的投递历史、已保存的互动数据，以及在平台支持分享时的评论收件箱，例如 Bluesky、Mastodon、X、LinkedIn、Facebook、Instagram 和 DEV.to。',
        model: 'AGPL-3.0-only 应用，没有付费版本，也没有按席位授权。',
        hosting:
            '单个应用服务。SQLite 或 PostgreSQL；本地存储或兼容 S3 的存储，可独立选择。使用 SQLite 时，可在 Studio 中创建和恢复备份。',
    },
    alternatives: {
        postiz: {
            angle: '围绕相同目标渠道规划多个分离的项目',
            summary: '对比两个免费调度工具在项目访问、渠道复用、手动发布、报告和自动化方面的表现。',
            postdotFit: [
                '在多个项目间复用同一个目标渠道，无需复制它的连接。',
                '把手动提交和自动发布并排排期。',
                '在有人批准前暂停发布，并把一切运行在同一个容器中。',
            ],
            otherFit: [
                '发布到 Postdot 未覆盖的目标渠道，例如 Google Business Profile、Twitch、Tumblr 和 VK。',
                '在更多网络上跟踪账号级分析。',
                '选择托管的云服务，而不是自己运营部署。',
            ],
            values: {
                organization: ['渠道按客户分组的组织。'],
                sharing: ['每个渠道最多属于一个客户分组。'],
                manual: ['未确认。'],
                people: ['User、Admin 和 Super Admin 角色。自托管部署包含团队成员。'],
                review: ['带评论的公开预览链接。排期仍是独立操作；批准不是阻塞状态。'],
                editor: ['内置设计编辑器；自托管安装需要自备 Polotno 密钥。'],
                apps: ['未确认。'],
                networks: [
                    '文档记录了超过 30 个目标渠道，包括 Google Business Profile、Twitch、Kick、Tumblr 和 VK。',
                ],
                languages: ['在当前启用的语言环境配置中提供英语、法语、西班牙语、德语和其他语言。'],
                agents: ['CLI、REST API 和 MCP，并有智能体配置指南。'],
                n8n: ['从 n8n 工作流排期发布的社区节点。'],
                insights: ['针对受支持的网络和账号类型，提供按账号和按帖子的分析。'],
                model: ['自托管 AGPL 应用和付费云套餐。'],
                hosting: [
                    '自托管需要 PostgreSQL、Redis 和 Temporal，内存至少 2 GB，建议 8 GB；也提供云服务。',
                ],
            },
        },
        mixpost: {
            angle: '免费版应用中的工作区、语言和集成',
            summary:
                '看看哪些功能属于 Mixpost Lite，哪些需要 Pro，以及 Postdot 如何处理团队、提供方和集成。',
            postdotFit: [
                '在同一个免费应用里使用文档记录的 26 个提供方连接。',
                '把项目、共享目标渠道和手动渠道放在一起。',
                '使用 21 种 Studio 语言，并无需购买付费版本即可访问 CLI、API 和 MCP。',
            ],
            otherFit: [
                '使用 Pro 的多步审批链和高级报告。',
                '发布到 Postdot 未覆盖的 Google Business Profile。',
                '选择其商业支持、云服务或 Enterprise SaaS 功能。',
            ],
            values: {
                organization: ['核心的规划和媒体管理功能。', '面向客户和品牌的多租户工作区。'],
                sharing: ['未确认。', '工作区相互隔离；项目间复用渠道未得到确认。'],
                manual: ['未确认。', '未确认。'],
                people: ['定价页把团队协作放在 Pro 中。', '各工作区的用户、角色和批准权限。'],
                review: ['批准工作流列在 Pro 中。', '带审阅评论和活动历史的批准工作流。'],
                editor: ['未确认。', '未确认。'],
                apps: ['未确认。', '未确认。'],
                networks: [
                    'Facebook 页面、X、Mastodon、Bluesky 和 Pixelfed。',
                    '十二个网络，增加了 Instagram、LinkedIn、Threads、YouTube、TikTok、Pinterest 和 Google Business Profile。',
                ],
                languages: [
                    '多语言界面列在 Pro 中。',
                    '多种界面语言，包括英语、法语、西班牙语和德语；按用户设置偏好。',
                ],
                agents: [
                    '智能体指南明确排除了 Lite 的智能体访问。',
                    '自托管 Pro 包含 MCP、CLI 和 REST API。',
                ],
                n8n: ['未确认。', 'API 文档包含 n8n 社区节点。'],
                insights: ['基础分析。', '高级分析和互动收件箱。'],
                model: [
                    '免费公开仓库，自版本 3 起采用 AGPL-3.0。',
                    '一次性 $299 商业许可证；一年更新，购买版本可长期使用。',
                ],
                hosting: [
                    '自托管：Docker、PHP 安装或已有 Laravel 应用。',
                    '自托管商业应用；另有独立的云套餐。',
                ],
            },
        },
        postfast: {
            angle: '你自己的发布空间，或托管服务',
            summary:
                '在项目组织、团队批准、智能体访问、n8n 和账号限制方面，对比 postfa.st 上的托管产品。',
            postdotFit: [
                '运营这个应用，并自己决定如何存储数据和媒体。',
                '在项目间复用渠道，并把手动目标渠道纳入计划。',
                '添加账号、成员和项目，没有按数量计费的套餐限制。',
            ],
            otherFit: [
                '从托管服务和预配置的平台连接开始。',
                '要求发布前处于“已批准”状态，并可调团队权限。',
                '使用带发布、媒体和分析操作的已验证 n8n 节点。',
            ],
            values: {
                organization: ['为账号、日历、内容和成员隔离的工作区。'],
                sharing: ['每个工作区都有自己的账号和内容。'],
                manual: ['未确认。'],
                people: ['Admin、Editor 和 Client 角色，按用户设权限；受邀审阅者计入工作区限额。'],
                review: ['只有已批准的发布才会被发出。这一关卡适用于由人或集成创建的发布。'],
                editor: ['可导入 Canva 设计；是否有内置编辑器尚未确认。'],
                apps: ['iOS 和 Android 原生应用。'],
                networks: [
                    '宣称有 11 个网络，包括 YouTube、TikTok、Pinterest、Threads 和 Google Business Profile。',
                ],
                languages: ['未确认。'],
                agents: ['REST API、MCP 和面向 AI 客户端的托管连接器。'],
                n8n: ['面向 n8n Cloud 和自托管 n8n 的已验证节点，包括发布、分析和媒体上传 URL。'],
                insights: ['分析和社交收件箱；覆盖范围取决于套餐和平台。'],
                model: ['托管订阅套餐，带账号、空间、用户和队列配额。'],
                hosting: ['托管的 PostFast 服务；运营方不部署发布应用。'],
            },
        },
    },
}

export default texts
