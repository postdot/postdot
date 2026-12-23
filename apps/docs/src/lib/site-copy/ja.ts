import type { SiteCopy } from './types'

const copy: SiteCopy = {
    meta: {
        title: 'Postdot: セルフホスト型ソーシャルメディアスケジューラ',
        description:
            'オープンソースのセルフホスト型アプリ1つで、チャンネルごとに投稿を作成、調整、予約します。Dockerイメージ1つ、SQLiteまたはPostgreSQL、エージェント向けのCLI、API、MCPを備えます。',
    },
    header: {
        skipToContent: '本文へスキップする',
        primaryNavigation: 'メインナビゲーション',
        home: 'Postdotホーム',
        menu: 'メニュー',
        install: 'インストール',
        product: '製品',
        alternatives: '比較',
        blog: 'ブログ',
        documentation: 'ドキュメント',
    },
    languageMenu: {
        label: '言語を選択する',
    },
    footer: {
        home: 'Postdotホーム',
        documentationLinks: 'ドキュメントリンク',
        postdot: {
            heading: 'Postdot',
            studio: 'Studio',
            studioTour: 'Studioツアー',
            forAgents: 'エージェント向け',
            questions: '質問',
            publishingWorkflows: '公開ワークフロー',
            alternatives: '比較',
            blog: 'ブログ',
        },
        guides: {
            heading: 'ガイド',
            installation: 'インストール',
            apiAndCli: 'APIとCLI',
            operations: '運用',
            stability: '安定性',
            help: 'ヘルプ',
        },
        otherProjects: {
            heading: 'その他のプロジェクト',
            solarIcons: 'Solar Icons',
            ratelock: 'RateLock',
        },
        findPostdot: {
            heading: 'Postdotを探す',
        },
        onNetwork: label => `${label} のPostdot`,
        bottom: {
            openSource: 'オープンソース',
            legalNotice: '法的情報',
            privacy: 'プライバシー',
            cookieSettings: 'Cookie設定',
        },
    },
    hero: {
        titleFirst: 'ソーシャル公開を。',
        titleSecond: 'あなたとエージェントのために。',
        intro: '次の投稿を書くか、エージェントに準備させます。内容を確認し、配信先ごとに調整して、公開されるものを管理します。',
        primaryCta: 'Postdotをセルフホストする',
        secondaryCta: 'ドキュメントを見る',
        releaseSuffix: 'Linux AMD64およびARM64向けのDockerイメージです。',
        releasePillAria: (version, released) =>
            `Postdot ${version} リリースノート${released ? `、${released} リリース` : ''}`,
        channelsAria: 'サポートされているチャンネル',
        channelsMore: '他20件',
        newIn: version => `v${version} の新機能`,
    },
    steps: {
        heading: 'Postdotを始めましょう。',
        items: [
            {
                title: 'インストール',
                summary:
                    'Dockerイメージ1つ。投稿とメディアはバックアップするボリュームに残ります。',
            },
            {
                title: 'チャンネルを接続',
                summary: '26の組み込みネットワークに加え、手動およびカスタムHTTPチャンネル。',
            },
            {
                title: '作成してスケジュール',
                summary:
                    'チャンネルごとにテキスト、メディア、時間を調整し、カレンダーとキューを確認。',
            },
            {
                title: 'エージェントに下書きさせる',
                summary:
                    'エージェントにスコープ付きキーを渡して、レビュー用の下書きを準備させます。',
            },
        ],
    },
    agent: {
        heading: 'エージェントを連れてきてください。',
        description: 'エージェントを接続し、下書きを作成できるプロジェクトを選択します。',
        linkLabel: 'エージェントを接続',
        logosAria: '接続できるエージェント',
        more: 'など',
        ask: '潮汐の記事から金曜日の投稿を下書きして。',
        answer: 'できました。下書きが確認を待っています。',
    },
    product: {
        ariaLabel: 'Postdot Studioの3つのビューを見る',
        exampleSuffix: '、サンプルプロジェクトを使用',
        darkExampleSuffix: '、ダークモード、サンプルプロジェクトを使用',
        tabs: {
            label: 'Studioビュー',
            compose: '作成',
            queue: 'キュー',
            calendar: 'カレンダー',
        },
        views: {
            compose: {
                label: '次の公開を準備します。',
                description: '投稿を1つ準備します。配信先ごとに調整します。',
                alt: '配信先プレビュー付きで投稿を作成するPostdot Studio',
            },
            queue: {
                label: '何が配信されるかを確認します。',
                description: '準備済み、予約済み、対応が必要なものを追跡します。',
                alt: '配信先の状態と予約時刻を表示するPostdot公開キュー',
            },
            calendar: {
                label: '次の予定のために余白を確保します。',
                description: '今週の公開予定を横断して確認します。',
                alt: '公開スケジュールを表示するPostdot公開カレンダー',
            },
        },
    },
    usage: {
        heading: 'ツールと連携します。',
        intro: 'CLI、API、MCP、n8nを使って、Studioと同じ公開を扱います。',
        available: '利用可能',
        future: '今後対応',
        studio: {
            description: 'ブラウザで作成、確認、予約します。',
            indexLabel: '実作業のために。',
            alt: 'Postdot Studio: Xプレビュー付きで投稿を作成',
        },
        mcp: {
            description: 'エージェントをインストール環境に接続します。',
            prompt: '来週の投稿を準備してください。',
        },
        n8n: {
            description: 'ワークフローから下書きを作成します。',
            medium: 'ワークフロー連携',
        },
        cli: {
            description: 'スクリプトとエージェントから公開を管理します。',
            terminalTitle: 'postdot: ターミナル',
            replayLabel: 'ターミナルアニメーションを再生する',
            terminalAria: 'CLIヘルプの一部を表示するターミナルの例です',
            readyAria: 'CLIヘルプの一部を表示するターミナルの例です',
            inputLabel: 'CLIヘルプの一部を表示するターミナルの例です',
        },
        skills: {
            title: 'エージェントスキル',
            description: 'セットアップと公開の手順をインストールします。',
            review: '確認する',
            schedule: '予約する',
            publishFirst: '公開する',
            publishSecond: 'Postdotで。',
        },
        mobile: {
            title: 'モバイル',
            description: 'ワークスペースを携帯します。',
        },
        note: {
            mobilePlanned: 'モバイルクライアントは計画中です。',
        },
    },
    capabilities: {
        heading: 'あらゆるプロジェクトの余地があります。',
        intro: 'コンテンツ、メディア、協力者それぞれに居場所があります。',
        projects: {
            titleFirst: 'プロジェクトを分けます。',
            titleSecond: '人を集めます。',
            text: 'ワークスペースにはメンバーとプロジェクトをまとめます。各プロジェクトには独自の投稿、チャンネル、メディアがあり、アクセスを制御できます。',
        },
        media: {
            titleFirst: 'あなたのメディアを。',
            titleSecond: '次の投稿のために準備します。',
            text: '画像と動画をライブラリに保持します。ローカルストレージを使うか、S3互換バケットを接続します。',
        },
        channels: {
            titleFirst: '標準チャンネルを備えます。',
            titleSecond: 'カスタムオプションもあります。',
            caption: '接続済み、手動、カスタムです。',
        },
        expression: {
            title: '自分らしく仕上げます。',
            yourWords: 'あなたの言葉を、',
            yourWay: 'あなたのやり方で。',
            caption: 'テキスト、絵文字、メディアです。ツールはネットワークに合わせます。',
        },
        languages: {
            ariaLabel:
                '21言語で利用可能。アラビア語、ペルシア語、ウルドゥー語は右から左に書かれます',
            caption: '21言語。アラビア語、ペルシア語、ウルドゥー語は右から左に書かれます。',
        },
    },
    faq: {
        heading: 'よくある質問です。',
        items: [
            {
                question: 'どの配信先を接続できますか。',
                answer: 'Bluesky、Mastodon、Misskey、X、LinkedIn、Facebook、Instagram、YouTube、Telegram、Discord、Slack、DEV.to、Ghost、Hashnode、WordPress、Matrix、Discourse、Pixelfed、TikTok、Threads、Reddit、Medium、Pinterest、Lemmy、Nostr、Micropubに加え、手動配信先とカスタムHTTP配信先を接続できます。対応するコンテンツとアカウント要件は接続ガイドで確認してください。',
            },
            {
                question: 'ネットワークごとに開発者アカウントが必要ですか。',
                answer: '一部のプラットフォームでは独自の開発者申請またはAPI資格情報が必要です。そのアクセス規則と料金はお使いのインストール環境に適用されます。接続手順は各ネットワークの接続ガイドで説明します。',
            },
            {
                question: 'ネットワークごとに内容を変えられますか。',
                answer: 'はい。各チャンネルに独自のテキスト、メディア、スケジュールを設定できます。元の投稿や公開済みのバージョンとは独立に、チャンネル版を調整できます。',
            },
            {
                question: 'エージェントなしでPostdotを使えますか。',
                answer: 'はい。Studioで投稿を作成、確認、予約できます。下書きの支援が必要な場合は、管理者にホスト型またはローカルモデルでAssistantを有効にしてもらいます。MCP、CLI、APIで独自のエージェントを接続することもできます。',
            },
            {
                question: 'エージェントが作った下書きは自動で公開されますか。',
                answer: '予約されていない下書きは確認のためにキューに残ります。予約と配信にはそれぞれ別の操作と権限が必要です。下書き専用APIキーを使えば、エージェントは公開権限なしにコンテンツを準備できます。',
            },
            {
                question: 'サインインはどうしますか。',
                answer: 'パスワードに加え、2要素認証を有効にした場合は認証アプリのコード、またはパスキーでサインインします。管理者は全員に2要素認証を必須にし、デプロイメントを編集せずにAuthentikやKeycloakなどの独自のアイデンティティプロバイダをStudioから接続できます。シングルサインオンで自動アカウントを有効化しない限り、参加は招待制です。',
            },
            {
                question: '後でデータベースやメディアストレージを変更できますか。',
                answer: 'はい。イメージにはSQLiteとPostgreSQLの間でインストールを移行し、ローカルストレージとS3互換ストレージの間でメディアを移行するツールが含まれます。サーバーを停止して移行ガイドに従ってください。設定を変更するだけでは既存データは移行しません。',
            },
            {
                question: '動作しなくなったらどうしますか。',
                answer: 'Postdotを管理している場合は、Studioの診断を開いて、データベース、ストレージ、メール、サインインプロバイダ、プラットフォームを確認し、最近失敗した内容を確認できます。秘密情報やコンテンツを含まないレポートをバグレポートに添付できます。トレースとログを収集するには、OpenTelemetryコレクタへの送信をオプトインします。',
            },
            {
                question: 'インストール環境を更新してバックアップするにはどうしますか。',
                answer: '更新前にリリースノートを読んでください。データベース、メディア、デプロイメントのシークレットをバックアップします。手順はストレージ構成ごとのインストールガイドと運用ガイドで説明します。',
            },
        ],
    },
    closing: {
        heading: 'Postdotを自分のサーバーで実行します。',
        text: 'Dockerイメージ1つに、SQLiteまたはPostgreSQL、そしてバックアップするボリューム内のメディアが含まれます。CLI、API、MCPはエージェント向けに用意されています。',
        agentLabel: 'エージェントに任せることもできます',
        copy: 'コピー',
        copied: 'コピーしました',
    },
}

export default copy
