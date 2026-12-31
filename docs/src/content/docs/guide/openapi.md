---
title: OpenAPI 3.1 の生成とスキーマ変換
description: keiyaku.openapi / openapi_with が出力する OpenAPI 3.1.0 ドキュメントの構造、kensa.Schema から JSON Schema への変換仕様、制約の合成と診断エラーを解説します。
---

Keiyaku の中核である `keiyaku.openapi(api)` および `keiyaku.openapi_with(api, options)` は、Shiki で記述した `Api` と `kensa.Schema` を制約を落とさずに OpenAPI 3.1.0 の JSON 値（`std.serde.Value`）へ変換します。

## 出力される OpenAPI 3.1 ドキュメント構造

生成される JSON は常に OpenAPI 3.1.0 仕様に準拠します（`tests/booking.test.mjs`・`tests/http.test.mjs` では `@seriousme/openapi-schema-validator` と Ajv 2020 で毎ビルド検証しています）。

```json
{
  "openapi": "3.1.0",
  "info": {
    "title": "Booking API",
    "version": "0.1.0"
  },
  "paths": {
    "/rooms/{room}/bookings": {
      "get": { "operationId": "listBookings", "parameters": [...], "responses": {...} },
      "post": { "operationId": "createBooking", "parameters": [...], "requestBody": {...}, "responses": {...} }
    }
  },
  "components": {
    "schemas": {
      "NewBooking": { ... },
      "Booking": { ... },
      "Bookings": { ... },
      "Problem": { ... }
    }
  }
}
```

### 決定的な出力順

`openapi` / `openapi_with` はハッシュマップの反復順や現在時刻に一切依存せず、`api.models`、`api.operations`、`options`、および各レコードのフィールドの**宣言順**をそのまま維持して出力します。同じ契約からは常にバイト単位で同一の `openapi.json` が生成されるため、Git での差分管理や CI での再生成チェック（`diff -u`）が安定します。

### パス・操作・認証の対応

- **操作パラメータ**：`path_params`（`in: "path"`）、`query`（`in: "query"`）、`HttpOptions.request_headers`（`in: "header"`, `required: true`, `schema: { "type": "string" }`）の順で `parameters` 配列に並びます。
- **リクエスト本文**：`op.body` が `Some(name)` の場合、`requestBody` に `required: true` と `content["application/json"].schema.$ref = "#/components/schemas/<name>"` を出力します。
- **レスポンス**：各 `Response` について `description` を出力し、`204`・`205`・`304` 以外のステータスには `content["application/json"].schema.$ref` を付けます。`HttpOptions.response_headers` で指定されたヘッダーはそのステータスの `headers` に `{ "schema": { "type": "string" } }` として出力されます。
- **認証（`securitySchemes`）**：`HttpOptions.security` が 1 件以上ある場合のみ `components.securitySchemes` が出力されます。スキーム名は `<operationId>Auth` です。
  - `Security.Bearer` → `{ "type": "http", "scheme": "bearer" }`
  - `Security.ApiKey(name)` → `{ "type": "apiKey", "in": "header", "name": "<name>" }`
  - 各操作には `"security": [{ "<operationId>Auth": [] }]` が付与されます。

## `kensa.Schema` から OpenAPI 3.1 スキーマへの変換仕様

個別のスキーマ変換は `keiyaku.convert(spec, path)`（`src/schema.shiki` 定義・トップレベル再公開）と `schema.field_schema(field, path)` が担います。

| `kensa.Schema` | OpenAPI 3.1 出力 | 備考 |
| --- | --- | --- |
| `Text(rules)` | `{ "type": "string", ... }` | `minLength`（`> 0` のとき）、`maxLength`（`< Int.MAX` のとき）、`enum` を付与 |
| `Integer(rules)` | `{ "type": "integer", ... }` | `minimum`（`> Int.MIN` のとき）、`maximum`（`< Int.MAX` のとき）を付与 |
| `Flag` | `{ "type": "boolean" }` | — |
| `Items(item)` | `{ "type": "array", "items": ... }` | 診断パスに `[]` を追加して再帰変換 |
| `Record(fields, relations)` | `{ "type": "object", "properties": {...}, "required": [...], "additionalProperties": false }` | 未知プロパティを常に禁止（`additionalProperties: false`） |

### 複数ルールの合成（交差）

同じフィールドに複数のルールが指定された場合、Keiyaku は矛盾がないかを検査しながら最も厳しい条件へ合成します。

- **`MinLength(n)` / `MaxLength(n)`**：`MinLength` は最大値（下限の引き上げ）、`MaxLength` は最小値（上限の引き下げ）を採用します。`n < 0` は `negative minLength`、`high < low` は `incompatible lengths` エラーになります。
- **`OneOf(values)`**：複数の `OneOf` がある場合は積集合を取り、重複を除きます。さらに最終的な `minLength..=maxLength` に収まる候補だけを残し、候補が 0 件になると `empty enum` エラーになります。
- **`Minimum(n)` / `Maximum(n)`**：`Minimum` は最大値、`Maximum` は最小値を採用します。`low > high` は `incompatible integer bounds` エラーになります。

たとえば次の定義では、`OneOf` の積集合 `["a", "ab"]` から `MinLength(2)` を満たす `"ab"` だけが残り、`"enum": ["ab"]` が出力されます。

```shiki
let label = kensa.Schema.Text([
  kensa.TextRule.OneOf(["a", "ab", "abc"]),
  kensa.TextRule.OneOf(["a", "ab"]),
  kensa.TextRule.MinLength(2),
])
```

### `optional()`・`allow_null()`・`with_default()` の変換

`schema.field_schema` と `schema.required` により、フィールド修飾子は次のように変換されます。

1. **必須判定（`required`）**：`f.presence` が `kensa.Required` のときのみ親オブジェクトの `required` 配列に含まれます。`optional()` や `with_default(v)` を付けた項目は `required` から外れます。
2. **`allow_null()`**：`f.nullable` が `true` の場合、変換結果が `{ "anyOf": [base, { "type": "null" }] }` で包まれます。
3. **`with_default(v)`**：変換前に `kensa.validate(f.schema, v)` で既定値自体の妥当性を検証します（`f.nullable && v.is_null()` の場合は許容）。制約を満たさない既定値は `<path>: invalid default` エラーで弾かれ、妥当な値だけ `"default": v` として出力されます。

### 項目間関係 `kensa.Relation.After` の扱い

OpenAPI 3.1 の JSON Schema では 2 つのフィールドの大小関係（`kensa.Relation.After(a, b)`）をそのまま表現できないため、Keiyaku は黙って制約を落とさず、変換元のパス付きでエラーを返します。

```text
Schedule.slots[]: unsupported After(end, start)
```

## 生成前に検出される主な診断エラー

`keiyaku.openapi` / `keiyaku.openapi_with` は、仕様書や SDK の破綻につながる設定ミスをすべて `Err(String)` として生成前に報告します。

| エラー例 | 原因 |
| --- | --- |
| `expected operations` | `api.operations` が空 |
| `invalid or duplicate model <name>` | モデル名が識別子規則（`[A-Za-z][A-Za-z0-9_]*`）違反または重複 |
| `invalid or duplicate operationId <id>` | 操作 ID が識別子規則違反または重複 |
| `<id>: invalid path` / `invalid template` / `invalid path segment` | パスが `/` で始まらない、`//`・`.`・`..`・不正文字を含む、またはテンプレート変数が不正・重複 |
| `<id>: undefined path parameter <name>` / `unused path parameter <name>` | パス内の `{name}` と `path_params` が一致しない |
| `ambiguous path <path>` / `duplicate route <verb> <path>` | 変数名違いの同形パスまたは同一メソッド・パスの重複 |
| `<path>: path parameters must be required` | `path_params` に `optional()` や既定値付きフィールドを指定 |
| `<path>: nullable URL parameters are unsupported` | パス引数またはクエリ引数に `allow_null()` を指定 |
| `<path>: arrays require query` / `expected scalar query items` / `expected scalar URL parameter` | パスに配列、クエリにネスト配列や `Record` を指定 |
| `<id>: GET cannot have a JSON body` | `Method.Get` に `body: Some(...)` を指定 |
| `<id>: expected responses` / `invalid or duplicate JSON status` | `responses` が空、ステータスが `200..=599` 外、または重複 |
| `<id>: unexpected response model for <status>` | `204`・`205`・`304` に空以外の `model` を指定 |
| `undefined model <name>` | `body` や `Response.model` が未登録のモデル名を参照 |
| `unknown or duplicate HTTP options for <id>` | `HttpOptions.operation_id` が存在しないか重複 |
| `<id>: unsupported Content-Type <type>` | `media_type` に `"application/json"` 以外を指定 |
| `unsupported header <name>` / `<id>: duplicate header` / `duplicate security header` / `duplicate response header` | 禁止ヘッダー・不正文字・ヘッダー名の重複 |
| `<id>: undeclared status <status>` | `response_headers` に未宣言のステータスコードを指定 |
| `<path>: unsupported After(a, b)` / `invalid default` / `incompatible lengths` / `empty enum` / `incompatible integer bounds` | `kensa.Schema` 変換時の制約エラー |
