# keiyaku（契約）

Shiki で API を定義し、OpenAPI 3.1 と Shiki・TypeScript のクライアントを生成します。[予約 API の定義](examples/booking/src/contract.shiki) は、サーバーのルーティング、入力と応答の検証、仕様書、両 SDK で共有します。

## 試す

[Shiki CLI v0.15.2](https://github.com/ks250206/shiki-lang/releases/tag/v0.15.2)（Edition 2026、Linux x86_64）と Git を使います。SDK の生成とテストには Node.js 24 と npm も必要です。Python は使いません。

```sh
# リポジトリのルートで実行
shiki run examples/booking --locked
# Shiki SDK OK

npm ci
npm run generate
npm run check
```

| 操作 | メソッドとパス | 正常時 | 入力エラー |
| --- | --- | --- | --- |
| `listBookings` | `GET /rooms/{room}/bookings?limit=1` | 200 予約の配列 | 422 件数が 1〜50 の範囲外 |
| `createBooking` | `POST /rooms/{room}/bookings` | 201 作成した予約 | 422 タイトルが 2〜80 文字の範囲外など |

[サンプルサーバー](examples/booking/src/server.shiki) は michi に `op.method.verb()` と `op.michi_path()` でルートを登録し、kensa で入力とステータスごとの応答を検証します。一覧は固定の 2 件です。作成結果は永続化しません。

[Shiki の実行例](examples/booking/src/main.shiki) は送信関数にサーバーを直接つなぐため、ポートを開かずに動きます。`npm run check` はさらにループバックでサーバーを起動し、TypeScript SDK から 4 件のリクエストを送り、各応答を仕様書と照合します。

## アプリに組み込む

隣に keiyaku をチェックアウトした場合、利用側のプロジェクトで次を実行します。kensa のスキーマを直接定義するため、keiyaku と同じ [kensa のコミット](https://github.com/ks250206/kensa/pull/2) を指定します。

```sh
shiki add keiyaku --path ../keiyaku
shiki add kensa --git https://github.com/ks250206/kensa.git --rev 2b01c38ccba37c76d56241f3348d01b8eff2c96a
```

`keiyaku.Api` に、名前付きの `Model` と HTTP 操作を表す `Operation` を渡します。例えば、次の操作は `Label` を JSON 文字列として返します。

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

このコードを `src/spec.shiki` に保存し、次を実行します。生成先の同名ファイルは上書きされます。

```sh
node ../keiyaku/scripts/generate.mjs src/spec.shiki generated
```

生成物は [openapi.json](examples/booking/openapi.json)、[src/client.shiki](examples/booking/src/client.shiki)、[client.ts](examples/booking/client.ts) です。予約サンプルの定義を変更した場合は `npm run generate` で更新します。ライブラリ自体を変更した場合は `shiki lock examples/booking` でパス依存のチェックサムも更新してください。

## SDK の使い方

Shiki は HTTP の送信関数を引数に取り、成功・エラーを `CreateBookingOk201(Booking)` や `CreateBookingError422(Problem)` のような列挙型で返します。送信失敗や未定義のステータスは `Err` です。TypeScript は `fetch` を使い、`ok` または `status` で型を絞り込めます。通信失敗や未定義のステータスでは例外が発生します。

```ts
import { createBooking } from "./client.ts";

async function reserve(baseUrl: string) {
  const result = await createBooking(baseUrl, { room: "桜 A" }, {
    title: "朝会", kind: "meeting", tags: ["dev"], note: null,
  });
  if (result.ok) return result.data.id;
  throw new Error(result.error.path + " " + result.error.code);
}
```

## v0.1 の対応範囲

- GET、POST、PUT、PATCH、DELETE に対応します。パス引数は `{room}` のように 1 区間を占める必須値です。パスとクエリには文字列・整数・真偽値を指定できます。クエリではこれらの配列も使えます。本文がある場合は application/json に対応します。
- kensa の文字数、列挙、整数の上下限、配列、入れ子のレコード、既定値に対応します。`optional()` は `required` から外し、`allow_null()` は `anyOf` に `null` を加えます。予約の `note` は必須かつ null 可、`notify` は省略可かつ null 不可です。
- 操作 ID の重複、パス引数の不一致、未定義モデル、項目間比較 `After` などは診断を返します。SDK の識別子は英字で始まる英数字と `_` を使い、予約語や名前の衝突を避けてください。
- 列挙文字列は TypeScript ではリテラルの共用体、Shiki では `String` です。制約はサーバーで検証します。TypeScript の整数は安全な整数の範囲で扱ってください。
- `npm run check` では Shiki の fmt・check・lint・test、TypeScript の型検査、OpenAPI 3.1 の検証、サンプルの実行に加え、生成物を一時ディレクトリに再生成して差分を検出します。

## 本文なしの応答・ヘッダー・認証

[HTTP 契約の例](examples/booking/src/http_spec.shiki) のように、204・205・304 は `keiyaku.empty_response(status, description)` で宣言します。両 SDK は本文を読みません。304 は他の 3xx と同じく成功以外の分岐に入ります。

`openapi_with(api, options)` では操作 ID ごとに以下を指定できます。既存の `openapi(api)` は追加設定なしで使えます。

- `request_headers` は必須の文字列ヘッダーです。SDK の最後の引数に渡し、ハイフンはフィールド名でアンダースコアに置き換えます。
- `security` は Bearer またはヘッダー方式の API キーです。SDK の同じ引数の `credential` に実行時に値を渡します。Bearer の接頭辞は SDK が付けます。
- `response_headers` はステータスと名前の組です。Shiki は列挙子の末尾に名前と Option の配列を、TypeScript は headers に文字列または null を返します。
- `media_type` は application/json のみです。異なる形式、本文なしステータスへのモデル指定、未定義ステータスへのヘッダー指定は生成前にエラーになります。

## ブラウザの画面から使う

[Miyabi](https://github.com/ks250206/miyabi) で画面を作る場合は、`--commands` を付けると [src/commands.shiki](examples/booking/src/commands.shiki) も生成します。画面側の URL、メソッド、入出力の型が契約と揃うので、契約を変えて生成し直すと、合わない箇所を型検査で見つけられます。

```sh
node ../keiyaku/scripts/generate.mjs src/spec.shiki generated --commands
```

操作ごとに、要求を表す `Command` を返す関数と、成功時の本文を読む `read` で始まる関数ができます。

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

- 利用側のプロジェクトに miyabi の依存が必要です。keiyaku 本体は miyabi に依存しません。
- 成功のステータスごとに本文の型が違う操作では、`readSaveNotes201` のように番号が付きます。本文がない操作には作りません。
- エラーの本文は `Json.decode[Problem](value)` のように、生成した型で読み取ります。
- URL は同じオリジンの相対パスです。別のサーバーに送るときは `Command { url: base + c.url, ..c }` のように変えます。
- 応答ヘッダーは読み取れません。

## 型付きルートとテスト用の送信関数

`node scripts/generate.mjs examples/booking/src/spec.shiki examples/booking --routes` は SDK に加えて [src/routes.shiki](examples/booking/src/routes.shiki) を生成します。アプリで `routes.Handlers` を実装し、`routes.routes(実装値)` の各組（メソッド、OpenAPI パス、操作の列挙値）をアダプターで登録します。パスの変換、入力の読み取り、ハンドラの呼び出しはアダプターが担当します。keiyaku 本体に michi の依存はありません。

各操作は専用の入力型と SDK と共通の結果型を持ちます。[型検査の例](tests/routes.test.mjs) では異なる入力型での実装をコンパイルエラーとして確認します。Shiki は最初の送信関数、TypeScript は末尾の省略可能な fetch 引数を差し替えると通信なしでも試せます。スカラー配列のクエリは同じキーを順番に繰り返します。

## ライセンス

[MIT](LICENSE)。変更点は [CHANGELOG.md](CHANGELOG.md) に記録します。
