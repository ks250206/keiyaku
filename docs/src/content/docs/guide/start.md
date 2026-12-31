---
title: 導入とはじめの一歩
description: Keiyaku の動作環境、shiki.toml と kensa のリビジョン整合、予約 API サンプルの実行、最初の契約定義と生成手順を解説します。
---

Keiyaku（契約）は、Shiki と [Kensa](https://ks250206.github.io/kensa/) で定義したひとつの API 契約から、OpenAPI 3.1 ドキュメントと Shiki・TypeScript のクライアントを生成するライブラリです。

## 動作環境

Keiyaku と生成スクリプトの実行には次のツールを使用します（Python は不要です）。

| ツール | バージョン・備考 | 用途 |
| --- | --- | --- |
| Shiki CLI | v0.14.1（Edition 2026、Linux x86_64） | 契約の型検査・実行・テスト・フォーマット |
| Git | 任意 | `kensa` などの Git 依存の取得 |
| Node.js / npm | Node.js 24 と npm | `scripts/generate.mjs` による SDK 生成と検証テスト |

## リポジトリの予約サンプルを試す

Keiyaku リポジトリには、会議室予約 API の完全なサンプル（`examples/booking`）が含まれています。リポジトリのルートで次を実行すると、契約定義・Shiki SDK・TypeScript SDK・OpenAPI 3.1 検証を一通り体験できます。

```sh
# 1. Shiki SDK とサンプルサーバーの動作確認（ポートを開かずインメモリ送信で実行）
shiki run examples/booking --locked
# => Shiki SDK OK

# 2. Node.js 側の検証ツールをインストールし、契約から全生成物を再生成・一括検証
npm ci
npm run generate
npm run check
```

予約サンプルには次の 2 つの操作が定義されています。

| 操作 ID | メソッドとパス | 正常応答 | 入力エラー応答 |
| --- | --- | --- | --- |
| `listBookings` | `GET /rooms/{room}/bookings?limit=1` | `200` 予約の配列（`Bookings`） | `422` `limit` が `1..=50` の範囲外など（`Problem`） |
| `createBooking` | `POST /rooms/{room}/bookings` | `201` 作成した予約（`Booking`） | `422` `title` が `2..=80` 文字の範囲外など（`Problem`） |

`examples/booking/src/main.shiki` は送信関数に `server.dispatch` を直接渡すため、通常実行ではネットワークポートを開かずに Shiki SDK の動作を検証します。さらに `npm run check` ではループバック上でサーバーを起動し、TypeScript SDK から 4 件の HTTP リクエストを送って各応答を `openapi.json` のスキーマと照合します。

## プロジェクトへの組み込みと `kensa` のリビジョン整合

利用側のプロジェクトと同じ親ディレクトリに `keiyaku` をチェックアウトしている場合、次のように依存を追加します。

```sh
shiki add keiyaku --path ../keiyaku
shiki add kensa --git https://github.com/ks250206/kensa.git --rev 2b01c38ccba37c76d56241f3348d01b8eff2c96a
```

`shiki.toml` には次のように記述されます。

```toml
[package]
name = "my-api"
version = "0.1.0"
edition = "2026"

[dependencies]
keiyaku = { path = "../keiyaku" }
kensa = { git = "https://github.com/ks250206/kensa.git", rev = "2b01c38ccba37c76d56241f3348d01b8eff2c96a" }
```

:::caution[`kensa` のリビジョンを必ず一致させる]
利用側のコードで構築した `kensa.Schema` や `kensa.Field` を `keiyaku.Model`・`keiyaku.Operation` に直接渡すため、利用側プロジェクトの `kensa` の Git リビジョンは `keiyaku/shiki.toml` に固定されているコミット（現在は `2b01c38ccba37c76d56241f3348d01b8eff2c96a`）と完全に一致させる必要があります。異なるリビジョンを指定すると、パッケージ境界で型が一致せず型検査に失敗します。
:::

なお、`keiyaku` 本体は `kensa` のみに依存しており、`michi` や `miyabi` には依存しません。サーバー側で `michi` を使う場合や、ブラウザ画面向けに `--commands` で `miyabi` 用コードを生成する場合だけ、利用側の `shiki.toml` にそれぞれを追加してください。

## 最初の契約を書いて生成する

最小限の契約ファイル `src/spec.shiki` を作成します。`keiyaku.openapi(api)?` が返す `std.serde.Value` を `serde.stringify_json` で標準出力に出力するのが、生成スクリプトとの約束事です。

```shiki
import keiyaku
import kensa
import std.serde

fn main() -> Result[Unit, String] effects { Console } {
  let api = keiyaku.Api {
    title: "Items", version: "1",
    models: [keiyaku.Model { name: "Label", schema: kensa.Schema.Text([]) }],
    operations: [
      keiyaku.Operation {
        id: "findLabel", method: keiyaku.Method.Get, path: "/items/{id}",
        path_params: [kensa.field("id", kensa.Schema.Integer([]))],
        responses: [keiyaku.Response { status: 200, description: "Label", model: "Label" }], ..
      },
    ],
  }
  println(serde.stringify_json(keiyaku.openapi(api)?))
  Ok(())
}
```

保存したら、プロジェクトのルートで生成スクリプトを実行します。出力先の同名ファイルは上書きされます。

```sh
node ../keiyaku/scripts/generate.mjs src/spec.shiki generated
```

既定では `generated/` 配下に次の 3 ファイルが生成されます。

| ファイル | 内容 |
| --- | --- |
| `generated/openapi.json` | OpenAPI 3.1.0 仕様書（2 スペース整形済み JSON） |
| `generated/src/client.shiki` | Shiki 用型付きクライアント（`shiki fmt` 適用済み） |
| `generated/client.ts` | TypeScript 用型付きクライアント（`fetch` ベース） |

必要に応じて `--routes`（`src/routes.shiki`）や `--commands`（`src/commands.shiki`）を追加できます。

## 変更後の更新フロー

- **契約ファイル（`contract.shiki` など）を更新したとき**：生成スクリプトを再実行して `openapi.json` と各クライアントを再生成します（予約サンプルでは `npm run generate`）。
- **`keiyaku` ライブラリ本体をローカルで変更したとき**：パス依存のチェックサムを合わせるため、利用側プロジェクトで `shiki lock`（予約サンプルでは `shiki lock examples/booking`）を実行してください。

次は [API 契約の設計と kensa 連携](../contracts/) で、パラメータ・本文・認証・ヘッダー・サーバー共有の詳しい書き方を確認します。
