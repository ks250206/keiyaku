---
title: API 契約の設計と kensa 連携
description: Keiyaku における Api・Model・Operation の定義方法、パスとクエリ、kensa 規則の再利用、本文なし応答・ヘッダー・認証、サーバー実装との共有方法を解説します。
---

Keiyaku の契約は、すべて Shiki の通常の値（`keiyaku.Api` 構造体）として組み立てます。別言語の DSL や YAML ではなく Shiki コードそのものなので、共通フィールドの配列連結やヘルパー関数を使って重複なく整理できます。

## `Api`・`Model`・`Operation` の構成

API 契約は `keiyaku.Api` に `models`（名前付きスキーマ）と `operations`（HTTP 操作一覧）を並べて定義します。予約サンプル（`examples/booking/src/contract.shiki`）の全体像は次のとおりです。

```shiki
import kensa
import keiyaku

pub fn api() -> keiyaku.Api {
  let text = kensa.Schema.Text([])
  let positive = kensa.Schema.Integer([kensa.IntRule.Minimum(1)])
  let room = kensa.field("room", kensa.Schema.Text([kensa.TextRule.MinLength(1)]))
  let fields = [
    kensa.field("title", kensa.Schema.Text([kensa.TextRule.MinLength(2), kensa.TextRule.MaxLength(80)])),
    kensa.field("kind", kensa.Schema.Text([kensa.TextRule.OneOf(["meeting", "training"])])),
    kensa.field("tags", kensa.Schema.Items(text)),
    kensa.field("note", text).allow_null(),
    kensa.field("notify", kensa.Schema.Flag).optional(),
  ]
  let booking = [kensa.field("id", positive), room].concat(fields)
  let path = "/rooms/{room}/bookings"
  let problem = keiyaku.Response { status: 422, description: "Invalid input", model: "Problem" }
  keiyaku.Api {
    title: "Booking API", version: "0.1.0",
    models: [
      keiyaku.Model { name: "NewBooking", schema: kensa.Schema.Record(fields, []) },
      keiyaku.Model { name: "Booking", schema: kensa.Schema.Record(booking, []) },
      keiyaku.Model { name: "Bookings", schema: kensa.Schema.Items(kensa.Schema.Record(booking, [])) },
      keiyaku.Model { name: "Problem", schema: kensa.Schema.Record([kensa.field("path", text), kensa.field("code", text)], []) },
    ],
    operations: [
      keiyaku.Operation {
        id: "listBookings", method: keiyaku.Method.Get, path, path_params: [room],
        query: [kensa.field("limit", kensa.Schema.Integer([kensa.IntRule.Minimum(1), kensa.IntRule.Maximum(50)])).optional()],
        responses: [keiyaku.Response { status: 200, description: "Room bookings", model: "Bookings" }, problem], ..
      },
      keiyaku.Operation {
        id: "createBooking", method: keiyaku.Method.Post, path, path_params: [room],
        body: Some("NewBooking"),
        responses: [keiyaku.Response { status: 201, description: "Booking created", model: "Booking" }, problem], ..
      },
    ],
  }
}
```

このように、`fields` を `NewBooking` と `Booking` で共有したり、共通のエラー応答 `problem` を使い回したりできます。`Operation` の省略可能なフィールド（`path_params`・`query`・`body`）には既定値があるため、末尾に `..` を書くことで必要な項目だけ指定できます。

## HTTP メソッド・パス・パラメータの規則

### メソッドとパス

- **対応メソッド**：`keiyaku.Method.Get` / `Post` / `Put` / `Patch` / `Delete` の 5 種類です。`method.verb()` で `"GET"` などの大文字メソッド名を取得できます。
- **パスの形式**：先頭が `/` で始まり、`//` を含まないパスを書きます。静的な区間には英数字と `-`, `_`, `.`, `~` のみ使用でき、`.` や `..` は禁止されています。
- **パス引数**：`{room}` のように 1 区間全体を `{名前}` で囲んで記述します。同じパス内で変数名を重複させることはできず、`op.path_params` と過不足なく一致している必要があります。
- **衝突検出**：`/items/{id}` と `/items/{key}` のように変数名だけが異なる同形パスは曖昧なルート（`ambiguous path`）としてエラーになります。同一パス・同一メソッドの重複（`duplicate route`）も禁止です。

### パス引数とクエリ引数に使える型

| 場所 | 必須 / 任意 | `allow_null()` | 許可されるスキーマ |
| --- | --- | --- | --- |
| `path_params` | 必須のみ（`optional()` 不可） | 不可 | `Text`・`Integer`・`Flag`（スカラーのみ） |
| `query` | 必須・任意・既定値いずれも可 | 不可 | `Text`・`Integer`・`Flag`、およびスカラーの `Items(...)` |

クエリにスカラー配列（例：`kensa.field("tag", kensa.Schema.Items(kensa.Schema.Text([]))).optional()`）を指定した場合、SDK は `?tag=a&tag=b` のように同じキーを順番に繰り返して送信します。入れ子の配列や `Record` を URL パラメータに使うことはできません。

## リクエスト本文とレスポンス

- **リクエスト本文（`body`）**：`Some("モデル名")` を指定すると、`application/json` の必須リクエスト本文（`required: true`）として扱われます。`Method.Get` に `body` を指定するとエラーになります。
- **レスポンス（`responses`）**：各操作には 1 件以上の `keiyaku.Response` が必要です。ステータスコードは `200..=599` の範囲で操作ごとに一意である必要があります。
- **モデル参照**：`body` および本文ありの `Response.model` には、`api.models` に登録済みのモデル名を指定します。未定義の名前は生成前にエラーになります。

### `optional()` と `allow_null()` の使い分け

Keiyaku では `kensa.Field` の「省略可能性」と「`null` 許容」を明確に区別します。予約サンプルの `note` と `notify` が典型例です。

| 書き方 | 意味 | OpenAPI 3.1 | TypeScript | Shiki |
| --- | --- | --- | --- | --- |
| `kensa.field("title", text)` | 必須・`null` 不可 | `required` に含む | `title: string` | `pub title: String` |
| `kensa.field("note", text).allow_null()` | **必須**・`null` 可 | `required` に含み `anyOf` に `null` | `note: string \| null` | `pub note: Option[String]`（`None` は `null` 送信） |
| `kensa.field("notify", Flag).optional()` | 省略可・**`null` 不可** | `required` から除外 | `notify?: boolean` | `pub notify: Option[Bool]`（`None` はキーごと省略） |
| `kensa.field("x", text).optional().allow_null()` | 省略可・`null` 可 | `required` から除外し `anyOf` に `null` | `x?: string \| null` | `pub x: Option[Option[String]]` |

Shiki SDK では `Json.encode(None)` が常に `null` を出力してしまう問題に対処するため、リクエスト本文用の専用エンコーダーを生成して `optional()` の `None` を JSON から省略し、`allow_null()` の `None` を `null` として出力します。

## 本文なしの応答・ヘッダー・認証

`204`・`205`・`304` のように本文を持たないレスポンスは `keiyaku.empty_response(status, description)` で宣言します。これら 3 つのステータスにモデル名を指定するとエラーになります。

さらにリクエストヘッダー、レスポンスヘッダー、認証方式を宣言したい場合は、`keiyaku.openapi(api)` の代わりに `keiyaku.openapi_with(api, options)` を使います（`examples/booking/src/http_spec.shiki`）。

```shiki
import keiyaku
import std.serde

fn main() -> Result[Unit, String] effects { Console } {
  let op = keiyaku.Operation {
    id: "clear", method: keiyaku.Method.Delete, path: "/items",
    responses: [keiyaku.empty_response(204, "Done"), keiyaku.empty_response(205, "Reset")], ..
  }
  let read = keiyaku.Operation {
    id: "readCache", method: keiyaku.Method.Get, path: "/items",
    responses: [keiyaku.empty_response(304, "Not modified")], ..
  }
  let api = keiyaku.Api { title: "HTTP", version: "1", models: [], operations: [op, read] }
  let doc = keiyaku.openapi_with(api, [
    keiyaku.HttpOptions {
      operation_id: op.id,
      request_headers: ["X-Request"],
      response_headers: [(204, "ETag")],
      security: Some(keiyaku.Security.Bearer), ..
    },
    keiyaku.HttpOptions {
      operation_id: read.id,
      security: Some(keiyaku.Security.ApiKey("X-Key")), ..
    },
  ])?
  println(serde.stringify_json(doc))
  Ok(())
}
```

`HttpOptions` で設定できる項目と制約は次のとおりです。

- **`request_headers`**：必須の文字列ヘッダー一覧です。大文字・小文字を区別せずに重複を検査し、SDK では `-` を `_` に置き換えたフィールド名（例：`X-Request` → `X_Request`）で受け取ります。
- **`response_headers`**：`(ステータスコード, ヘッダー名)` の配列です。未宣言のステータスコードや同一ステータス内の重複ヘッダー名はエラーになります。
- **`security`**：`keiyaku.Security.Bearer`（`Authorization: Bearer <値>`）または `keiyaku.Security.ApiKey("ヘッダー名")` を指定できます。SDK ではヘッダー構造体の `credential` フィールドに値を渡します。`ApiKey` のヘッダー名が `request_headers` と重複するとエラーになります。
- **`media_type`**：既定値は `"application/json"` です。v0.1 では `"application/json"` のみ対応しており、それ以外を指定するとエラーになります。
- **予約済みヘッダーの禁止**：`content-type`、`accept`、`authorization`、`content-length`、`host`、`transfer-encoding`（大文字小文字問わず）は `request_headers`・`response_headers`・`ApiKey` のいずれにも指定できません。またハイフンをアンダースコアに置換した名前が有効な識別子である必要があります。

## サーバー実装で契約を共有する

同じ `contract.api()` をサーバーコードから直接参照すると、ルーティング登録と入出力検証を契約と完全に一致させられます。予約サンプル（`examples/booking/src/server.shiki`）では次の 3 つのヘルパーを活用しています。

1. **`op.method.verb()` と `op.michi_path()`**：`michi.table` のルーターに `/rooms/{room}/bookings` を `/rooms/:room/bookings` へ変換して自動登録します。
2. **`op.path_params`・`op.query`・`api.lookup(op.body.unwrap())`**：受信したパス引数・クエリ文字列・JSON 本文をそのまま `kensa.validate` や `kensa.from_form` に渡して検証します。
3. **`op.response(status)` と `api.lookup(decl.model)`**：ハンドラが返そうとしているステータスと JSON 値を送信前に `kensa.validate` で検証し、契約外の応答を返さないよう防ぎます。

```shiki
pub fn dispatch(req: http.Request) -> http.Response {
  let api = contract.api()
  let mut routes = table.routes[keiyaku.Operation]()
  for op in api.operations {
    routes = routes.on(op.method.verb(), op.michi_path(), op)
  }
  match routes.select(req, None) {
    table.Found(op, ctx) => handle(api, op, ctx),
    table.Automatic(res, _) => res,
    table.Missing => http.empty(404),
    table.Rejected(err) => table.default_error(err),
  }
}
```

ハンドラの引数・戻り値の型までコンパイル時に検査したい場合は、[SDK・ルート・Miyabi コマンド生成](../sdk-generation/) で解説する `--routes` オプションを併用できます。
