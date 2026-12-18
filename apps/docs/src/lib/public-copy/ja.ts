import type { PublicCopy } from './types'

const copy: PublicCopy = {
    editorial: {
        sections: {
            blog: {
                title: 'ブログ',
                description: '測定結果、公開ワークフロー、Postdotの背後にある選択です。',
            },
            alternatives: {
                title: '比較',
                description:
                    'ソーシャルメディア公開ツールを、ワークフロー、チーム、連携、所有形態で比較します。',
                indexTitle: 'ソーシャルメディア公開ツールの比較',
                indexDescription:
                    'プロジェクト、共有チャンネル、チーム、言語、自動化、プラットフォーム、所有形態について、PostdotとPostiz、Mixpost、PostFastを比較します。',
            },
            features: {
                title: 'Postdotでの公開',
                description:
                    '手動チャンネルからエージェントワークフローまで、公開を1つのワークスペースにまとめます。',
            },
        },
        rssFeed: 'RSSフィード',
        readArticle: '記事を読む',
        readMore: '続きを読む',
        home: 'ホーム',
        breadcrumb: 'パンくずリスト',
        byAuthor: name => `${name} 著`,
        reviewed: '確認日: ',
        readAsMarkdown: 'Markdownとして読む',
        onThisPage: 'このページの内容',
        onThisPageLabel: 'このページの内容',
        installPostdot: 'Postdotをインストールする',
        comparisonTableLabel: '比較表',
        jumpsLabel: '比較セクション',
        whichToolFits: 'どのツールが合いますか。',
        atAGlance: '要点',
    },
    alternativesIndex: {
        intro: '公開の計画、配信先の共有、メンバーの管理、ツールの連携という作業について、PostdotとPostiz、Mixpost、PostFastを比較します。',
        vsTitle: name => `Postdot と ${name} の比較`,
        compareCta: name => `Postdotと${name}を比較する`,
        methodHeading: '同じ質問に、異なる判断を',
        methodFirst:
            'すべての比較では、プロジェクトとチーム、共有チャンネルと手動チャンネル、プラットフォーム対応、言語、自動化、所有形態、運用を扱います。その後、それらの違いが作業に与える影響を分析します。',
        methodSecond:
            'Postdotはワークスペース、プロジェクト、再利用可能なチャンネルを1つの公開計画にまとめます。協力者は英語、フランス語、スペイン語、ドイツ語で作業し、エージェントやn8nで下書きを準備し、手動公開を自動公開と並行して仕上げられます。',
        methodTryBefore: '',
        methodGuideLink: '初回の公開ガイド',
        methodTryMiddle: 'を読んでワークフローを試すか、',
        methodFeaturesLink: 'Postdotでの公開を見る',
        methodTryAfter: 'をしてください。',
    },
    comparison: {
        workflowFitHeading: 'どのツールがあなたのワークフローに合いますか。',
        choosePostdot: 'Postdotを選ぶのはこんな場合です',
        chooseFor: name => `${name} を選ぶのはこんな場合です`,
        tryHeading: '自分のマシンでPostdotを試します',
        tryBody:
            'Dockerコンテナ1つで、投稿とメディアを1つのボリュームに保持します。数コマンドでインストールし、手動チャンネルを追加して、アカウントを接続する前に次の投稿を計画できます。',
        tryInstall: 'Postdotをインストールする',
        tryNetworks: '対応ネットワーク',
        tryAlt: 'Postdot Studio: 4つのチャンネル向けに準備され、それぞれにプレビューがある1つの投稿',
        compareHeading: 'ワークフローを比較します',
        caption: '文書化された機能とエディションです。各セルは出典にリンクします。',
        scrollHint: 'エディションを比較するには表を横にスクロールします。',
        capability: '機能',
        source: '出典',
        sourceAria: (column, dimension) => `出典: ${column}、${dimension}`,
        matrixCaption: name => `Postdotと${name}: エディション別の機能です`,
        matrixAria: name => `${name} の機能比較です`,
        readingNote:
            '画面が狭い場合は表をスクロールして列を比較してください。「未確認」は、確認したドキュメントから確立できていない機能を示します。',
    },
    legalPage: {
        lastUpdated: '最終更新日',
    },
    legal: {
        title: '法的情報',
        description: 'Postdotサイトの発行者とホスティング情報です。',
        updated: '2026年10月23日',
        publisherHeading: '発行者',
        publisherBefore: 'ウェブサイト postdot.app は ',
        publisherAfter: ' によって発行されています。同氏が出版ディレクターも務めています。連絡先: ',
        hostingHeading: 'ホスティング',
        softwareHeading: 'ソフトウェアとコンテンツ',
        softwareBefore: 'PostdotはAGPL-3.0-onlyライセンスのオープンソースであり、ソースコードは ',
        softwareAfter:
            ' で公開されています。サードパーティのライセンスと通知はリポジトリに保持されています。このウェブサイトの名称、ロゴ、テキストは、特に記載がない限りそのライセンスの対象ではありません。',
        personalHeading: '個人データ',
        personalBefore: '',
        personalLink: 'プライバシーポリシー',
        personalAfter: ' で、ウェブサイトが収集する内容とその管理方法を確認できます。',
    },
    privacy: {
        title: 'プライバシーポリシー',
        description: 'Postdotサイトが収集する内容、その理由、管理方法です。',
        updated: '2026年10月23日',
        introFirst:
            '本ポリシーは、postdot.app のPostdotサイトとドキュメントに適用されます。セルフホスト型インストールは、管理者が有効にしトラッカーを選択した場合にのみ、ブラウザエラー報告を送信します。',
        introBefore: 'ソフトウェアについては、',
        introLinkFirst: 'アプリケーションデータとプライバシー',
        introMiddle: ' と ',
        introLinkSecond: 'アプリケーションデータを削除する',
        introAfter:
            ' を読んでください。お使いのインストール環境の運用者が独自のポリシーを提供し、データに関するリクエストに対応します。',
        responsibleHeading: '責任者',
        responsibleAfter: ' がサイトを発行し、ここに記載するデータの責任を負います。連絡先: ',
        audienceHeading: 'アクセス測定',
        audienceBefore: 'サイトは ',
        audienceAfter:
            ' で訪問を測定します。この測定ではCookieを設定せず、他サイトで追跡せず、個人を特定する識別子を保持しません。ブラウザのDo Not Track設定を尊重します。ページが読まれていることだけを知るために使います。',
        errorHeading: 'ブラウザエラー報告',
        errorBefore:
            'サイトは、発行者が運用するトラッカーに限定的なブラウザエラー報告を送信します。Do Not Trackを尊重します。',
        errorLink: 'エラー報告に含まれる内容',
        errorAfter: ' を参照してください。',
        replayHeading: 'セッションリプレイとヒートマップ(許可した場合のみ)',
        replayFirst:
            'すべて同意するか、Cookie設定でAnalyticsを有効にした場合、約15パーセントのセッションが同じインストール環境で記録される場合があります。ページビュー、クリック、スクロール、マウスの動きです。入力したテキストはブラウザから送信される前にマスクされます。記録は分かりにくいページを見つけるために使われ、共有されません。拒否した場合や回答しない場合は、何も実行されません。',
        replayBefore: '選択は名前が ',
        replayAfter: ' のCookieに12か月間保存されます。いつでも変更できます: ',
        feedbackHeading: 'ページへのフィードバック',
        feedbackBody:
            'ドキュメントページの末尾でフィードバックを送信すると、メッセージと評価がGitHub Appによって、PostdotリポジトリのGitHubディスカッションにコメントとして公開されます。個人情報は含めないでください。GitHubは独自のプライバシー声明に従って処理します。ブラウザのローカルストレージにあるメモが、ページを評価済みであることを覚えています。',
        hostingHeading: 'ホスティング',
        hostingBefore: 'サイトは ',
        hostingAfter:
            ' で配信されています。ホストと同様に、ページの配信とサービスの保護のために技術的なリクエストデータ(IPアドレスなど)を処理します。',
        rightsHeading: 'あなたの権利',
        rightsBody:
            '上記の連絡窓口を通して、ご自身のデータへのアクセス、訂正、削除を求め、その処理に異議を申し立てることができます。欧州連合にお住まいの場合は、データ保護当局(フランスではCNIL)に苦情を申し立てることもできます。',
    },
    consent: {
        intro: {
            title: 'サイトの改善にご協力いただけますか？',
            body: '訪問カウントは匿名で常に有効です。許可をいただければ、入力されたテキストをマスクした上で、訪問のサンプルも調査します。',
            privacyLink: 'プライバシー',
            allow: '許可',
            decline: '拒否',
            choose: '選択',
        },
        settings: {
            title: 'プライバシー',
            body: 'このサイトで何を実行できるかを選択してください。いつでも変更できます。',
            privacyLink: 'プライバシーポリシー',
            save: '選択を保存',
        },
        categories: {
            essential: {
                label: '必須',
                description: 'サイトを動作させ、選択を記憶します。',
                details:
                    'この選択をpostdot-consentというCookieに12か月間保存し、テーマとページの評価をブラウザに保存します。デバイスから何も送信されません。',
            },
            analytics: {
                label: '分析',
                description: '読者がサイトをどのように移動するかを把握し、改善に役立てます。',
                details:
                    '独自の分析サーバーで訪問のサンプルを分析し、入力されたすべてのテキストをマスクします。匿名の訪問カウントは同意もCookieも必要なく、どちらの場合も有効のままです。',
            },
        },
    },
}

export default copy
