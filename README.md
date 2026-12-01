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

## 第1工程（検証ラボ）
- `dist/shinsen-input.html`（公開: `docs/input.html`）… 第5工程の入力基盤（所持管理・戦法データ・戦報登録・編成条件・iPhone向け性能測定）。外部通信なし。
- `dist/shinsen-lab.html`（公開: `docs/lab.html`）… データ登録・戦報比較・探索を端末内で実行する検証ラボ。
- `src/registry.js`（登録基盤）、`src/report.js`（戦報比較）、`src/search2.js`（探索方式の比較）。
- 基準: ブランチ `baseline-bench-v0.1`（コミット 8c0b663、ローカルタグ `bench-v0.1-baseline`）。`node tests/baseline-regression.js` で現行エンジンが基準と同一の結果を出すことを確認。
- `data/` … 登録のひな形・合成サンプル・手引き。`results/phase1/` … 探索方式の比較実験（`tools/experiment.js`）。
- テスト: `node tests/run.js`, `node tests/baseline-regression.js`, `node tests/phase1.js`, `node tests/phase1b.js`(再発防止), `node tests/browser-lab.js`
- 報告書: `REPORT-phase1.md`

## 第2工程（実データ導入・計算モデル）
- `src/evidence.js` … 公開資料(public-evidence-0.1)の取り込み（武将マスターと実効値の分離・全項目 unverified）と、公開実測との参考照合（相性・床・回復。昇格ゲート外）。
- 計算モデル: `E.MODEL_SETS['v1-baseline']`（基準・既定・不変）と `'v2-candidate'`（改善候補・全て未検証）。`E.rulesFor(id)` で取得。
- `data/public-evidence-1.json` … 公開資料収集 第1便（第三者資料の転記。公式確定・検証済みではない）。
- テスト: `node tests/phase2.js`。比較実験: `node tools/model-compare.js` → `results/phase2/`。
- 報告書: `REPORT-phase2.md`
- `data/NOTICE.md` … 公開資料の出典・性質・取り扱い。`data/next-collection-request.md` … 次便への依頼事項。

## 第3工程（研究モード・戦法レベル表）
- `src/levels.js` … 戦法のレベル表(補間しない)・版(調整前後)・出典間矛盾・ビルド(凸数/特性/大将技)のデータモデル。
- `src/catalog.js` … 研究用カタログ(catalog-0.1)の取り込みと研究モードのコンパイル・探索・仮定への感度。**研究モードは承認済みの推薦ではない**。
- 研究用資料(第2便など)は公開同梱しない: `data/private/`(.gitignore)に手元保管、検証ラボには貼り付けで読み込む(保存しない)。テストは架空資料 `tests/fixtures/mini-evidence2.js`。
- テスト: `node tests/phase3.js`。報告書: `REPORT-phase3.md`

## 第4工程（監査対応・効果処理基盤・特性/凸数）
- `src/traits.js` … 武将特性・凸数（差分資料の結合、凸数ごとの有効化、兵種レベル、配分点、研究モードへのコンパイル）。
- エンジンの研究用基盤: イベント発行/反応・状態(スタック/消費)・対象集合ID・反応の深さ制限（既定の挙動は不変）。
- 研究用資料(第2便・第3便)は公開同梱禁止: `data/private/`(.gitignore)。テストは架空資料 `tests/fixtures/`。
- テスト: `node tests/phase4.js`。報告書: `REPORT-phase4.md`

## 第5工程（P0追加監査・入力基盤）
- 兵種ボーナス整合を双方のキーで比較（兵器は比較対象外と明示）／編成群は完全な `sides` からだけ確認（任意の `groupKey`・不完全な武将情報は不可）／戦報と計算条件（戦法Lv・版・凸数・特性）が合わなければ比較不可。
- 入力基盤: `src/holdings.js`（所持）、`src/tacticdata.js`（戦法データ）、`src/reportio.js`（戦報）、`src/constraints.js`（編成条件・評価目的）、`src/input.js`＋`input-template.html`（画面）。
- テスト: `node tests/phase5.js`、`node tests/browser-input.js`（`NODE_PATH=$(npm root -g)`）。報告書: `REPORT-phase5.md`
