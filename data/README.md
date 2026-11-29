# データ登録の手引き（registry-0.1 / report-0.1）

実ゲームのデータは**公開許諾・ゲーム内表示で確認できた範囲だけ**を、自分で入力する。他サイトの表やデータの一括転載はしない。

## 武将・戦法（`registry-template.json`）
- `meta`: 地域・シーズン・ゲーム版・出典・調査日は必須。合成データは `synthetic:true`。
- すべての武将・戦法に `tier`（根拠区分）と `source`（出典）。区分:
  `official`(ゲーム内表示) / `verified`(実戦報で独立検証・承認済み) / `measured`(第三者実測) / `assumption`(仮定) / `unverified`(未確認)。
- **既定でシミュレーションに採用するのは official / verified / measured のみ**。assumption / unverified の戦法は計算から除外され、除外一覧に理由つきで出る。
- 計算エンジンが解釈できない効果は `{"t":"unsup"}` と `text`（ゲーム内説明文）で登録し、`status:"unsupported"`。計算には入らず「除外」と表示される（無効果として計算されない）。
- 武将の能力値は「シミュレーション時の実効値（レベル・配分後）」を入れる。`innate` は固有戦法ID。追加戦法として使える戦法には `extra:true`、固有専用の戦法は付けない。

## 戦報（`sample-synthetic-report.json` は合成の例）
- `source.consent:true` と `source.anonymized:true`（名前・一門名・サーバーIDなどを削除）が実戦報には必須。
- `events[]`: 1回の攻撃ごとに `kind`(normal/phys/strat)、攻撃側の `atk/def/int/troops`、`atkType/dstType`、観測ダメージ `value`、`clean`（バフ・デバフ・状態・不明要素が無いと確認できた場合のみ true）。
- 比較は clean な観測だけ。式を「検証済み」に昇格させるには、実戦報30件以上で加重絶対誤差10%以下が必要で、昇格は**提案のみ**（監督の承認で確定）。合成戦報は昇格の根拠にならない。
