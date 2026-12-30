# 変更履歴

0.x の間は、公開 API を互換性なく変更することがあります。

## 未リリース

### 追加

- ブラウザの画面から契約どおりに通信するための、Miyabi の `Command` を返す関数の生成（`--commands`）

### 変更

- 予約例の michi を 0.2.0（`2603e85`）に更新

## 0.1.0

最初のリリースです。

### 追加

- kensa の型定義を使う API 契約から OpenAPI 3.1 と Shiki・TypeScript の SDK を生成 ([#2](https://github.com/ks250206/keiyaku/pull/2))
- 本文なしの応答、応答ヘッダー、Bearer・API キー認証 ([#5](https://github.com/ks250206/keiyaku/pull/5))
- 操作ごとに型付けしたルート登録コードの生成（`--routes`）と、差し替え可能な送信関数 ([#6](https://github.com/ks250206/keiyaku/pull/6))

### 変更

- 対応する Shiki CLI を v0.14.1 に更新
- kensa を `2b01c38` に、予約例の michi を `e486c5f` に更新
- MIT ライセンスを明記
