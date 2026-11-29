# nobunaga-shinsen-optimizer

信長の野望 真戦 端末内編成最適化エンジン — 第0工程（性能検証試作 bench-v0.1）。

- `dist/shinsen-bench.html` … iPhone/iPad で実行する検証ページ（単一ファイル・外部通信なし）
- `src/` … エンジン(`engine.js`)・単体テスト(`tests.js`)・Worker・UI。`node build.js` で dist を再生成
- `tests/run.js` … 単体テスト（`node tests/run.js`）。`tests/browser.js` … Playwrightでの自動実行。`tests/browser-cancel.js` … 測定系（中断・通信遮断）の確認、`tests/browser-share.js` … 共有・エラー記録の確認、`tests/browser-fallback.js` … Worker不可環境の退避確認、`tests/browser-p06-side.js` … Workerイベント非発火環境でのP06判定
- `results/` … PC(ヘッドレスChromium)での測定JSON。**実機測定ではない**
- `REPORT.md` … 実装内容・検証結果・未解決事項

戦闘式・データは合成の仮置きで、実ゲームの再現精度を示すものではありません。探索パラメータは性能測定の基準として固定（実機測定後に改善設計）。

## 実機測定用の公開(GitHub Pages)
`docs/index.html` は `dist/shinsen-bench.html` と同一（`node build.js` で両方を生成）。Settings → Pages で Source=`Deploy from a branch`、Branch=`main` / フォルダ=`/docs` を選ぶと、検証ページだけが `https://km96r6gn5r-sv.github.io/nobunaga-shinsen-optimizer/` で公開される（ソースや測定JSONは公開対象外のフォルダ）。ただしリポジトリがPrivateの場合、Pagesの利用可否はGitHubのプランに依存する。
