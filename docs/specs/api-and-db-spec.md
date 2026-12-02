# API・DB 仕様書

`apps/worker`（Cloudflare Workers + D1 + Drizzle ORM）の API と DB を定める。暗号のバイト列・署名対象・検証手順は `docs/specs/crypto-spec.md`（以下「暗号仕様」）を正とする。UI の挙動は `docs/specs/ui-spec.md` を正とする。

サーバーはフォームと回答の平文を扱わない。主催者のみが結果を閲覧するモードでサーバーが検証するのは、(1) 暗号文・公開鍵・署名のバイト長と形式、(2) Self-Certifying ID（公開鍵のハッシュと ID の一致）、(3) リクエスト署名（W1〜W5・M1 のすべて）、(4) Turnstile、(5) W2 の参加トークン、(6) 版と回答件数にもとづく書き込み条件、だけである。フォーム・回答封筒の署名検証と平文のスキーマ検証はクライアントの責務とする（§4.4 で理由を述べる）。共有結果モードのトークンと内容アドレスの検証は §4.9 で定める。

---

## 1. エンドポイント一覧

| ID | メソッド・パス | 認証 | Turnstile | 用途 |
|---|---|---|---|---|
| R1 | `GET /api/schedules/:scheduleId` | なし | なし | 日程レコードの取得（回答画面・作成結果の確認） |
| R2 | `GET /api/schedules/:scheduleId/responses/:responseId` | なし | なし | 回答レコード 1 件の取得（回答編集・回答結果の確認） |
| M1 | `GET /api/schedules/:scheduleId/manage` | 主催者（DB の公開鍵） | なし | 日程と全回答の取得（管理画面） |
| W1 | `POST /api/schedules` | 主催者（ボディの公開鍵） | 必須 | 日程の作成 |
| W2 | `POST /api/schedules/:scheduleId/responses` | 回答者（ボディの公開鍵） | 必須 | 初回回答 |
| W3 | `PUT /api/schedules/:scheduleId/responses/:responseId` | 回答者（DB の公開鍵） | 必須 | 回答の更新 |
| W4 | `PATCH /api/schedules/:scheduleId/manage` | 主催者（DB の公開鍵） | 必須 | 日程の編集保存 |
| W5 | `DELETE /api/schedules/:scheduleId/manage` | 主催者（DB の公開鍵） | 必須 | 日程の削除 |
| SR1 | `GET /api/shared/:scheduleId` | `X-Schedule-Token` | なし | 共有の日程と回答一覧を取得 |
| SW1 | `POST /api/shared` | なし（内容アドレスの照合） | 必須 | 共有の日程を作成 |
| SW2 | `POST /api/shared/:scheduleId/responses` | `joinToken` | 必須 | 初回回答 |
| SW3 | `PUT /api/shared/:scheduleId/responses/:responseId` | `editToken` | 必須 | 回答を更新 |
| SW5 | `DELETE /api/shared/:scheduleId` | `deleteToken` | 必須 | 共有の日程を削除 |

- パスの `:scheduleId` / `:responseId` は Base64url 43 文字（暗号仕様 §6.1 の正規表現）。合わなければ 404 `not_found`（存在しない ID と区別しない）。
- 末尾スラッシュ付きのパス、クエリ文字列付きの URL は 404 `not_found`（正規パス。暗号仕様 §9.2）。
- R1・R2 は UI 仕様 §3.4 の「結果を確認」（Turnstile なしの照合 GET）に使う。
- 上記以外の `/api/*` は 404 `not_found`。定義済みパスへの未定義メソッドも 404 とする。
- ルーティングは Hono で実装する（§9）。

---

## 2. 共通仕様

### 2.1 リクエスト

- ボディを持つリクエスト（W1〜W5・SW1・SW2・SW3・SW5）の `Content-Type` は、メディアタイプ部（`;` より前を前後の空白を除いて小文字化したもの）が `application/json` であること。`application/json; charset=utf-8` などのパラメータは許容する。違えば 415 `unsupported_media_type`。
- ボディ上限は **96 KiB**（98,304 バイト）。`Content-Length` が上限を超える、または読み取り中に超えたら 413 `payload_too_large`。根拠は §7。
- ボディは生バイト列として 1 回だけ読み、JSON 解釈に使う。署名付きリクエストの `bodyHash` にも同じバイト列を使う（暗号仕様 §9.3）。
- 署名ヘッダーは `X-Auth-Timestamp` と `X-Auth-Signature`（暗号仕様 §9.2）。
- SR1 の `X-Schedule-Token` には `joinToken` を指定する。SW2・SW3・SW5 のトークンは JSON ボディに入れる。いずれも 32 B を正規 Base64url で表し、アクセスログに記録しない。
- 処理順は §4.0 と §4.9。

### 2.2 レスポンス

- 成功: JSON。ステータスは各エンドポイントの節に記す。
- エラー: `{ "error": { "code": "<code>" } }`。表示文言はクライアントがコードから決める（サーバーは日本語の文言を返さない）。401 `auth_expired` だけ `{ "error": { "code": "auth_expired", "serverTime": <UNIX 秒> } }`。
- 全 API レスポンスに付けるヘッダー:

| ヘッダー | 値 |
|---|---|
| `Cache-Control` | `no-store` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `X-Frame-Options` | `DENY` |

- CORS ヘッダーは付けない（同一オリジンからだけ使う）。

### 2.3 静的アセット（HTML・JS）のヘッダー

Workers Static Assets の `_headers` ファイル（`apps/web/public/_headers`）で、全パスに次を付ける。

| ヘッダー | 値 |
|---|---|
| `Content-Security-Policy` | `default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'` |
| `Strict-Transport-Security` | `max-age=31536000; includeSubDomains` |
| `Referrer-Policy` | `no-referrer` |
| `X-Content-Type-Options` | `nosniff` |
| `Cross-Origin-Opener-Policy` | `same-origin` |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=()` |

- `script-src` を自オリジンと Turnstile だけに絞り、信頼境界（暗号仕様 §1.2）の外のスクリプトを読み込ませない。 [Turnstile の CSP 仕様](https://developers.cloudflare.com/turnstile/reference/content-security-policy/)
- HSTS は静的アセットに適用する。ゾーンで HTTP から HTTPS にリダイレクトする設定はデプロイ時に行う（§8.3）。
- `style-src 'unsafe-inline'` は Turnstile の埋め込みが動くことを優先して許可する。
- SPA のフォールバックは `not_found_handling: "single-page-application"`（legacy と同じ）。

### 2.4 エラーコード一覧

| HTTP | `code` | 発生する API | 意味 |
|---|---|---|---|
| 400 | `invalid_json` | W1〜W5・SW1・SW2・SW3・SW5 | JSON として解釈できない |
| 400 | `invalid_request` | W1〜W5・SW1・SW2・SW3・SW5 | スキーマ不一致、パスとボディの ID 不一致、バイト長不正、ID の計算結果との不一致（W1・W2・SW1・SW2）、公開鍵の変更（W3）、版番号の規則違反（W1 の版 ≠ 1、W4 の版が 2 未満または 2^32−1 超） |
| 401 | `auth_required` | W1〜W5, M1 | 署名ヘッダーがない・形式不正 |
| 401 | `auth_expired` | W1〜W5, M1 | タイムスタンプのずれが 300 秒を超える |
| 401 | `auth_invalid` | W1〜W5・M1・SR1・SW2・SW3・SW5 | リクエスト署名が不正、または対象が存在するが共有モードのトークンが欠落・形式不正・不一致 |
| 403 | `turnstile_failed` | W1〜W5・SW1・SW2・SW3・SW5 | Turnstile の検証失敗・期限切れ・再利用・`action` 不一致 |
| 404 | `not_found` | 全部 | 日程・回答が存在しない（ID 形式不正、正規でないパスを含む） |
| 409 | `already_exists` | W1・W2・SW1・SW2 | 同じ ID が登録済み、または共有の日程 ID が削除済み（SW1） |
| 409 | `form_version_mismatch` | W2, W3, W4 | 送られた `formVersion` が現在の版と合わない |
| 409 | `schedule_locked` | W4 | 回答が 1 件以上あるため編集できない |
| 409 | `response_limit_reached` | W2・SW2 | 回答が上限（200 件）に達している |
| 413 | `payload_too_large` | W1〜W5・SW1・SW2・SW3・SW5 | ボディが上限超過 |
| 415 | `unsupported_media_type` | W1〜W5・SW1・SW2・SW3・SW5 | `Content-Type` が JSON でない |
| 500 | `internal_error` | 全部 | 想定外のエラー（DB の内部障害を含む） |
| 503 | `turnstile_unavailable` | W1〜W5・SW1・SW2・SW3・SW5 | siteverify に到達できない・5xx |

**409 の区別（UI 仕様 §3.4・§4.6 との整合）**

| `code` | 意味 | クライアントの扱い |
|---|---|---|
| `already_exists` | クライアントが指定した `scheduleId` / `responseId` がすでに登録されている | W1・W2: 保留を残して R1 / R2 で結果を確認する（UI 仕様 §3.4）。SW1・SW2: SR1 で結果を確認する |
| `form_version_mismatch` | 送られた `formVersion` が現在の版と一致しない（登録・更新はされていない） | W2: `outcomeUnknown === false` なら保留を消して最新日程を取得・回答を引き継ぎ、`true` なら保留を維持して確認後に引き継ぐ（実装計画 §7.11・UI 仕様 §4.4）。W4: 入力を保持して別画面競合の警告バナーを出し、確認後に M1 で再取得（UI 仕様 §4.6・実装計画 §7.11）。W3: 実装計画 §7.11 |
| `schedule_locked` | 回答が 1 件以上あるため日程を編集できない（更新はされていない） | W4: 編集内容を破棄し、M1 で取り直して S7 に切り替える（UI 仕様 §4.6） |
| `response_limit_reached` | 回答件数が上限に達しているため登録できない（登録はされていない） | W2: `outcomeUnknown === false` なら保留を消して送信エラー、`true` なら保留を維持して確認後に上限エラー＋破棄（実装計画 §7.11・UI 仕様 §3.4） |

---

## 3. データ形式（JSON）

バイト列はすべて Base64url（パディングなし、暗号仕様 §3.1）の文字列で表す。下表の「長さ」はデコード後のバイト数で、サーバーはデコードして長さを確かめる。

### 3.1 `ScheduleRecord`

```jsonc
{
  "scheduleId": "<43文字>",
  "joinVerifier": "<32B>",
  "organizerPublicKey": {
    "xWing":   "<1216B>",
    "mlDsa65": "<1952B>",
    "ed25519": "<32B>"
  },
  "form": {
    "formVersion": 1,              // 整数 1〜2^32−1
    "iv":         "<12B>",
    "ciphertext": "<§7 の 6 区分 + タグ 16B>",
    "signature":  "<3373B>"
  }
}
```

### 3.2 `ResponseRecord`

```jsonc
{
  "responseId": "<43文字>",
  "respondentPublicKey": {
    "mlDsa65": "<1952B>",
    "ed25519": "<32B>"
  },
  "formVersion":   1,
  "keyCommitment": "<32B>",
  "iv":            "<12B>",
  "ciphertext":    "<4112B>",
  "kemCiphertext": "<1120B>",
  "wrapIv":        "<12B>",
  "wrappedKey":    "<48B>",
  "signature":     "<3373B>"
}
```

- サーバーは `createdAt` をレスポンスに含めない（UI で使わないため）。
- 署名対象・AAD・ID の計算方法は暗号仕様 §6〜§8。

### 3.3 共有結果モードのレコード

```jsonc
// SharedScheduleRecord
{
  "scheduleId": "<32B>",
  "joinVerifier": "<32B>",
  "deleteVerifier": "<32B>",
  "form": { "iv": "<12B>", "ciphertext": "<1・2・4・8・16・32 KiB のいずれか + 16B>" }
}
// SharedResponseRecord
{ "responseId": "<32B>", "iv": "<12B>", "ciphertext": "<4112B>" }
```

レコードと書き込みボディはすべて strict スキーマで検査する。暗号文はデコード後の長さを上の値に制限する。SR1 の応答には `editVerifier` や登録時刻を含めない。ID と検証値の計算は暗号仕様 §14。

---

## 4. エンドポイント詳細

### 4.0 処理パイプライン（暗号仕様 §9.3 と同一）

主催者のみが結果を閲覧するモードの処理順は次のとおり。暗号仕様 §9.3 と同じ手順を使う。共有結果モードの処理順は §4.9。共通の `runPipeline` は `auth` に `{ kind: "signature"; key(...) }` または `{ kind: "token"; check(...) }` を受け取る。

| 手順 | 対象 | 処理 | 失敗時 |
|---|---|---|---|
| 1 | 全 API | ルート照合（ID 形式、末尾スラッシュなし、クエリ文字列が空） | 404 `not_found` |
| 2 | W1〜W5 | `Content-Type` のメディアタイプ部が `application/json`（パラメータ許容） | 415 `unsupported_media_type` |
| 3 | W1〜W5 | ボディ上限（宣言と実バイト数が 98,304 以下）と生バイト列の読み取り。M1 は空バイト列 | 413 `payload_too_large` |
| 4 | W1〜W5, M1 | 署名ヘッダーの存在と形式 | 401 `auth_required` |
| 4 | W1〜W5, M1 | タイムスタンプ境界: `abs(serverNow − timestamp) ≤ 300` 秒なら合格、`> 300` 秒なら不合格 | 401 `auth_expired` |
| 5 | W1〜W5 | JSON 解釈 | 400 `invalid_json` |
| 5 | W1〜W5 | zod スキーマ（strict、長さ、`formVersion` の規則、パスとボディの ID 一致） | 400 `invalid_request` |
| 6 | W2 | 対象日程の `join_verifier` 列だけを読み、`joinToken` から計算した値と照合 | 404 `not_found` / 401 `auth_invalid` |
| 6 | W1, W2 | 検証用公開鍵の決定: ボディの公開鍵の Self-Certifying ID がボディの ID と一致 | 400 `invalid_request` |
| 6 | W3, W4, W5, M1 | DB から検証用公開鍵の列だけを読む。W3 はボディの回答者公開鍵との一致も確認 | 404 `not_found` / 400 `invalid_request` |
| 7 | W1〜W5, M1 | 生バイト列でのハイブリッド署名検証 | 401 `auth_invalid` |
| 8 | W1〜W5 | Turnstile | 403 `turnstile_failed` / 503 `turnstile_unavailable` |
| 9 | W1〜W5, M1 | DB の条件付き書き込み（M1 は読み取り）と結果の判別（§6） | 404 / 409 / 500 |

- R1・R2 は手順 1 と 9（読み取り）だけを行う。
- 手順 4 を JSON 解釈より前に、手順 7 を Turnstile より前に置く理由は暗号仕様 §9.3。時計ずれや鍵違いで使い捨てトークンを消費しない。
- W1・W2 も Turnstile（手順 8）は DB の判定（手順 9、`already_exists` を含む）より前に行う。UI 仕様 §3.4 の「同じ内容で再送信」は Turnstile を必要とするため、これと一致する。

### 4.1 R1 `GET /api/schedules/:scheduleId`

- 200: `ScheduleRecord`
- 404 `not_found`

### 4.2 R2 `GET /api/schedules/:scheduleId/responses/:responseId`

- `schedule_id` と `id` の両方が一致する行だけを返す。
- 200: `ResponseRecord`
- 404 `not_found`

### 4.3 M1 `GET /api/schedules/:scheduleId/manage`

- リクエスト署名（主催者、DB の公開鍵）。署名対象のボディは空。
- 200:

```jsonc
{
  "schedule": ScheduleRecord,
  "responses": ResponseRecord[]   // created_at 昇順、同時刻は id 昇順。最大 200 件（§7）
}
```

- 401 `auth_required` / `auth_expired` / `auth_invalid`、404 `not_found`
- 回答は 1 回の応答ですべて返す（ページ分割しない）。回答件数の上限（200 件）により、応答の最大は約 2.9 MB（回答 1 件あたり約 14 KB）に収まる。「一部の回答だけ取得できない」状態は起きず、取得の失敗は全体の通信エラー（E-M5）になる（UI 仕様 §4.7）。クライアントは 200 件を超える応答を検証前に拒否する（E-M3）。

### 4.4 W1 `POST /api/schedules`

リクエスト（主催者のリクエスト署名付き）:

```jsonc
{ "turnstileToken": "<1〜2048文字>", "schedule": ScheduleRecord }
```

処理（§4.0 の手順に対応）:

- 手順 5: `schedule.form.formVersion` は 1 でなければ 400 `invalid_request`。
- 手順 6: `organizerPublicKey` から暗号仕様 §6.3 で計算した値が `schedule.scheduleId` と一致しなければ 400 `invalid_request`。
- 手順 7: `organizerPublicKey` の `mlDsa65`・`ed25519` でリクエスト署名を検証する。
- 手順 8: Turnstile（`action = "create"`）。
- 手順 9: §6.5。

応答: 201 `{ "scheduleId": "<43文字>" }`。409 `already_exists`。

**サーバーが封筒の署名を検証しない理由**: 封筒の署名は、閲覧するクライアントが必ず検証する（暗号仕様 §7.5・§8.5）。リクエスト署名で鍵の所持を確かめれば、鍵を持たない第三者による登録は防げる（暗号仕様 §9.5）。鍵を持つ本人が自分のデータに無意味な封筒を書くことはサーバーで検証しても防げず、信頼の判断材料にもならない。一方で ML-DSA-65 の検証は Workers の CPU 時間を消費する（Node 上の計測で 1 回あたり約 3ms）。このため、サーバーでの署名検証は 1 リクエストあたりリクエスト署名 1 回に限る。

### 4.5 W2 `POST /api/schedules/:scheduleId/responses`

リクエスト（回答者のリクエスト署名付き）:

```jsonc
{ "turnstileToken": "<1〜2048文字>", "joinToken": "<32B>", "response": ResponseRecord }
```

処理:

- 手順 6: 対象日程の `join_verifier` 列を読み、`joinToken` を暗号仕様 §9.5 に従って照合する。日程がなければ 404、検証値が一致しなければ 401。次に `respondentPublicKey` から暗号仕様 §6.5 で計算した値が `response.responseId` と一致しなければ 400 `invalid_request`。
- 手順 7: `respondentPublicKey` の `mlDsa65`・`ed25519` でリクエスト署名を検証する。
- 手順 8: Turnstile（`action = "answer"`）。
- 手順 9: 原子的な登録と判別（§6.2）。

応答: 201 `{ "responseId": "<43文字>" }`。409 `already_exists` / `form_version_mismatch` / `response_limit_reached`、404 `not_found`。

W2 の参加トークン、残る登録制限と編集ロックの詳細は暗号仕様 §9.5。

### 4.6 W3 `PUT /api/schedules/:scheduleId/responses/:responseId`

リクエスト（回答者のリクエスト署名付き）:

```jsonc
{ "turnstileToken": "<1〜2048文字>", "response": ResponseRecord }
```

処理:

- 手順 5: パスとボディの `responseId` が違えば 400 `invalid_request`。
- 手順 6: 回答行（`schedule_id` と `id` が一致）から回答者の公開鍵を読む。なければ 404。ボディの `respondentPublicKey` が DB の値とバイト列で一致しなければ 400 `invalid_request`（公開鍵の差し替えは不可）。
- 手順 7: DB の公開鍵でリクエスト署名を検証する。
- 手順 8: Turnstile（`action = "answer-update"`）。
- 手順 9: 条件付き UPDATE（§6.4）。

応答: 200 `{ "responseId": "<43文字>" }`。409 `form_version_mismatch`、404 `not_found`。

### 4.7 W4 `PATCH /api/schedules/:scheduleId/manage`

リクエスト（主催者のリクエスト署名付き）:

```jsonc
{ "turnstileToken": "<1〜2048文字>", "form": { "formVersion": N, "iv": …, "ciphertext": …, "signature": … } }
```

- `form.formVersion` は「クライアントが編集の元にした版 + 1」。2 以上 2^32−1 以下でなければ 400 `invalid_request`（暗号仕様 §5.3）。
- 主催者の公開鍵は変更できない（ボディに含めない）。
- 応答が届かずに再送するときは、作成済みの封筒（同じ `formVersion`・暗号文・署名）をそのまま送る（暗号仕様 §5.3）。サーバーは同じ封筒がすでに保存されていれば成功として扱う（§6.3）。

処理: 手順 6 で DB の主催者公開鍵を読み、手順 7 で検証、手順 8 で Turnstile（`action = "schedule-edit"`）、手順 9 で原子的な更新と判別（§6.3）。

応答: 200 `{ "formVersion": N }`。409 `schedule_locked` / `form_version_mismatch`、404 `not_found`。

### 4.8 W5 `DELETE /api/schedules/:scheduleId/manage`

リクエスト（主催者のリクエスト署名付き）: `{ "turnstileToken": "<1〜2048文字>" }`

処理: 手順 6 で DB の主催者公開鍵を読み、手順 7 で検証、手順 8 で Turnstile（`action = "schedule-delete"`）、手順 9 で §6.5。

応答: 200 `{}`。404 `not_found`（削除時点で存在しなかった場合を含む）。

### 4.9 共有結果モード

書き込みでは §4.0 の手順 1・2・3・5 を行い、手順 6 の `auth.check` で下記の照合を行う。成功後に手順 8（Turnstile）、手順 9（D1）の順に進む。署名の手順 4・7 は主催者のみが結果を閲覧するモードに適用する。トークンを渡さない場合や、渡した文字列が正規 Base64url の 32 B でない場合は、対象の存在を確認してから 401 を返す。書き込みボディのトークンに文字列以外の値を指定した場合は、手順 5 で 400 を返す。

| ID | リクエスト | 照合と結果 |
|---|---|---|
| SR1 | `X-Schedule-Token: <joinToken>` | 最初に対象日程の `join_verifier` 列だけを読む。日程がなければ 404、トークンが欠落・形式不正・不一致なら 401 `auth_invalid`。合格後に日程と回答を同じ D1 バッチで取得して 200 `{ schedule, responses }`。回答は `created_at` 昇順、同時刻は `id` 昇順で最大 200 件。認証前に件数や暗号文を取得しない。 |
| SW1 | `{ turnstileToken, schedule }` | 両検証値とフォームの IV・暗号文から内容アドレスを再計算する。不一致なら 400 `invalid_request`。Turnstile は `create`。201 `{ scheduleId }`。登録済み・削除済みの ID は 409 `already_exists`。 |
| SW2 | `{ turnstileToken, joinToken, editVerifier, response }` | `join_verifier` を読み、対象なしで 404、トークン不正で 401。その後 `editVerifier` から再計算した ID が `response.responseId` と違えば 400。Turnstile は `answer`。201 `{ responseId }`。競合の判定順は §6.6。 |
| SW3 | `{ turnstileToken, editToken, response }` | パスとボディの回答 ID が違えば手順 5 で 400。日程 ID と回答 ID の両方が一致する行の `edit_verifier` を読み、対象なしで 404、トークン不正で 401。Turnstile は `answer-update`。200 `{ responseId }`。 |
| SW5 | `{ turnstileToken, deleteToken }` | `delete_verifier` を読み、対象なしで 404、トークン不正で 401。Turnstile は `schedule-delete`。200 `{}`。 |

`schedule` は `SharedScheduleRecord`、`response` と `responses` の各要素は `SharedResponseRecord`。作成・回答登録の結果確認には SR1 を使う。SR1 の最大応答サイズは約 1.2 MB。

---

## 5. D1 スキーマ（Drizzle ORM）

`apps/worker/src/db/schema.ts`。マイグレーションは Drizzle Kit で生成し、レビューしたファイルをコミットする（ビルド中に生成しない。legacy と同じ運用）。

### 5.1 `schedules`

| 列 | 型 | 制約 | 内容 |
|---|---|---|---|
| `id` | text | PRIMARY KEY | `scheduleId` |
| `join_verifier` | text | NOT NULL | W1 で設定する Base64url の検証値 |
| `organizer_xwing_pk` | text | NOT NULL | Base64url |
| `organizer_mldsa_pk` | text | NOT NULL | Base64url |
| `organizer_ed25519_pk` | text | NOT NULL | Base64url |
| `form_version` | integer | NOT NULL | 現在の版 |
| `form_iv` | text | NOT NULL | |
| `form_ciphertext` | text | NOT NULL | |
| `form_signature` | text | NOT NULL | |
| `created_at` | text | NOT NULL | ISO 8601（UTC） |

- 一意インデックス `schedules_id_version_uidx (id, form_version)`。`responses` の複合外部キーの参照先にするために必要（SQLite は外部キーの参照先に主キーまたは一意インデックスを要求する）。

### 5.2 `responses`

| 列 | 型 | 制約 | 内容 |
|---|---|---|---|
| `id` | text | PRIMARY KEY | `responseId` |
| `schedule_id` | text | NOT NULL | |
| `form_version` | integer | NOT NULL | 回答が対象とする版 |
| `respondent_mldsa_pk` | text | NOT NULL | |
| `respondent_ed25519_pk` | text | NOT NULL | |
| `key_commitment` | text | NOT NULL | Base64url |
| `iv` | text | NOT NULL | |
| `ciphertext` | text | NOT NULL | |
| `kem_ciphertext` | text | NOT NULL | |
| `wrap_iv` | text | NOT NULL | |
| `wrapped_key` | text | NOT NULL | |
| `signature` | text | NOT NULL | |
| `created_at` | text | NOT NULL | |

- **複合外部キー** `(schedule_id, form_version) REFERENCES schedules(id, form_version) ON DELETE CASCADE`（`ON UPDATE` は既定の `NO ACTION`）。W5 で回答を同じ文の中で消すことと、回答が参照している版を W4 で書き換えられないこと（§6.3 の条件の多重防御）に使う。
- インデックス `responses_schedule_idx (schedule_id, created_at)`（M1 の並び順と、§6.2 の件数の数え上げに使う）。
- Drizzle では `foreignKey({ columns: [t.scheduleId, t.formVersion], foreignColumns: [schedules.id, schedules.formVersion] }).onDelete("cascade")` で定義する。
- D1 は外部キー制約を既定で強制する。ワーカーのテスト（Miniflare の D1）で、外部キー違反が実際にエラーになることを確かめるテストを置く（§10）。

### 5.3 SQL の書き方

- legacy と同じく、SQL を文字列で組み立てない。Drizzle のクエリビルダー（`insert` / `insert().select()` / `update` / `delete` / `select`、`and` / `eq` / `lt` / `exists` / `notExists`、`count`）と `db.batch()` を使う。
- クエリビルダーで書けない式（`INSERT … SELECT` の選択列に置く定数、判別用スナップショットのスカラー副問い合わせ）だけ、Drizzle の `sql` タグ付きテンプレートを使う。値は必ずバインド変数（`${value}`）として渡し、文字列連結・`sql.raw` は使わない。`sql` を使ってよいのはリポジトリ（`db/schedules.ts`・`db/responses.ts`）の中だけとする。
- 条件付きの書き込み（W2・W3・W4）は、**書き込み文と判別用スナップショットの SELECT を同じ `db.batch([書き込み, スナップショット])` で実行する**（§6.1）。D1 の batch は 1 つの SQLite トランザクションとして順に実行され、途中に他のリクエストの書き込みが入らない。D1 には対話的なトランザクション（BEGIN〜COMMIT をまたいでアプリの処理を挟むもの）がないため、「読んでから判定して書く」方式は使わない。
- **DB の例外は 409 などに読み替えない。** batch（または単独の書き込み文）が例外を投げたら、そのまま 500 `internal_error` にする（内部障害を競合と取り違えないため）。batch は例外時に全体がロールバックされる。本仕様の書き込み文は条件をすべて `WHERE` で判定するため、正常な競合では例外は起きない。

### 5.4 共有結果モードのテーブル

全列を `text NOT NULL` とし、時刻は ISO 8601（UTC）で格納する。

| テーブル | 列と制約 |
|---|---|
| `shared_schedules` | `id`（主キー）、`join_verifier`、`delete_verifier`、`form_iv`、`form_ciphertext`、`created_at` |
| `shared_responses` | `id`（主キー）、`schedule_id`（`shared_schedules.id` への外部キー、`ON DELETE CASCADE`）、`edit_verifier`、`iv`、`ciphertext`、`created_at`。索引は `shared_responses_schedule_idx (schedule_id, created_at)`。 |
| `shared_deleted_schedules` | `id`（主キー）、`deleted_at`。削除した内容アドレスの再登録を恒久的に拒否するために保持する。 |

---

## 6. 原子的な競合制御（UI 仕様 §4.6 との整合）

### 6.1 方針

| 書き込み | 原子的に判定する条件 | 実現方法 |
|---|---|---|
| W2 初回回答 | 回答 ID が未登録、日程が存在、送られた `formVersion` = 現在の版、回答件数 < 200 | 条件付き `INSERT … SELECT … WHERE` |
| W3 回答の更新 | 回答が存在し、送られた `formVersion` = 回答の版 | 条件付き `UPDATE … WHERE` |
| W4 編集保存 | 回答 0 件、現在の版 = 送られた版 − 1 | 条件付き `UPDATE … WHERE … AND NOT EXISTS (回答)` |

- **書き込み文と判別用スナップショットを同じ `db.batch([...])`（D1 の単一トランザクション）で実行する。** batch の 1 文目が条件付きの書き込み、2 文目が判別用の SELECT である。2 文目は 1 文目の直後の状態（同じトランザクションの中で、他のリクエストの書き込みが入らない状態）を読むため、書き込みが 0 行に終わった理由を、書き込み時点と同じ状態で判別できる。別々のクエリに分けると、その間に他のリクエストが `form_version` を進めるなどして、正常な競合を 500 と誤分類しうるため、分けない。
- 1 文目の `meta.changes` が 1 なら成功とし、2 文目の結果は使わない。0 なら 2 文目の結果から理由を決める。どの理由にも当たらない場合は想定外として 500 にする（同じスナップショットで判定するため、正常な競合では起きない）。
- W4 が先に成功すると `schedules.form_version` が変わるため、古い版を参照する W2 の `INSERT … SELECT` は選択行が 0 になる。W2 が先に成功すると回答が 1 件になるため、W4 の UPDATE は `NOT EXISTS` を満たさず 0 行になる。回答が参照する `form_version` は外部キー（`ON UPDATE NO ACTION`）でも保護される。
- Drizzle では `db.batch([db.insert(…).select(…), db.select({ … }).from(…)])` のように、ビルダーで作った文を配列で渡す。

### 6.2 W2 の手順

```
db.batch([
  -- 1 文目: 書き込み
  INSERT INTO responses (id, schedule_id, form_version, respondent_mldsa_pk, …, key_commitment, …, created_at)
  SELECT :responseId, s.id, s.form_version, :mldsaPk, …, :commitment, …, :now
    FROM schedules AS s
   WHERE s.id = :scheduleId
     AND s.form_version = :formVersion
     AND NOT EXISTS (SELECT 1 FROM responses WHERE id = :responseId)
     AND (SELECT count(*) FROM responses WHERE schedule_id = :scheduleId) < 200,
  -- 2 文目: 判別用スナップショット
  SELECT (SELECT schedule_id FROM responses WHERE id = :responseId)         AS existingScheduleId,
         (SELECT form_version FROM schedules WHERE id = :scheduleId)      AS currentVersion,
         (SELECT count(*) FROM responses WHERE schedule_id = :scheduleId) AS responseCount
])
├ 例外                → 500 internal_error（読み替えない）
├ 1 文目 changes = 1  → 201
└ 1 文目 changes = 0  → 2 文目で判定（この順）:
     a. existingScheduleId が NULL でない → 409 already_exists
     b. currentVersion が NULL            → 404 not_found
     c. currentVersion ≠ :formVersion    → 409 form_version_mismatch
     d. responseCount ≥ 200              → 409 response_limit_reached
     e. どれにも当たらない                → 500 internal_error
```

- 手順 6 で日程がなければ 404 を返す。上記の **書き込み時の判別**では `already_exists` を版の不一致より先に返す。登録に成功した W2 を、応答が届かずにクライアントが再送した場合、判定順として版の不一致より先に「登録済み」を返す。クライアントはこれを受けて R2 で結果を確認し、成功として扱える。
- `responses.id` は主キーで日程をまたいで一意である。`responseId` は回答者の公開鍵のハッシュで、W2 にはその秘密鍵による署名が必要なため、他人の `responseId` を別の日程に登録することはできない（暗号仕様 §9.5）。
- W5 と同時に実行された場合: 日程が先に消えれば選択行 0 → b（回答も同じ文で消えているため a は偽）→ 404。W2 が先なら回答は登録され、続く W5 で一緒に消える。

### 6.3 W4 の手順

```
db.batch([
  -- 1 文目: 書き込み
  UPDATE schedules
     SET form_version = :new, form_iv = :iv, form_ciphertext = :ct, form_signature = :sig
   WHERE id = :id
     AND form_version = :new - 1
     AND NOT EXISTS (SELECT 1 FROM responses WHERE schedule_id = :id),
  -- 2 文目: 判別用スナップショット
  SELECT s.form_version, s.form_iv, s.form_ciphertext, s.form_signature,
         EXISTS (SELECT 1 FROM responses WHERE schedule_id = :id) AS hasResponses
    FROM (SELECT :id AS id) AS k LEFT JOIN schedules AS s ON s.id = k.id
])
├ 例外                → 500 internal_error
├ 1 文目 changes = 1  → 200
└ 1 文目 changes = 0  → 2 文目で判定（この順）:
     a. form_version が NULL（日程なし）                                 → 404 not_found
     b. 保存済みの封筒が送られた封筒と全体一致
        （form_version = :new かつ form_iv = :iv かつ form_ciphertext = :ct
          かつ form_signature = :sig）                                    → 200（応答喪失後の再送）
     c. hasResponses                                                     → 409 schedule_locked
     d. form_version ≠ :new − 1                                          → 409 form_version_mismatch
     e. どれにも当たらない                                                → 500 internal_error
```

- **同一封筒の再送の判定は、期待した次の版・IV・暗号文・署名の 4 つすべての一致で行う。** サーバーは封筒の署名を検証しない（§4.4）ため、署名の一致だけには頼らない。比較は Base64url の正規表記（暗号仕様 §3.1）どうしの文字列一致でよい（デコード結果が同じなら表記も同じ）。
- `schedule_locked` を `form_version_mismatch` より先に判定する。回答が 1 件以上あれば、版をそろえても編集できないため、UI は S7 に切り替える（UI 仕様 §4.6）のが正しい。
- b に当たらない `form_version_mismatch` は、同じ管理用 URL を別のタブや端末で開き、先に保存した場合に起きる。UI の扱いは実装計画 §7.11・§10。

### 6.4 W3 の手順

```
db.batch([
  -- 1 文目: 書き込み
  UPDATE responses
     SET key_commitment = …, iv = …, ciphertext = …, kem_ciphertext = …, wrap_iv = …, wrapped_key = …, signature = …
   WHERE id = :responseId AND schedule_id = :id AND form_version = :formVersion,
  -- 2 文目: 判別用スナップショット
  SELECT (SELECT form_version FROM responses WHERE id = :responseId AND schedule_id = :id) AS currentVersion
])
├ 例外                → 500 internal_error
├ 1 文目 changes = 1  → 200
└ 1 文目 changes = 0  → 2 文目で判定:
     a. NULL                → 404 not_found（パイプラインの手順 6 の後に日程が削除された）
     b. ≠ :formVersion      → 409 form_version_mismatch
     c. どれにも当たらない   → 500 internal_error
```

- **同時更新は最終書き込み優先（Last-Write-Wins）とする。** 同じ回答編集用 URL を複数のタブ・端末で開いて W3 を同時に送った場合、D1 が後に実行した UPDATE の封筒が残り、先の更新は上書きされる。版やリビジョンによる楽観的排他は行わない（回答を書き換えられるのはその回答編集用 URL を持つ人だけで、本人の操作どうしの競合のため）。上書きされた側にも 200 が返る。
- 回答が 1 件以上ある日程は版が変わらないため、正常な運用では b は起きない。改ざんや実装誤りの検出用に残す。
- 同じ封筒の再送は、同じ値での UPDATE になり 200 を返す（冪等）。

### 6.5 W1・W5

- W1: `INSERT … ON CONFLICT (id) DO NOTHING`（単独の文）。`changes = 0` なら 409 `already_exists`（理由はこの 1 つだけなので判別用 SELECT は不要）、例外は 500。
- W5: `DELETE FROM schedules WHERE id = ? RETURNING id`（単独の文）。戻り値が 0 行なら 404、例外は 500。回答は `ON DELETE CASCADE` で同じ文の中で消える。D1 の `meta.changes` は連鎖削除も数えるため、削除した日程の有無は `RETURNING` で判定する。

### 6.6 共有結果モードの書き込み

- SW1 は削除記録が存在しない場合だけ `INSERT … SELECT … ON CONFLICT DO NOTHING` を実行する。挿入がなければ 409 `already_exists`。
- SW2 は日程の存在、回答 ID の未登録、回答件数が 200 件未満であることを 1 文で判定して挿入する。同じ D1 バッチの読み取りで、挿入できなかった場合を `already_exists` → `not_found` → `response_limit_reached` の順で判定する。
- SW3 は `id` と `schedule_id` の両方を条件に IV と暗号文を更新する。最後に書き込んだ回答が残る。照合後に削除され更新できなければ 404。
- SW5 は日程行がある場合だけ削除記録を挿入し、同じ D1 バッチで日程行を削除する。回答は外部キーで連鎖削除する。照合後の競合で日程行が消えていた場合は 404。削除記録の挿入と日程の削除は一括で確定する。

---

## 7. サイズ上限

| 項目 | 上限 | 根拠 |
|---|---|---|
| セル数 | **2,976**（31 日 × 96 時間帯。フォーム平文のスキーマで検証。暗号仕様 §7.1） | 日数・時間帯数の上限から導かれる実効最大。legacy の 3,000 は使わない |
| フォーム平文・暗号文 | 1,024 / 2,048 / 4,096 / 8,192 / 16,384 / 32,768 B の最小区分。暗号文は各区分に 16 B 加算 | JSON の最大は 18,735 B（暗号仕様 §7） |
| 回答平文・暗号文 | パディング後の平文は 4,096 B、暗号文は常に 4,112 B | JSON の最大は 3,060 B（暗号仕様 §8） |
| `turnstileToken` | 2,048 文字 | legacy と同じ |
| リクエストボディ | 96 KiB | 最大の W1 はフォーム暗号文の Base64url 約 43.7 KB に署名・公開鍵・トークンなどを加えたサイズ |
| 1 日程あたりの回答数 | **200 件**（W2 の書き込み文で原子的に判定。超えたら 409 `response_limit_reached`） | M1 の応答（最大約 2.9 MB）と、Workers のメモリ（128 MB）・JSON 化の CPU 時間、クライアントでの 1 件ずつの検証時間（暗号仕様 §8.5）を抑えるため。実環境での計測は実装計画 §11 |

---

## 8. Turnstile

| 項目 | 仕様 |
|---|---|
| 対象 | W1〜W5（UI 仕様 §5.11）と SW1・SW2・SW3・SW5（§4.9） |
| トークンの置き場所 | リクエストボディの `turnstileToken`。作成・初回回答の保留状態の `requestBody` にはトークンを含めず、送信のたびに新しいトークンを付ける。W1・W2 ではトークンも署名対象に含める |
| `action` | W1 `create` / W2 `answer` / W3 `answer-update` / W4 `schedule-edit` / W5 `schedule-delete`。SW1・SW2・SW3・SW5 は対応する action を再利用する。定数は `packages/shared` に置き、クライアントとサーバーで共有する |
| サーバー検証 | Cloudflare の固定 URL `https://challenges.cloudflare.com/turnstile/v0/siteverify` に `secret`・`response`・`remoteip`（`CF-Connecting-IP`）を送る。`success === true`、期待する `action`、許可リストと完全一致する `hostname` を検証する。公式の成功用テスト秘密鍵を使い、応答に `action` キー自体がない場合に限り `action` の一致を免除する。 |
| 失敗 | `success` が false（`timeout-or-duplicate` を含む）・`action` 不一致・`hostname` 不一致 → 403 `turnstile_failed`。siteverify が 5xx・リダイレクト・通信失敗 → 503 `turnstile_unavailable` |
| `cData` | 使わない。`action` にも鍵や平文を入れない |

### 8.1 環境変数

| 名前 | 種別 | 本番 | ローカル開発・E2E |
|---|---|---|---|
| `TURNSTILE_SECRET_KEY` | Worker のシークレット | Cloudflare で発行した秘密鍵 | `1x0000000000000000000000000000000AA` |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Worker の `vars`（カンマ区切り。前後の空白を除き、小文字で比較） | 本番のホスト名を明示的に列挙する。 | `example.com` |
| `VITE_TURNSTILE_SITE_KEY` | ビルド時に `apps/web` へ埋め込む公開値。本番ビルドで未設定の場合は送信前の確認を利用不可にする | Cloudflare で発行したサイトキー | `1x00000000000000000000AA` |

### 8.2 ローカル開発と E2E の公式テストキー

- ブラウザはすべての環境で `https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit` を直接読み込む。E2E は本番と同じ CSP でウィジェットが動作し、`XXXX.DUMMY.TOKEN.XXXX` が発行されることを確認する。
- `wrangler dev` はローカル開発では `.dev.vars`、E2E では明示した `--env-file .dev.vars.example` を読む。成功用テスト秘密鍵の応答は `hostname: "example.com"` を返し、`action` キーを含まない。`action` が存在する場合はテスト秘密鍵でも期待値との一致が必要。
- Worker の Layer 1・2 は注入した `fetch` で応答を検証する。Layer 2 は `timeout-or-duplicate` を 403 `turnstile_failed` に変換することを確認する。E2E は拒否後の保留の維持と、時計ずれで同じトークンを使って再署名する動作を確認する（実装計画 §4.5 の E16・E18）。 [Cloudflare のテストキー仕様](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)

`401 auth_expired` の `serverTime` は、クライアントが時計のずれを補正して 1 回だけ署名し直すために使う（暗号仕様 §9.4）。

### 8.3 WAF とレート制限

Cloudflare Free ではレート制限を 1 ルール設定できる。メソッドで分けず、URI パスが `/api/` で始まるものを IP ごとに数える。設定例は 10 秒あたり 60 リクエストを超えたら 10 秒間 Block。別の WAF カスタムルールで `/api/*` の GET・POST・PUT・PATCH・DELETE 以外を Block する。 [Cloudflare のレート制限仕様](https://developers.cloudflare.com/waf/rate-limiting-rules/)

HTTP から HTTPS へのリダイレクトはカスタムドメインのゾーン設定で有効にする。 [Always Use HTTPS](https://developers.cloudflare.com/ssl/edge-certificates/additional-options/always-use-https/)

---

## 9. Worker の構成

```
apps/worker/src/
  index.ts              Hono アプリの組み立てとエラーハンドラ
  routes/
    schedules.ts        R1, W1
    manage.ts           M1, W4, W5
    responses.ts        R2, W2, W3
    shared.ts           SR1・SW1・SW2・SW3・SW5
  http/
    body.ts             生ボディの読み取り（上限・Content-Type）と JSON 解釈
    errors.ts           ApiError（status, code）と JSON 化
    headers.ts          共通レスポンスヘッダー
  auth/
    requestSignature.ts 署名ヘッダーの解析・時刻境界・署名検証（packages/crypto を呼ぶ）
  pipeline.ts           §4.0 の手順を順に適用する共通処理
  turnstile.ts          siteverify
  db/
    schema.ts           Drizzle スキーマ
    schedules.ts        schedules のクエリ（§6 の手順）
    responses.ts        responses のクエリ（§6 の手順）
    shared.ts           共有結果モードのクエリ（§6.6）
```

- 署名付きリクエストと共有結果モードの書き込みは `pipeline.ts` を使う。各ルートはスキーマ、認証方法、該当する場合の Turnstile action、手順 9 の処理を渡す。
- リポジトリは判別結果を `{ ok: true } | { ok: false; reason: "already_exists" | "form_version_mismatch" | "schedule_locked" | "response_limit_reached" | "not_found" }` で返し、HTTP への変換はルート側で行う。DB の例外はリポジトリで捕まえず、エラーハンドラで 500 にする。
- 500 応答は `{ event, method, path, status, errorType }` をログに出す。`path` はルートのテンプレートを使い、クエリやパラメータの実値、ボディ、ヘッダー、例外のメッセージは出力しない。

---

## 10. テスト要件（`apps/worker`）

`@cloudflare/vitest-plugin` で実 D1（Miniflare）に対して実行する（実装計画 §4.1 の Layer 2。判定関数の全組み合わせは Layer 1 で行う）。マイグレーションはテストの前に適用する（legacy の `applyD1Migrations` と同じ）。テスト内で `@sa/crypto` を使って本物の封筒とリクエスト署名を作る。

| 分類 | テスト |
|---|---|
| 正常系 | W1 → R1、W2 → R2、M1、W3 → R2、W4 → R1（版が 2）、W5 → R1 が 404・回答も消える |
| 409 の区別 | W1 の同一 ID 再送 → `already_exists`。W2 の同一 ID 再送 → `already_exists`。W4 後の古い版での W2 → `form_version_mismatch`。W2 後の W4 → `schedule_locked`。古い版での W4 → `form_version_mismatch`。200 件登録後の W2 → `response_limit_reached` |
| 判定順 | 登録済みの `responseId` で版も古い W2 → `already_exists`。回答ありかつ版も古い W4 → `schedule_locked`。保存済みと同じ封筒の W4 再送 → 200。版と署名は同じだが IV または暗号文が異なる W4 → 409 `form_version_mismatch`（全体一致でないと 200 にしない） |
| 原子性 | W2 と W4 を `Promise.all` で同時に送り、どちらか一方だけが成功する（繰り返し実行）。上限直前（199 件）で W2 を 2 件同時に送り、1 件だけ成功する。W2 と W5 の同時実行で 500 にならない。W2・W3・W4 の書き込みと判別 SELECT が同じ `db.batch` で実行されていること（判別 SELECT の直前に別の書き込みを割り込ませられないこと）を、W4 と W4（別タブ）の同時実行で 500 が出ないことで確かめる。W3 の同時更新で、後に実行された封筒が残る（Last-Write-Wins） |
| 将来版と版更新の競合 | 現在の版より先の `formVersion`（現在 + 1）を持つ W2 と、その版へ進める W4 を同時に送る。どちらの順に実行されても 500 にならず、W4 が先なら W2 は 201、W2 が先なら W2 は 409 `form_version_mismatch`・W4 は 200 になる。現在 + 2 以上の版の W2 は常に 409 `form_version_mismatch` |
| 例外の扱い | リポジトリの書き込みが例外を投げるようにした場合（D1 バインディングのスタブ）、409 ではなく 500 になる。外部キー違反が実際に例外になる（D1 が外部キーを強制していることの確認） |
| パイプライン順 | 各手順の失敗が §4.0 の順で返る（例: `Content-Type` 不正かつ署名なし → 415、署名期限切れかつ JSON 不正 → 401 `auth_expired`、JSON 不正かつ署名不正 → 400）。期限切れ・署名不正では siteverify を呼ばない |
| 認証 | W1〜W5・M1 のそれぞれで、署名なし・期限切れ（境界 300 秒は合格、301 秒は不合格）・別の鍵・ボディ改変・パス改変・メソッド改変で 401。期限切れの応答に `serverTime` がある。W1・W2 で、ボディの公開鍵と別の鍵で署名すると 401 |
| 正規パス | 末尾スラッシュ・クエリ文字列付きは 404 |
| Turnstile | Layer 1 でテスト秘密鍵に限った `action` 欠落時の例外、ホスト名の完全一致、本番設定へのテスト値混入防止を検証する。Layer 2 はトークンなし 400、siteverify 失敗 403、`action` 不一致 403、`hostname` が許可リスト外で 403、`timeout-or-duplicate` 403、siteverify 5xx で 503 |
| 認証時の読み取り | W2 の参加トークン欠落・不一致・別日程への再署名付き転用を Turnstile の前に拒否。M1・PATCH・DELETE・W3 は署名が不正なとき公開鍵の列だけを読む |
| Self-Certifying ID | 公開鍵と ID が合わない W1・W2 は 400。W3 で公開鍵を変えると 400 |
| 形式 | 415（`application/json; charset=utf-8` は合格、大文字の `Application/JSON` も合格）・413（宣言と実際の両方）・400（JSON 不正、スキーマ不正、長さ不正） |
| ヘッダー | 全 API 応答に §2.2 のヘッダー |
| 静的アセット | ビルド済みの `apps/web/dist/_headers` が存在し、CSP と HSTS が §2.3 と一致する。本番の `dist/` 内の全ファイルを UTF-8 で検索し、Cloudflare 公式テストキーが含まれていないことを確認する（ビルド成果物の検証。`pnpm test` がビルドを先に行う理由） |

- 共有結果モードは SR1 の先行認証と最大件数・並び順、SW1 の内容アドレスと削除後の再登録拒否、SW2 の 199 件からの同時登録、SW3 の ID 照合・日程をまたぐ編集の拒否・同時更新、SW5 の連鎖削除を D1 統合テストで確認する。認証に失敗した書き込みが Turnstile を呼ばないことと、成功・失敗時の共通ヘッダーを確認する。
