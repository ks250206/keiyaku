---
title: SDK・ルート・Miyabi コマンド生成
description: scripts/generate.mjs と scripts/sdk.mjs を使った Shiki / TypeScript クライアント、型付きルート（--routes）、Miyabi 用コマンド（--commands）の生成、およびテスト・型検査ワークフローを解説します。
---

Keiyaku に同梱された Node.js スクリプト（`scripts/generate.mjs` と `scripts/sdk.mjs`）は、Shiki の契約プログラムが標準出力へ出す OpenAPI 3.1 JSON を読み込み、各種クライアントやルート登録コードを自動生成します。

## 生成コマンドの基本（`scripts/generate.mjs`）

```sh
node scripts/generate.mjs <spec.shiki> <output-directory> [--routes] [--commands]
```

実行すると内部で次の処理を行います。

1. `shiki run <spec.shiki>` を実行し、OpenAPI 3.1 JSON を取得します（最大バッファ 16 MiB）。
2. JSON を解析する際、TypeScript の安全な整数範囲（`Number.isSafeInteger`）を超える数値が含まれていれば即座にエラーにします。
3. `scripts/sdk.mjs` の `clients(doc)`（および `--commands` 指定時は `commands(doc)`）を呼び出し、出力ディレクトリへ書き出します。
4. 生成したすべての `.shiki` ファイルに対し、自動で `shiki fmt` を実行します。

| オプション | 生成されるファイル | 役割 |
| --- | --- | --- |
| （常時） | `<out>/openapi.json` | 2 スペース整形済みの OpenAPI 3.1.0 仕様書 |
| （常時） | `<out>/src/client.shiki` | Shiki 用型付き HTTP クライアント |
| （常時） | `<out>/client.ts` | TypeScript 用型付き `fetch` クライアント |
| `--routes` | `<out>/src/routes.shiki` | サーバー実装向けの型付き入力・`Handlers` トレイト・ルート表 |
| `--commands` | `<out>/src/commands.shiki` | Miyabi ブラウザ画面向けの `Command` 生成関数・デコーダー |

予約サンプルでは `package.json` に次が登録されています。

```sh
npm run generate
# 実体: node scripts/generate.mjs examples/booking/src/spec.shiki examples/booking --routes --commands
```

## 型と識別子のマッピング規則

`scripts/sdk.mjs` は OpenAPI スキーマから両言語の型を生成します。

| OpenAPI スキーマ | Shiki 型 | TypeScript 型 |
| --- | --- | --- |
| `{ "type": "string" }` | `String` | `string` |
| `{ "type": "string", "enum": ["meeting", "training"] }` | `String` | `"meeting" \| "training"` |
| `{ "type": "integer" }` | `Int` | `number` |
| `{ "type": "boolean" }` | `Bool` | `boolean` |
| `{ "type": "array", "items": T }` | `Array[T]` | `Array<T>` |
| `{ "anyOf": [T, { "type": "null" }] }` | `Option[T]` | `T \| null` |
| オブジェクト（`required` 外の項目） | `pub name: Option[T]` | `name?: T` |

- **同一構造のインラインオブジェクトの再利用**：`Bookings` の配列要素のように既存のモデル（`Booking`）と構造が完全一致するオブジェクトは、`Booking` 型を再利用します。一致しないインラインオブジェクトには親名と項目名を連結した型名が割り当てられます。
- **識別子と予約語の制限**：モデル名・フィールド名・パラメータ名・操作 ID は `^[A-Za-z][A-Za-z0-9_]*$` を満たし、Shiki・JavaScript・TypeScript の予約語（`fn`, `let`, `struct`, `enum`, `type`, `class`, `default`, `delete`, `interface` など）や生成される型名（`<Op>Params`, `<Op>Headers`, `<Op>Result` など）と衝突しないようにしてください。
- **制約の検証責務**：文字列長や整数の範囲、列挙制約の実行時検証はサーバー側（`kensa`）で行います。TypeScript の列挙文字列はリテラル共用体として型検査されます。

## Shiki クライアント（`src/client.shiki`）

Shiki クライアントは送信関数 `send` を第 1 引数に取り、定義済みのレスポンスを列挙型 `<Op>Result` の `Ok(...)` として返します。通信失敗・JSON デコード失敗・未定義のステータスコードは `Err(String)` になります。

```shiki
import client
import server
import std.http

async fn local(req: http.Request) -> Result[http.Response, String] effects { Async } {
  Ok(server.dispatch(req))
}

async fn example() -> Result[Unit, String] effects { Async } {
  let params = client.CreateBookingParams { room: "桜 A" }
  let body = client.NewBooking {
    title: "夕会", kind: "meeting", tags: ["dev"], note: None, notify: None,
  }
  match await client.createBooking(local, params, body)? {
    client.CreateBookingOk201(row) => println(row.id.to_string()),
    client.CreateBookingError422(problem) => println(problem.path + ": " + problem.code),
  }
  Ok(())
}
```

- **結果列挙子の命名**：2xx は `<Op>Ok<Status>`、3xx〜5xx は `<Op>Error<Status>`（例：`CreateBookingOk201(Booking)`、`CreateBookingError422(Problem)`、`ReadCacheError304`）。
- **本文なし・レスポンスヘッダー**：`204`・`205`・`304` は本文を読みません。`response_headers` が宣言されているステータスは、列挙子の末尾に `Array[(String, Option[String])]`（`[(ヘッダー名, Option[値])]`）が付きます。
- **リクエストヘッダーと認証**：`request_headers` または `security` がある操作では末尾に `<Op>Headers` 引数が追加されます。ハイフンはアンダースコアに変換され（`X-Request` → `X_Request`）、認証値は `credential` フィールドに渡します（`Bearer` の `"Bearer "` 接頭辞は SDK が自動付与します）。
- **送信関数の差し替え**：`send` に `server.dispatch` やモック関数を渡すことで、ポートを開かずにインメモリでテストできます。

## TypeScript クライアント（`client.ts`）

TypeScript クライアントは標準の `fetch` を既定の送信関数として使い、判別共用体 `<Op>Result` を返します。`ok` または `status` で安全に型を絞り込めます。通信失敗や未定義ステータスでは例外（`Error("Unexpected status ...")`）を投げ、リダイレクトは自動追従しません（`redirect: "manual"`）。

```ts
import { createBooking } from "./client.ts";

async function reserve(baseUrl: string) {
  const result = await createBooking(baseUrl, { room: "桜 A" }, {
    title: "朝会",
    kind: "meeting",
    tags: ["dev"],
    note: null,
  });
  if (result.ok) return result.data.id;
  throw new Error(result.error.path + " " + result.error.code);
}
```

- **成功時とエラー時のプロパティ**：2xx では `{ ok: true, status: 201, data: Booking }`、非 2xx（`304` を含む）では `{ ok: false, status: 422, error: Problem }` の形になります。本文なしステータスでは `data` / `error` は省略されます。
- **レスポンスヘッダー**：宣言がある場合は `headers: { "ETag": string | null }` が付きます。
- **送信関数の差し替え**：全操作関数の末尾に省略可能な `send: typeof fetch = fetch` 引数があり、単体テストではモック関数を渡して通信なしで確認できます。
- **厳格な型検査対応**：生成コードは TypeScript の `strict: true` と `exactOptionalPropertyTypes: true` に対応しています。

## 型付きルート生成（`--routes`）

`--routes` を付けると、サーバー側のハンドラ型とルート登録表を含む `src/routes.shiki` が生成されます。

```shiki
// 生成された src/routes.shiki の抜粋
import client

pub struct ListBookingsInput { pub params: client.ListBookingsParams }
pub struct CreateBookingInput { pub params: client.CreateBookingParams, pub body: client.NewBooking }

pub trait Handlers {
  fn listBookings(self: Self, input: ListBookingsInput) -> client.ListBookingsResult
  fn createBooking(self: Self, input: CreateBookingInput) -> client.CreateBookingResult
}

pub enum Route { RouteListBookings, RouteCreateBooking }

pub fn routes[H: Handlers](_handlers: H) -> Array[(String, String, Route)] {
  [
    ("GET", "/rooms/{room}/bookings", RouteListBookings),
    ("POST", "/rooms/{room}/bookings", RouteCreateBooking),
  ]
}
```

利用側のアプリでは `routes.Handlers` トレイトを実装し、`routes.routes(実装値)` が返す `(HTTPメソッド, OpenAPIパス, Route列挙子)` の配列を `michi` などのルーターアダプターへ渡します。操作ごとに固有の入力構造体（`<Op>Input`）と SDK 共通の結果型（`client.<Op>Result`）が紐づくため、引数の取り違えや戻り値の食い違いをコンパイル時に検出できます。`keiyaku` 本体も `routes.shiki` も `michi` には依存しません。

## Miyabi ブラウザ画面向けコマンド生成（`--commands`）

[Miyabi](https://ks250206.github.io/miyabi/) で Web 画面を作る場合は、`--commands` を付けて `src/commands.shiki` を生成します。

```sh
node ../keiyaku/scripts/generate.mjs src/spec.shiki generated --commands
```

操作ごとに `miyabi.command.Command` を返す関数と、2xx レスポンスの JSON 本文をデコードする `read<Op>` 関数が生成されます。

```shiki
import commands.{ListBookingsParams, listBookings, readListBookings}

pub fn update(m: Model, action: String, value: String, key: String) -> (Model, Array[Command]) {
  match action {
    "reload" => (m, [listBookings(ListBookingsParams { room: m.room, limit: None }).done("loaded").failed("failed")]),
    "loaded" => match readListBookings(value) {
      Ok(bookings) => (Model { bookings, ..m }, []),
      Err(_) => (Model { message: "読み込めませんでした", ..m }, []),
    },
    _ => (m, []),
  }
}
```

`--commands` の主な仕様と注意点は以下のとおりです。

- 利用側プロジェクトの `shiki.toml` に `miyabi` の依存が必要です（`keiyaku` 本体は `miyabi` に依存しません）。
- 成功ステータスごとに本文のモデル型が異なる場合は、`readSaveNotes200`・`readSaveNotes201` のようにステータス番号付きのデコーダーが生成されます。本文のある 2xx 応答がない操作には `read*` 関数は生成されません。
- エラー応答の本文は、生成された構造体を使って `Json.decode[Problem](value)` のように読み取ります。
- 生成される URL は同一オリジンの相対パスです。別オリジンへ送る場合は `Command { url: base + c.url, ..c }` のように書き換えます。
- `Command` 経由ではレスポンスヘッダーを読み取れません。

## テストと型検査のワークフロー（`npm run check`）

`npm run check`（実体は `scripts/check.sh`）を実行すると、契約・生成物・サーバー・両 SDK の整合性を一括で検証します。

| ステップ | 実行コマンド | 検証内容 |
| --- | --- | --- |
| 1. Shiki 静的検査 | `shiki fmt --check`, `shiki check --locked`, `shiki lint` | ルートおよび `examples/booking` の整形・型検査・リント |
| 2. Shiki 単体テスト | `shiki test`, `shiki test examples/booking` | `tests/contract.shiki`（契約診断・変換）と `examples/booking/tests/commands.shiki` |
| 3. TypeScript 型検査 | `tsc --noEmit` | `examples/booking/client.ts` と `tests/types.ts`（`@ts-expect-error` を含む厳格な型検証） |
| 4. 生成物の差分検出 | 一時ディレクトリへ再生成し `diff -u` | `openapi.json`, `client.ts`, `src/client.shiki`, `src/routes.shiki`, `src/commands.shiki` のズレを検出 |
| 5. 統合・仕様テスト | `npm test`（`node --test tests/*.test.mjs`） | OpenAPI 3.1 検証、Ajv 2020 スキーマ検証、ループバック `michi` サーバーとの疎通、`204`/`205`/`304` とヘッダー・認証、`--routes` コンパイルエラー確認、`--commands` の JS ビルドと TypeScript SDK のリクエスト一致検証 |
