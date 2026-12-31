---
title: API リファレンス
description: Keiyaku の全公開型・関数・メソッド（src/lib.shiki・src/schema.shiki）および生成スクリプト（scripts/generate.mjs・scripts/sdk.mjs）の完全リファレンス。
---

Keiyaku v0.1.0 のすべての公開 API（`pub` 宣言）と生成スクリプトのインターフェース一覧です。

:::note[互換性について]
0.x の間は公開 API を互換性なく変更することがあります。変更履歴はリポジトリの `CHANGELOG.md` を参照してください。
:::

## モジュール `keiyaku`（`src/lib.shiki`）

### `Method`

HTTP メソッドを表す列挙型です。

```shiki
pub enum Method { Get, Post, Put, Patch, Delete }
```

| メソッド | シグネチャ | 説明 |
| --- | --- | --- |
| `verb` | `pub fn verb(self: Self) -> String` | `"GET"`, `"POST"`, `"PUT"`, `"PATCH"`, `"DELETE"` を返します。 |

### `Model`

OpenAPI の `components.schemas` に登録される名前付きスキーマ定義です。

```shiki
pub struct Model {
  pub name: String,
  pub schema: kensa.Schema,
}
```

### `Response`

1 つの HTTP ステータスコードに対する応答宣言です。

```shiki
pub struct Response {
  pub status: Int,
  pub description: String,
  pub model: String,
}
```

- `status` は `200..=599` の範囲で操作ごとに一意である必要があります。
- `204`・`205`・`304` の本文なし応答は、空文字列の `model` を設定する `keiyaku.empty_response(status, description)` を使用してください。

### `Operation`

1 つの HTTP エンドポイント操作を表す構造体です。`path_params`・`query`・`body` には既定値があるため、省略時は構造体リテラル末尾に `..` を付けて構築できます。

```shiki
pub struct Operation {
  pub id: String,
  pub method: Method,
  pub path: String,
  pub path_params: Array[kensa.Field] = [],
  pub query: Array[kensa.Field] = [],
  pub body: Option[String] = None,
  pub responses: Array[Response],
}
```

| メソッド | シグネチャ | 説明 |
| --- | --- | --- |
| `michi_path` | `pub fn michi_path(self: Self) -> String` | OpenAPI パスの `{name}` を Michi 用の `:name` 形式へ変換して返します（例：`"/rooms/{room}/bookings"` → `"/rooms/:room/bookings"`）。 |
| `response` | `pub fn response(self: Self, status: Int) -> Result[Response, String]` | 宣言済みの `Response` をステータスコードで検索します。未宣言の場合は `Err("<id>: undeclared status <status>")` を返します。 |

### `Api`

API 全体の契約を表すルート構造体です。

```shiki
pub struct Api {
  pub title: String,
  pub version: String,
  pub models: Array[Model],
  pub operations: Array[Operation],
}
```

| メソッド | シグネチャ | 説明 |
| --- | --- | --- |
| `lookup` | `pub fn lookup(self: Self, name: String) -> Result[kensa.Schema, String]` | 名前一致する `Model` の `kensa.Schema` を返します。未登録の場合は `Err("undefined model <name>")` を返します。 |

### `Security`

操作に適用する認証方式を表す列挙型です。

```shiki
pub enum Security { Bearer, ApiKey(String) }
```

- `Bearer`：`Authorization: Bearer <credential>` を送る HTTP Bearer 認証（OpenAPI `type: "http", scheme: "bearer"`）。
- `ApiKey(name)`：指定した名前のリクエストヘッダーで資格情報を送る API キー認証（OpenAPI `type: "apiKey", in: "header", name`）。

### `HttpOptions`

操作 ID ごとに追加の HTTP 仕様（ヘッダー・認証・メディアタイプ）を指定する構造体です。省略可能なフィールドには既定値があります。

```shiki
pub struct HttpOptions {
  pub operation_id: String,
  pub request_headers: Array[String] = [],
  pub response_headers: Array[(Int, String)] = [],
  pub security: Option[Security] = None,
  pub media_type: String = "application/json",
}
```

### 関数

| 関数 | シグネチャ | 説明 |
| --- | --- | --- |
| `empty_response` | `pub fn empty_response(status: Int, description: String) -> Response` | `Response { status, description, model: "" }` を返します。`204`・`205`・`304` 応答の宣言に使用します。 |
| `openapi` | `pub fn openapi(api: Api) -> Result[std.serde.Value, String]` | `openapi_with(api, [])` と同等です。宣言順を維持した決定的な OpenAPI 3.1.0 ドキュメントを生成します。 |
| `openapi_with` | `pub fn openapi_with(api: Api, options: Array[HttpOptions]) -> Result[std.serde.Value, String]` | 操作ごとのヘッダー・認証設定を含めて検証し、OpenAPI 3.1.0 ドキュメント（`openapi`, `info`, `paths`, `components`）を生成します。 |
| `convert` | `pub fn convert(spec: kensa.Schema, path: String) -> Result[std.serde.Value, String]` | `keiyaku.schema.convert` の再公開（`pub import schema.{convert}`）。単体の `kensa.Schema` を OpenAPI 3.1 Schema Object へ変換します。 |

## モジュール `keiyaku.schema`（`src/schema.shiki`）

`kensa` の型メタデータを OpenAPI 3.1 Schema Object へ変換するための公開関数群です。

| 関数 | シグネチャ | 説明 |
| --- | --- | --- |
| `required` | `pub fn required(f: kensa.Field) -> Bool` | `f.presence` が `kensa.Required` の場合のみ `true` を返します（`Optional`・`DefaultValue` は `false`）。 |
| `field_schema` | `pub fn field_schema(f: kensa.Field, path: String) -> Result[std.serde.Value, String]` | `convert(f.schema, path)?` の結果に対し、`f.nullable` なら `anyOf: [base, { "type": "null" }]` を適用し、`DefaultValue(v)` なら `kensa.validate` で検証したうえで `"default": v` を付与します。 |
| `convert` | `pub fn convert(spec: kensa.Schema, path: String) -> Result[std.serde.Value, String]` | `Text`・`Integer`・`Flag`・`Items`・`Record` を OpenAPI 3.1 Schema Object へ変換します。複数ルールの交差計算、矛盾検出、`After` 関係のエラー報告（`path` 付き）を行います。 |

## 生成 CLI と Node.js モジュール

### `scripts/generate.mjs`

```sh
node scripts/generate.mjs <spec.shiki> <output-directory> [--routes] [--commands]
```

| 引数 / フラグ | 説明 |
| --- | --- |
| `<spec.shiki>` | 標準出力に OpenAPI 3.1 JSON を出力する Shiki ソースファイル（`shiki run <spec.shiki>` で実行） |
| `<output-directory>` | 出力先ディレクトリ（`<out>/src/` は自動作成され、同名ファイルは上書き） |
| `--routes` | `<out>/src/routes.shiki`（型付き入力構造体・`Handlers` トレイト・`Route` 列挙型・`routes` 関数）を追加生成 |
| `--commands` | `<out>/src/commands.shiki`（Miyabi 用 `Command` 生成関数・`read*` デコーダー）を追加生成 |

常時 `<out>/openapi.json`・`<out>/client.ts`・`<out>/src/client.shiki` を出力し、生成した `.shiki` ファイルには `shiki fmt` を自動適用します。JSON 中に `Number.isSafeInteger` の範囲を超える整数がある場合は例外を投げて停止します。

### `scripts/sdk.mjs`

プログラムから直接呼び出せる ES モジュールです。

| エクスポート | シグネチャ | 戻り値 |
| --- | --- | --- |
| `clients` | `export function clients(doc)` | `{ routes: string, shiki: string, typescript: string }` — OpenAPI 3.1 JSON オブジェクト `doc` から `src/routes.shiki`・`src/client.shiki`・`client.ts` のソース文字列を生成します。 |
| `commands` | `export function commands(doc)` | `string` — `doc` から Miyabi 向け `src/commands.shiki` のソース文字列を生成します。 |

### 生成されるコードの命名規約

操作 ID を `op`、先頭大文字化を `Op` としたとき、生成される公開シンボルは次の規則に従います。

| 生成物 | 公開シンボル | 備考 |
| --- | --- | --- |
| `src/client.shiki` / `client.ts` | `<Model>`, `<Op>Params`, `<Op>Headers`, `<Op>Result`, `<op>(...)` | パラメータやヘッダーがない操作では対応する構造体を生成しません。 |
| `src/client.shiki` 列挙子 | `<Op>Ok<Status>(...)`, `<Op>Error<Status>(...)` | 2xx は `Ok`、3xx〜5xx は `Error`。本文なしステータスは本文引数なし、レスポンスヘッダー宣言時は末尾に `Array[(String, Option[String])]` を付与。 |
| `src/routes.shiki` | `<Op>Input`, `Handlers`, `Route`（`Route<Op>`）, `routes[H: Handlers](_handlers: H)` | `client` モジュールの型を参照します。 |
| `src/commands.shiki` | `<Model>`, `<Op>Params`, `<Op>Headers`, `<op>(...) -> command.Command`, `read<Op>(value)` / `read<Op><Status>(value)` | 本文付き 2xx が 1 種類のモデルなら `read<Op>`、複数種類ある場合はステータス番号付き。本文付き 2xx がない場合は `read*` を生成しません。 |
