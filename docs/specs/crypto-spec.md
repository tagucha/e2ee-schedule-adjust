# 暗号仕様書

本書は、E2EE 日程調整サービスの暗号方式を定める。`packages/crypto` の実装、`apps/worker` のリクエスト認証、`apps/web` の検証フローはすべて本書を正とする。§1〜§13 は主催者のみが結果を閲覧するモード、§14 は共有結果モードを定める。UI の挙動と文言は `docs/specs/ui-spec.md`、API と DB は `docs/specs/api-and-db-spec.md` を正とする。

- プロトコル識別子: `e2ee-schedule-adjust/v2`（以下 `PROTOCOL`）
- 後方互換は持たない（`AGENTS.md` 方針 1）。形式を変えるときは `PROTOCOL` を変え、旧データは扱わない。

---

## 1. コンセプトと脅威モデル

### 1.1 コンセプト

**セミオネスト（honest-but-curious）なサーバーを前提とした E2EE の日程調整サービス**である。サーバーは決められた処理を正しく実行するが、保存されたデータの中身を知ろうとする可能性がある、という前提に立つ。DB に保存されるタイトル・候補日時・設定・回答（名前と ○/△/×）は、すべてブラウザ内で暗号化してから送信し、サーバーには暗号文と公開情報だけを渡す。

### 1.2 信頼境界

| 区分 | 対象 |
|---|---|
| 信頼境界の内側（プラットフォーム） | Cloudflare Workers・Workers Static Assets・D1、および配信されるフロントエンド JS、同じ文書で読み込む Cloudflare Turnstile の外部 JS（`challenges.cloudflare.com`） |
| サーバーに期待すること | 配信する JS を書き換えないこと。API を本書と API 仕様どおりに実行すること |
| サーバーに期待しないこと | 保存データを読まないこと（読もうとしても読めない設計にする） |

### 1.3 守るもの・検知するもの・守らないもの

| 区分 | 内容 | 実現手段 |
|---|---|---|
| 守る（機密性） | サーバー運営者や DB を見た人が、タイトル・候補日時・設定・名前・回答を読めない | AES-256-GCM（§5）。鍵は URL の `#` 以降にだけ置き、サーバーへ送らない |
| 検知する（真正性） | サーバー上の日程データ・回答データの差し替えや改ざん | Self-Certifying ID（§6）とハイブリッド署名（§4）の検証。不一致は表示を中止する |
| 認可（サーバー側） | 日程の登録・閲覧一覧・編集・削除は主催者だけ、回答の登録・更新はその回答者だけが行える | リクエスト署名（§9）。登録（W1・W2）は送信する公開鍵で、それ以降は DB に保存された公開鍵で検証する。W2 は参加トークンも照合する |
| 守らない | 配信 JS 自体の改ざん、Turnstile JS の改ざん、端末やブラウザの侵害、URL（鍵）の漏洩 | 範囲外。UI でも約束しない（UI 仕様 §1.2） |
| 確かめられない | 表示している内容が最新版であること（鮮度）、回答に欠落がないこと（完全性）、署名者が現実の誰であるか（本人性） | 範囲外。サーバーは古い版を返したり、一部を返さなかったりできる |

**サーバーが知りうるメタデータ**

| 項目 | 観測できること |
|---|---|
| ID と公開鍵 | `scheduleId`・`responseId`、各レコードの公開鍵と関連付け、各回答の `keyCommitment` |
| 参加トークン | 日程の `joinVerifier` と W2 リクエストの `joinToken`。DB には `joinVerifier` を保存 |
| フォームの大きさ | 1〜32 KiB の 6 段階のパディング区分 |
| フォームの版 | `formVersion` から分かる編集回数 |
| 回答件数と初回登録時刻 | 日程ごとの件数、日程と各回答の `created_at`。回答本文の暗号文は固定長 |
| 更新・管理取得の時刻 | W3 の更新時刻はリクエストログから観測できる。DB に最終更新時刻の列はない。有効な署名付き M1 は管理鍵の所持者からの取得として観測できる |
| 接続情報 | Cloudflare のリクエストログや Turnstile で扱われる送信元 IP アドレス・User-Agent |

サーバーによるロールバックやクライアントごとの応答の出し分けは検知できない。たとえば、W3 より前の署名済み回答を再提示したり、古いフォーム版や異なる回答の集合を返したりできる。

### 1.4 誰が何を読めるか（UI 仕様 §1.2 との整合）

| データ | 復号に必要な鍵 | 持っている人 |
|---|---|---|
| フォーム定義（タイトル・候補・設定） | `formKey` | 回答用 URL を持つ人、管理用 URL を持つ人（`masterSeed` から導出） |
| 回答本文（名前・○/△/×） | `responseKey` | その回答の回答編集用 URL を持つ人（`responseSeed` から導出）、主催者（X-Wing 秘密鍵で鍵ラップを解く） |
| すべて | — | サーバー・DB は読めない（暗号文と公開鍵のみ） |

回答編集用 URL を持つ人が読み書きできるのは、その `responseSeed` に対応する 1 件だけである。他の回答の `responseKey` は主催者の X-Wing 公開鍵でしか包まれていないため、回答者は他の回答を読めない。

---

## 2. 使用ライブラリとプリミティブ

`packages/crypto` は Pure TypeScript とし、Node.js 固有 API（`node:*`、`Buffer`）に依存しない。ブラウザと Workers の両方で同じコードを使う。

| 用途 | 方式 | ライブラリ |
|---|---|---|
| ハイブリッド KEM | X-Wing（ML-KEM-768 + X25519 + SHA3-256 Combiner） | `@noble/post-quantum/hybrid.js` の `ml_kem768_x25519` |
| ハイブリッド署名（PQ 側） | ML-DSA-65（FIPS 204、pure 版、hedged 署名） | `@noble/post-quantum/ml-dsa.js` の `ml_dsa65` |
| ハイブリッド署名（古典側） | Ed25519（RFC 8032、厳格検証） | `@noble/curves/ed25519.js` の `ed25519` |
| 対称暗号 | AES-256-GCM（96-bit IV、128-bit タグ） | Web Crypto API（`crypto.subtle`） |
| KDF | HKDF-SHA256 | Web Crypto API。info が 1,024 B を超える場合は `@noble/hashes` 2.4.0 |
| ハッシュ | SHA-256 | Web Crypto API |
| 乱数 | CSPRNG | `crypto.getRandomValues`（noble 内部も同じ） |
| Base64url | RFC 4648 §5、パディングなし | `@scure/base` の `base64urlnopad` |

- ライブラリの API は `packages/crypto/src/primitives/` のラッパーだけから呼ぶ。他のモジュールは noble を直接 import しない。
- ML-DSA のオプションは必ず `{ context }` と書く（`ctx` は正式なオプション名ではなく、0.7.1 では拒否される）。ラッパーの単体テストで、文脈なしの署名が検証に通らないことを確かめる。
- noble の `verify` が不正な形式の入力に例外を投げる場合があるため、ラッパーは例外を捕捉して `false` を返す。
- 長さ（バイト）は次で固定し、ラッパーで入出力を検査する。

| 値 | 長さ |
|---|---|
| X-Wing 公開鍵 / 秘密鍵（シード） / 暗号文 / 共有秘密 | 1216 / 32 / 1120 / 32 |
| ML-DSA-65 公開鍵 / 秘密鍵 / 署名 | 1952 / 4032 / 3309 |
| Ed25519 公開鍵 / 秘密鍵（シード） / 署名 | 32 / 32 / 64 |
| ハイブリッド署名公開鍵（§4.1） | 1984（1952 + 32） |
| ハイブリッド署名（§4.2） | 3373（3309 + 64） |
| AES-GCM 鍵 / IV / タグ | 32 / 12 / 16 |

---

## 3. 共通エンコーディング

### 3.1 文字列と数値

- 文字列は UTF-8 でバイト列にする。
- 整数（`formVersion`）は 4 バイトの符号なしビッグエンディアン（`u32be`）にする。範囲は 1〜2^32−1。
- バイト列は API・URL・`sessionStorage` では Base64url（パディングなし）で表す。デコードでは、文字種 `[A-Za-z0-9_-]` 以外を拒否し、**デコード結果を再エンコードして元の文字列と一致すること**を確かめる（末尾の余りビットが 0 でない表記を拒否し、表記を 1 つに定める）。

### 3.2 長さ前置き連結 `encodeFields`

署名対象・AAD・ハッシュ入力・HKDF の `info` はすべて次の形式で組み立てる。区切り文字の衝突や連結のあいまいさをなくすためである。

```
encodeFields(f1, f2, …, fn) = u32be(len(f1)) || f1 || u32be(len(f2)) || f2 || … || u32be(len(fn)) || fn
```

- 先頭のフィールドは常に `PROTOCOL` の UTF-8、2 番目は用途ラベル（下の各節で定める）とする。これをドメイン分離プレフィックスとして扱う。
- `formVersion` は `u32be` の 4 バイトを 1 フィールドとして入れる。
- 以下の記法: `F(...)` は `encodeFields(UTF8(PROTOCOL), ...)` の略記とする。文字列リテラルは UTF-8 を表す。

---

### 3.3 パディング

ISO/IEC 7816-4 に従い、UTF-8 の JSON に `0x80` を 1 バイト付け、所定の長さまで `0x00` で埋める。復号側は末尾のゼロを取り除き、その直前の `0x80` を確認して取り除く。マーカーがない、マーカーの後にゼロ以外のバイトがある、または §7.2・§8.2 のサイズ規則に合わない場合は `decrypt` で失敗する。続けて UTF-8（不正なバイト列を拒否）、JSON、zod の順で検証する。

## 4. ハイブリッド署名（ML-DSA-65 + Ed25519 Composite）

### 4.1 公開鍵

```
hybridSigPublicKey = mlDsa65PublicKey (1952B) || ed25519PublicKey (32B)
```

API では 2 つを別々のフィールドで送るが、ハッシュや比較ではこの順序で扱う。

### 4.2 署名

用途ラベル `label`（§4.4）とメッセージ `M`（バイト列）に対して:

```
M' = F("composite-signature", label, M)
mlDsaSig = ML-DSA-65.Sign(mlDsaSecretKey, M', context = UTF8(PROTOCOL))   // hedged（既定のランダム化）
edSig    = Ed25519.Sign(ed25519SecretKey, M')
signature = mlDsaSig (3309B) || edSig (64B)                                // 3373B
```

### 4.3 検証

1. `signature` の長さが 3373 バイトでなければ不合格。
2. `M'` を §4.2 と同じく組み立てる。
3. `Ed25519.Verify(edSig, M', ed25519PublicKey, { zip215: false })`（RFC 8032 の厳格検証。非正規な点・`S` を拒否）。
4. `ML-DSA-65.Verify(mlDsaSig, M', mlDsaPublicKey, { context: UTF8(PROTOCOL) })`。
5. **両方が合格したときだけ valid**。どちらか一方でも不合格・例外なら invalid。一方だけの合格を部分的に有効として扱う経路は作らない。
   - 計算量の小さい Ed25519 を先に検証し、不合格なら ML-DSA の検証を省略してよい（判定結果は同じ。検証は公開情報だけを扱うため、時間差は問題にならない）。

### 4.4 用途ラベル

| ラベル | 署名者 | 対象（`M`） | 節 |
|---|---|---|---|
| `form` | 主催者 | フォーム封筒 | §7.3 |
| `response` | 回答者 | 回答封筒 | §8.4 |
| `request` | 主催者 / 回答者 | HTTP リクエスト | §9 |

ラベルが違えば `M'` が必ず異なるため、ある用途の署名を別の用途に流用できない。

---

## 5. 対称暗号と鍵導出

### 5.1 HKDF

```
HKDF(ikm, label, infoFields…) = HKDF-SHA256(
  IKM  = ikm,
  salt = UTF8(PROTOCOL),
  info = F(label, infoFields…),
  L    = 32 bytes)
```

Web Crypto で `importKey("raw", ikm, "HKDF", false, ["deriveBits"])` → `deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, 256)`。 Node の Web Crypto には `info` 1,024 B の上限がある。§8.3 の鍵ラップは 1,266 B になるため、1,024 B を超える場合は全環境で `@noble/hashes/hkdf.js` を使い、同じ HKDF-SHA256、ソルト、info、出力長を指定する。

v2 で追加する用途は `schedule/join-token`（§9.5）と `response/key-commitment`（§8.4）。参加トークンの検証値を計算するハッシュのフレームには `join-verifier` を使う。

### 5.2 AES-256-GCM

```
iv = random(12)
ciphertext = AES-256-GCM.Encrypt(key, iv, plaintext, additionalData = aad, tagLength = 128)   // 末尾 16B がタグ
```

- 鍵は `importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"])`（非エクスポート）で取り込む。生の鍵バイト列は URL 組み立てのために呼び出し側が持つ。
- 復号失敗（タグ不一致）は例外を捕捉し、検証ステージ `decrypt` の失敗として返す（§10）。

### 5.3 IV の再生成と暗号化回数の上限

- **IV は暗号化 1 回ごとに必ず新しく生成する。** W1・W2 の初回、W3（回答の更新）、W4（日程の編集保存）、W2 の 409 `form_version_mismatch` 後の再暗号化、UI 仕様 §3.4「保留を保存できないとき」の入力修正後の再暗号化（シードは変えない）のいずれも、同じ鍵で新しい `random(12)` を使う。IV を保留状態や前回の封筒から再利用しない。
- 再送（UI 仕様 §3.4 の「同じ内容で再送信」、W4 の応答喪失後の再送）は、作成済みの封筒を**暗号化し直さずにそのまま**送る。これは同じ暗号文の再送であり、IV の再利用ではない。
- ランダム 96-bit IV の AES-GCM は、同じ鍵での暗号化を 2^32 回以下に抑える（NIST SP 800-38D §8.3）。鍵ごとの上限と扱い:

| 鍵 | 暗号化の機会 | 上限の担保 |
|---|---|---|
| `formKey` | 版ごとに 1 回（W1・W4） | `formVersion` は u32（1〜2^32−1）。W4 で新しい版が 2^32−1 を超える要求はサーバーが 400 `invalid_request` で拒否し、それ以上は編集できない（その日程は作り直す）。版の消費は保存成功時だけで、失敗した暗号化はクライアント内で破棄されるため、上限に事実上達しない |
| `responseKey` | W2 と W3 のたびに 1 回 | 回数をサーバーで数えない。更新ごとに Turnstile とリクエスト署名が必要なため、2^32 回（1 秒に 1 回で 136 年）に達することは現実的にない |
| `wrapKey` | 1 回だけ（封筒ごとに新しいカプセル化から導出） | 構造上 1 回 |

---

## 6. 鍵と ID

### 6.1 秘密値の文字列形式（URL・`sessionStorage`）

| 名前 | 中身 | 表記 | 正規表現 |
|---|---|---|---|
| `masterSeed` | 32B 乱数 | Base64url 43 文字 | `^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$` |
| `formKey` | 32B（`masterSeed` から導出） | 同上 | 同上 |
| `responseSeed` | 32B 乱数 | 同上 | 同上 |

- 43 文字目の文字集合は、256 ビットを 43 文字で表したときに末尾 2 ビットが 0 になる文字である。§3.1 の「再エンコードして一致」と同じ意味で、どちらで実装してもよい（実装は再エンコード方式に統一する）。
- URL の `#` 以降の形式:

| URL | `#` 以降 |
|---|---|
| 管理用 URL `/:scheduleId/edit` | `<masterSeed>` |
| 回答用 URL `/:scheduleId/answer` | `<formKey>` |
| 回答編集用 URL `/:scheduleId/answer` | `<formKey>.<responseSeed>`（区切りは `.` 1 文字、合計 87 文字） |

- `scheduleId` / `responseId` も Base64url 43 文字で、同じ正規表現で形式を検査する。

### 6.2 主催者の鍵導出

```
masterSeed = random(32)

xwingSeed   = HKDF(masterSeed, "master/x-wing-seed")
mlDsaSeed   = HKDF(masterSeed, "master/ml-dsa-65-seed")
edSeed      = HKDF(masterSeed, "master/ed25519-seed")
formKey     = HKDF(masterSeed, "master/form-key")

(xwingPk, xwingSk) = X-Wing.KeyGen(xwingSeed)        // xwingSk = xwingSeed
(mlDsaPk, mlDsaSk) = ML-DSA-65.KeyGen(mlDsaSeed)
(edPk, edSk)       = (Ed25519.GetPublicKey(edSeed), edSeed)
```

すべて決定論的である。`masterSeed` があれば、管理に必要な鍵と `formKey`・`scheduleId` をすべて再現できる。

### 6.3 Self-Certifying `scheduleId`

```
scheduleId = Base64url( SHA-256( F("schedule-id", xwingPk, mlDsaPk, edPk) ) )    // 43 文字
```

主催者の KEM 公開鍵と署名公開鍵の 3 つを 1 つの ID に結び付ける。URL の `scheduleId` とサーバーが返した公開鍵のハッシュが一致すれば、サーバーが公開鍵を差し替えていないことが分かる。

### 6.4 回答者の鍵導出

```
responseSeed = random(32)

responseKey = HKDF(responseSeed, "response/response-key")
mlDsaSeed   = HKDF(responseSeed, "response/ml-dsa-65-seed")
edSeed      = HKDF(responseSeed, "response/ed25519-seed")

(rMlDsaPk, rMlDsaSk) = ML-DSA-65.KeyGen(mlDsaSeed)
(rEdPk, rEdSk)       = (Ed25519.GetPublicKey(edSeed), edSeed)
```

`responseSeed` は回答 1 件ごとに新しく生成する（同じ人が別の回答を作るときも別のシード）。

### 6.5 Self-Certifying `responseId`

```
responseId = Base64url( SHA-256( F("response-id", rMlDsaPk, rEdPk) ) )    // 43 文字
```

---

## 7. フォーム定義（日程データ）

### 7.1 平文スキーマ（`FormDefinition`）

JSON オブジェクト。キーは次の 8 つだけで、それ以外のキーがあれば不合格（strict）。検証は `packages/shared` の zod スキーマで行い、クライアントが暗号化前と復号後の両方で同じ関数を使う。

| キー | 型 | 規則 |
|---|---|---|
| `title` | string | §11 の正規化済みであること（`normalizeText(title) === title`）。コードポイント数 1〜100 |
| `mode` | `"date" \| "weekday" \| "allday"` | |
| `dates` | string[] | `date` / `allday`: 1〜31 件、`YYYY-MM-DD` の実在日、昇順・重複なし。`weekday`: 空配列 |
| `weekdays` | number[] | `weekday`: 1〜7 件、整数 0〜6（0 = 日曜）、昇順・重複なし。それ以外: 空配列 |
| `times` | `{ startMinutes, endMinutes }[]` | `allday`: 空配列。それ以外: 1〜96 件、整数 `0 ≤ start < end ≤ 1440`、`(start, end)` の昇順・重複なし |
| `disabledIndexes` | number[] | `allday`: 空配列。それ以外: 整数 `0 ≤ i < cellCount`、昇順・重複なし、件数 `< cellCount`（候補が 1 つ以上残る） |
| `axesSwapped` | boolean | `allday` では `false` |
| `timezone` | `"Asia/Tokyo"` | 固定値 |

- `cellCount` は `allday` なら `dates.length`、`date` なら `dates.length × times.length`、`weekday` なら `weekdays.length × times.length`（legacy の `slotCount` と同じ）。セルの添字は `candidateIndex × times.length + timeIndex`（legacy の `cellIndex`）。
- **`cellCount` の実効最大は 2,976**（31 日 × 96 時間帯）。上の件数制限から導かれる値で、スキーマでも `cellCount ≤ 2976` を明示的に検証する。`disabledIndexes` は最大 2,975 件。legacy の上限 3,000 は使わない。
- legacy の `parseScheduleDraft` は、候補日・曜日・時間帯をサーバーで並べ替えて受け入れ、重複があれば 422 `duplicate_candidates` で拒否していた（重複を除去して受け入れてはいない）。本仕様では、**作成側（クライアント）が並べ替えてから暗号化し、検証側は昇順・重複なしであることを確かめるだけ**にする（並べ替えて受け入れると、署名済みデータの解釈が検証側ごとにずれるため）。重複を含む入力は、legacy と同じく作成側で拒否する（UI では追加時に重複を防ぐ）。
- シリアライズは `JSON.stringify`（上の表の順でキーを並べる）。署名は暗号文に対して行うため、JSON の正規化（canonical JSON）は不要。
- 平文の UTF-8 バイト長は 32,767 以下とする（パディングのマーカー用に 1 バイト必要）。現行スキーマでの最大は 18,735 B。

### 7.2 暗号化

```
aad_form   = F("form-aad", UTF8(scheduleId), u32be(formVersion))
formIv     = random(12)
formCt     = AES-256-GCM.Encrypt(formKey, formIv, Pad(UTF8(JSON(FormDefinition)), bucket), aad_form)
```

`bucket` は JSON の UTF-8 バイト長 + 1 を収める最小の値（1,024、2,048、4,096、8,192、16,384、32,768 B のいずれか）。復号後も同じ条件を検証する。

`formVersion` は §7.4 のとおり 1 から始まる整数。AAD に入れるため、ある版の暗号文を別の版や別の日程として復号させることはできない。

### 7.3 署名（フォーム封筒）

```
M_form   = F("form", UTF8(scheduleId), u32be(formVersion), joinVerifier, formIv, formCt)
formSig  = HybridSign(organizer, label = "form", M_form)
```

サーバーに送るフォーム封筒は `{ formVersion, iv: formIv, ciphertext: formCt, signature: formSig }`（API 仕様 §3）。主催者の公開鍵 3 つと `joinVerifier` は日程レコードに別に入る。`joinVerifier` は W1 で設定し、以後のフォーム版でも同じ値を署名対象に含める。

### 7.4 `formVersion` の表現（UI 仕様 §4.6 との整合）

**単調増加の整数（1 始まり）**とする。

- W1（作成）は `formVersion = 1`。W4（編集保存）は「現在の版 + 1」を新しい版として送る。サーバーは条件付き UPDATE で「現在の版 = 新しい版 − 1」かつ「回答 0 件」を原子的に確かめる（API 仕様 §6）。
- 版番号は AAD と署名対象の両方に入る。サーバーは版番号を変えて別の版に見せかけることはできない（復号と署名検証に失敗する）。
- 暗号文ハッシュを版として使う案は採らない。理由: (1) 整数なら DB の条件付き UPDATE と複合外部キー（API 仕様 §5）で原子的な判定を素直に書ける、(2) クライアントとサーバーで「何をハッシュするか」を合わせる必要がない、(3) ログや 409 の調査で版の前後が読める。
- 鮮度は保証しない（§1.3）。サーバーが古い版の封筒を返すことは検知できない。

### 7.5 検証手順（取得したフォームを開く）

入力: URL の `scheduleId`、サーバー応答の日程レコード、`formKey`（回答側）または `masterSeed`（管理側）。

| 順 | ステージ | 処理 | 失敗コード |
|---|---|---|---|
| 0 | `format` | 鍵文字列・URL の ID の形式（§6.1） | `KEY_FORMAT_INVALID` |
| 0 | `format` | 日程レコード（封筒）の形式: 各フィールドの Base64url 表記と長さ（暗号文は範囲のみ）、`formVersion` の範囲 | `SCHEDULE_ENVELOPE_INVALID` |
| 1 | `identity` | （管理側のみ）`masterSeed` から §6.2・§6.3 で導出した `scheduleId` が URL の `scheduleId` と一致する | `MASTER_KEY_MISMATCH` |
| 2 | `identity` | 応答の `ScheduleRecord.scheduleId` が URL の `scheduleId` と一致し、かつ応答の公開鍵 3 つから §6.3 で計算した値も URL の `scheduleId` と一致する。管理側は、導出した公開鍵と応答の公開鍵がバイト列で一致することも確かめる | `SCHEDULE_KEY_MISMATCH` |
| 3 | `signature` | §4.3 で `formSig` を検証（`M_form` は URL の `scheduleId` と封筒の `formVersion` と日程レコードの `joinVerifier` を含めて組み立てる） | `SCHEDULE_SIGNATURE_INVALID` |
| 4 | `decrypt` | 両経路で `formKey` から再計算した `joinVerifier` を照合 → §7.2 の AAD で復号 → パディングを除去して最小区分を確認 | `SCHEDULE_DECRYPT_FAILED` |
| 5 | `schema` | UTF-8 デコード、`JSON.parse`、§7.1 のスキーマ検証 | `SCHEDULE_SCHEMA_INVALID` |

すべて合格したときだけ平文を返す。それまでは平文を UI に渡さない（UI 仕様 §3.3）。

---

## 8. 回答

### 8.1 平文スキーマ（`ResponseBody`）

| キー | 型 | 規則 |
|---|---|---|
| `name` | string | §11 の回答者名規則（正規化済み・コードポイント数 1〜10） |
| `answers` | `("yes" \| "maybe" \| "no" \| null)[]` | 長さ = 対応するフォームの `cellCount`。`disabledIndexes` に含まれる添字は `null`、それ以外は `"yes" / "maybe" / "no"` のいずれか |

- キーはこの 2 つだけ（strict）。legacy の「添字 → 値」のオブジェクトは配列に変える（全候補への回答が揃っていることを長さで検証できる）。
- スキーマ検証は、同じ `formVersion` のフォーム平文を文脈として受け取って行う。
- 暗号化する JSON は `{ "name": "…", "answers": "ymn-…" }` のみ。`answers` はフォームのセル数と同じ長さの ASCII 文字列で、`y`、`m`、`n`、`-` がそれぞれ `yes`、`maybe`、`no`、`null` に対応する。最大 3,060 B。復号後は配列に戻し、セルの有効・無効との一致も検証する。

### 8.2 本文の暗号化

```
aad_resp = F("response-aad", UTF8(scheduleId), UTF8(responseId), u32be(formVersion))
respIv   = random(12)
respCt   = AES-256-GCM.Encrypt(responseKey, respIv, Pad(UTF8(JSON(回答のワイヤー形式)), 4096), aad_resp)
```

回答は常に 4,096 B にパディングし、暗号文はタグ込みで 4,112 B になる。

### 8.3 `responseKey` の鍵ラップ（X-Wing）

主催者の X-Wing 公開鍵 `xwingPk`（日程レコードから取得し、§7.5 の照合を済ませたもの）に対して:

```
(kemCt, ss) = X-Wing.Encapsulate(xwingPk)                                     // kemCt 1120B, ss 32B
wrapKey     = HKDF(ss, "response/wrap-key", UTF8(scheduleId), UTF8(responseId), kemCt)
aad_wrap    = F("response-key-wrap-aad", UTF8(scheduleId), UTF8(responseId), u32be(formVersion), kemCt)
wrapIv      = random(12)
wrappedKey  = AES-256-GCM.Encrypt(wrapKey, wrapIv, responseKey, aad_wrap)     // 48B（32B + タグ 16B）
```

- 封筒を作るたび（W2・W3）に新しくカプセル化する。
- `wrapKey` の導出と AAD の両方に `scheduleId`・`responseId`・`kemCt` を入れ、ラップを別の回答や別の日程に付け替えられないようにする。

### 8.4 署名（回答封筒）

```
keyCommitment = HKDF(responseKey, "response/key-commitment", UTF8(scheduleId), UTF8(responseId))
M_resp   = F("response", UTF8(scheduleId), UTF8(responseId), u32be(formVersion),
             keyCommitment, respIv, respCt, kemCt, wrapIv, wrappedKey)
respSig  = HybridSign(respondent, label = "response", M_resp)
```

鍵コミットメント・暗号文・ラップ済み鍵・カプセル化テキストのすべてを署名対象に含める。回答者の公開鍵は `responseId` を通じて結び付く（§6.5）。

### 8.5 検証手順

管理画面は 200 件を超える応答を `M3` として扱う。上限内の回答の検証は 1 件ずつ独立に行い、1 件の失敗で他の回答の表示を止めない（UI 仕様 §4.7）。各回答は、**最初に失敗したステージ 1 つ**として数える。

| 順 | ステージ | 処理 | 失敗コード |
|---|---|---|---|
| 0 | `format` | 封筒の各フィールドの形式・長さ（本文の暗号文は範囲のみ） | `RESPONSE_ENVELOPE_INVALID`（集計の内訳では「形式」として数える） |
| 1 | `identity` | 封筒の `rMlDsaPk`・`rEdPk` から §6.5 で計算した値が、封筒の `responseId` と一致する。回答編集（S4）では、`responseSeed` から導出した公開鍵ともバイト列で一致する | `RESPONSE_ID_MISMATCH` |
| 2 | `signature` | §4.3 で `respSig` を検証（`M_resp` は URL / 照合済みの `scheduleId` から組み立てる） | `RESPONSE_SIGNATURE_INVALID` |
| 3 | `decrypt` | 主催者: `xwingSk` で `kemCt` をデカプセル化 → `wrapKey` を導出 → `wrappedKey` を復号して `responseKey` を得る。回答者本人: `responseSeed` から `responseKey` を導出。両経路で `keyCommitment` を再計算して照合 → 本文を復号 → 4,096 B を確認してパディングを除去 | `RESPONSE_DECRYPT_FAILED` |
| 4 | `schema` | 封筒の `formVersion` が照合済みフォームの `formVersion` と一致し、UTF-8 デコード、`JSON.parse`、§8.1 のスキーマ検証に合格する | `RESPONSE_SCHEMA_INVALID` |

- 封筒の `formVersion` がフォームと異なる回答は、ステージ `schema`（形式）として数える。回答が 1 件以上ある日程は編集できない（API 仕様 §6）ため、正常な運用では発生しない。
- 主催者側で 1 件の検証にかかる計算は、署名検証 1 回・デカプセル化 1 回・復号 2 回。上限の 200 件で 1〜2 秒程度を見込む。画面を固めないよう、1 件ごとに `await` を挟んで処理する（Web Worker は使わない。必要になってから検討する）。

---

## 9. リクエスト認証（リクエスト署名）

### 9.1 対象

**書き込み W1〜W5 と管理用の取得 M1 のすべてに、ハイブリッド署名によるリクエスト署名を必須とする。**

| 操作 | 署名者 | 検証に使う公開鍵 |
|---|---|---|
| W1 `POST /api/schedules` | 主催者 | **リクエストボディで送る** `organizerPublicKey` の `mlDsa65`・`ed25519`（Self-Certifying ID の照合に合格したもの） |
| W2 `POST /api/schedules/:id/responses` | 回答者 | **リクエストボディで送る** `respondentPublicKey` の `mlDsa65`・`ed25519`（Self-Certifying ID の照合に合格したもの） |
| W3 `PUT /api/schedules/:id/responses/:responseId` | 回答者 | DB の `responses` に保存された回答者の公開鍵 |
| W4 `PATCH /api/schedules/:id/manage` | 主催者 | DB の `schedules` に保存された主催者の公開鍵 |
| W5 `DELETE /api/schedules/:id/manage` | 主催者 | 同上 |
| M1 `GET /api/schedules/:id/manage` | 主催者 | 同上 |

公開 GET（R1・R2）は署名しない（暗号文と公開鍵だけを返し、UI 仕様 §3.4 の結果確認を鍵なしの状態でも行えるようにするため）。

### 9.2 署名対象とヘッダー

```
bodyHash = SHA-256(リクエストボディの生バイト列)      // M1（ボディなし）は空バイト列の SHA-256
M_req = F("request",
          UTF8(timestamp),               // UNIX 秒の 10 進文字列（先頭 0 なし）
          UTF8(method),                  // 大文字（"POST" / "PUT" / "PATCH" / "DELETE" / "GET"）
          UTF8(path),                    // 正規パス（下記）
          bodyHash)
signature = HybridSign(signer, label = "request", M_req)
```

- **正規パス**: リクエスト URL の `pathname` をデコードせずにそのまま使う。API のパスは固定の区切りと Base64url の ID だけで構成され、パーセントエンコードが現れない。末尾スラッシュとクエリ文字列は許さない（ルート照合で 404。API 仕様 §4.0 の手順 1）。クライアントは、送信する URL の `pathname` と同じ文字列に署名する。
- ボディは W1〜W5 すべてで `turnstileToken` を含む。署名はボディ全体を覆うため、Turnstile トークンも署名対象に入る。

| ヘッダー | 値 |
|---|---|
| `X-Auth-Timestamp` | `timestamp`（`^[1-9][0-9]{0,11}$`） |
| `X-Auth-Signature` | `signature` の Base64url（4498 文字、§3.1 の正規表記） |

### 9.3 サーバーでの検証パイプライン

サーバーの処理順は API 仕様 §4.0 と**同一**とし、両文書で同じ番号・同じ境界を使う。

| 手順 | 対象 | 処理 | 失敗時 |
|---|---|---|---|
| 1 | 全 API | ルート照合（ID 形式、末尾スラッシュなし、クエリ文字列が空） | 404 `not_found` |
| 2 | W1〜W5 | `Content-Type` のメディアタイプ部（`;` より前を前後の空白を除き小文字化したもの）が `application/json`。`; charset=utf-8` などのパラメータは許容 | 415 `unsupported_media_type` |
| 3 | W1〜W5 | ボディ上限（`Content-Length` の宣言、および読み取り中の実バイト数が 98,304 を超えない）と生バイト列の読み取り。M1 はボディを読まず空バイト列とする | 413 `payload_too_large` |
| 4 | W1〜W5, M1 | 署名ヘッダーの存在と形式（§9.2 の正規表現、署名の Base64url 正規表記と 3373 バイト） | 401 `auth_required` |
| 4 | W1〜W5, M1 | タイムスタンプ境界: `abs(serverNow − timestamp) ≤ 300` 秒なら合格、`> 300` 秒なら不合格（`serverNow` は UNIX 秒の整数） | 401 `auth_expired`（`serverTime` 付き） |
| 5 | W1〜W5 | 生バイト列を UTF-8 の JSON として解釈 | 400 `invalid_json` |
| 5 | W1〜W5 | zod スキーマ（strict、長さ、`formVersion` の規則、パスとボディの ID 一致） | 400 `invalid_request` |
| 6 | W2 | 対象日程の `join_verifier` 列だけを読み、`joinToken` から計算した値と照合 | 404 `not_found` / 401 `auth_invalid` |
| 6 | W1, W2 | 検証用公開鍵の決定: ボディの公開鍵から計算した Self-Certifying ID（§6.3・§6.5）がボディの `scheduleId` / `responseId` と一致する | 400 `invalid_request` |
| 6 | W3, W4, W5, M1 | DB から検証用公開鍵の列だけを読む。W3 はボディの回答者公開鍵との一致も確認 | 404 `not_found` / 400 `invalid_request` |
| 7 | W1〜W5, M1 | 手順 3 の生バイト列から `bodyHash` を計算し、`M_req` を §4.3 で検証 | 401 `auth_invalid` |
| 8 | W1〜W5 | Turnstile（API 仕様 §8） | 403 `turnstile_failed` / 503 `turnstile_unavailable` |
| 9 | W1〜W5 | DB の条件付き書き込みと結果の判別（API 仕様 §6）。M1 は読み取り | 404 / 409 / 500 |

- 署名を検証したバイト列と、処理する JSON のバイト列は同じもの（手順 3 で 1 回だけ読む）。
- 手順 4 を JSON の解釈より前に置くのは、時計ずれを安価に判定し、Turnstile（手順 8）の使い捨てトークンを消費しないためである。手順 7 も Turnstile より前に置き、鍵を持たない送信者のトークン消費と siteverify 呼び出しを避ける。

### 9.4 リプレイ対策の範囲

- タイムスタンプの許容幅（±300 秒）を過ぎた署名は使えない。
- 許容幅の中での再送は、書き込み（W1〜W5）ではボディ内の Turnstile トークン（使い捨て。siteverify が 2 回目を拒否する）で防ぐ。署名がトークンを覆うため、トークンだけを差し替えることはできない。
- M1（GET）の許容幅内の再送は、得られるのが暗号文だけなので許容する。通信は HTTPS で保護される前提とする。
- クライアントの時計がずれている場合: 401 `auth_expired` を受けたら、応答の `serverTime` との差を補正値として記憶し、**1 回だけ**署名し直して再送する（Turnstile トークンは手順 8 に達していないため、同じトークンを使える）。再送でも `auth_expired` なら通信エラーと同じ扱いにする。

### 9.5 W1・W2 の認可と参加トークン

**防ぐもの（鍵の所持の証明）**: Self-Certifying ID だけでは「その公開鍵の秘密鍵を持っていること」を証明できない。W1・W2 にもリクエスト署名を求めることで、次を防ぐ。

- 他人の公開済み公開鍵（R1・R2 で誰でも取得できる）を使った日程・回答の登録。
- 削除済みの日程や回答の封筒（過去に取得したもの）の第三者による再登録。
- 公開済みの回答者公開鍵を使って別の日程に無効な回答を登録し、その日程の編集をロックすること。

W2 の参加トークンと W1 で登録する検証値は、以下のとおり導出する。

```
joinToken    = HKDF(formKey, "schedule/join-token", UTF8(scheduleId))
joinVerifier = SHA-256(F("join-verifier", joinToken))
```

W2 では 32 B の `joinToken` を Base64url で送る。サーバーは対象日程の検証値と照合し、日程がなければ 404、値が違えば 401 を Turnstile より前に返す。通常送信と保留の再送は、検証済みの `formKey` をメモリから読み、その都度 `joinToken` を導出する。鍵の保存に失敗したタブでも同じ経路を使う。サーバーに `formKey` を渡さずに日程ごとの参加資格を確認できる。

回答用 URL または参加トークンを入手した人は無効な回答を登録できる。次の対策で影響を抑える。

| 対策 | 内容 |
|---|---|
| Turnstile | W2 のたびに使い捨てトークンを要求する（API 仕様 §8） |
| 回答件数の上限 | 1 日程あたり 200 件。超えた W2 は 409 `response_limit_reached`（API 仕様 §6.2・§7） |
| クライアント側の検証と除外 | 主催者のブラウザが回答を 1 件ずつ検証し、復号・スキーマ検証に失敗した回答は集計から除外して件数を示す（§8.5、UI 仕様 §4.7） |

- 無効な回答でも 1 件登録されれば日程の編集はロックされる（回答件数はサーバーでしか数えられないため）。この場合、主催者は日程を削除して作り直す。主催者が個別の回答を削除する API は、認可経路と画面設計を追加する後続作業とする。

---

## 10. 検証失敗ステージの判別（UI 仕様 §4.7 との整合）

`packages/crypto` の検証関数は例外ではなく判別可能な結果型を返す。

```ts
type VerificationStage = "format" | "identity" | "signature" | "decrypt" | "schema";

type VerificationCode =
  | "KEY_FORMAT_INVALID"
  | "MASTER_KEY_MISMATCH"
  | "SCHEDULE_ENVELOPE_INVALID"
  | "SCHEDULE_KEY_MISMATCH" | "SCHEDULE_SIGNATURE_INVALID"
  | "SCHEDULE_DECRYPT_FAILED" | "SCHEDULE_SCHEMA_INVALID"
  | "RESPONSE_ENVELOPE_INVALID"
  | "RESPONSE_ID_MISMATCH" | "RESPONSE_SIGNATURE_INVALID"
  | "RESPONSE_DECRYPT_FAILED" | "RESPONSE_SCHEMA_INVALID";

type Verified<T> =
  | { ok: true; value: T }
  | { ok: false; stage: VerificationStage; code: VerificationCode };
```

- 各ステージは §7.5・§8.5 の順に実行し、最初の失敗で止める。
- 予期しない例外（ライブラリの内部エラーなど）は、実行中のステージの失敗として包む（例: 復号中の例外は `decrypt`）。
- 通信エラー・HTTP エラーは検証結果ではない。API クライアント（`apps/web`）が別の型で返し、検証失敗と混同しない（UI 仕様 §4.7「通信障害で取得できなかった回答は、確認できない回答に数えない」）。

UI との対応（検証結果）:

| 対象 | ステージ / コード | UI（UI 仕様 §4.8・§5.4） |
|---|---|---|
| 回答画面の日程 | `format`（`KEY_FORMAT_INVALID`） | E-A2 |
| | `format`（`SCHEDULE_ENVELOPE_INVALID`。サーバーが返した日程レコードの形式不正） | E-A4（データを確認できないため改ざんと同じ扱い） |
| | `identity`（`SCHEDULE_KEY_MISMATCH`） | E-A3 |
| | `signature` | E-A4 |
| | `decrypt` / `schema` | E-A2 |
| 管理画面の日程 | `format`（`KEY_FORMAT_INVALID`）、`identity`（`MASTER_KEY_MISMATCH`）、`decrypt` / `schema` | E-M2 |
| | `format`（`SCHEDULE_ENVELOPE_INVALID`）、`identity`（`SCHEDULE_KEY_MISMATCH`）、`signature` | E-M3 |
| 回答編集の以前の回答 | いずれのステージ（`RESPONSE_ENVELOPE_INVALID` を含む） | E-A5b |
| 集計の各回答 | `format`（`RESPONSE_ENVELOPE_INVALID`）/ `identity` / `signature` / `decrypt` / `schema` | ExcludedResponsesBanner の内訳「回答者の確認（`identity`）/ 署名（`signature`）/ 暗号の解除（`decrypt`）/ 形式（`format` と `schema`）」 |

HTTP 応答（401・404・409 など）と UI 状態の対応は、検証結果とは別に実装計画 §7.11 で定める。暗号に関わるものだけ再掲する:

- **M1 の 401 `auth_invalid` は E-M3 として扱う。** クライアントは M1 を呼ぶ前に、`masterSeed` から導出した `scheduleId` が URL と一致することを確かめている（§7.5 手順 1）。それでもサーバーが主催者の署名を拒否するのは、サーバーに保存された公開鍵が導出した公開鍵と異なる（差し替え・改ざんの疑い）ためである。
- W3〜W5 の 401 `auth_invalid` も、照合済みの鍵で署名しているため、同じく差し替え・改ざんの疑いとして扱う（管理側 W4・W5 は E-M3、回答編集 W3 は実装計画 §7.11 に従い R1 再取得・検証後に E-A8 / E-A6 / 一時エラーへ分岐）。

「技術的な詳細」に出すエラーコードは `VerificationCode` の文字列をそのまま使う。

---

## 11. テキストの正規化と数え方（UI 仕様 §4.9 との整合）

`packages/shared` に 1 つの実装を置き、入力欄の検証・暗号化前の検証・復号後のスキーマ検証のすべてで使う。

```ts
function normalizeText(raw: string): string {
  return raw
    .replace(/[\p{Cc}\p{Cf}]/gu, char => char === "\u200D" ? char : "")
    .normalize("NFC")          // Unicode 正規化（NFC）
    .trim();                   // 前後の空白（U+3000 全角空白を含む。String.prototype.trim の定義どおり）
}

function countCodePoints(text: string): number {
  return [...text].length;    // Unicode コードポイント数
}
```

| 対象 | 規則 |
|---|---|
| 回答者名 `name` | `normalizeText` 後のコードポイント数が 1〜10 |
| タイトル `title` | `normalizeText` 後のコードポイント数が 1〜100 |

- **回答者名の入力欄では `maxlength` 属性を使わない**（UTF-16 コード単位で数えるため、サロゲートペアを含む 10 コードポイント以内の名前を入力できなくなる）。入力中は JavaScript で数え、UI 仕様 §4.9 のとおり「n/10」と超過時のエラーを出す。
- **タイトルの入力欄は legacy の `maxLength={100}` を残す**。UTF-16 コード単位で 100 以下ならコードポイントでも 100 以下になるため、入力できる値は必ずスキーマ（1〜100 コードポイント）に通る。サロゲートペアを多く含むタイトルが 100 コードポイント未満で打ち切られる差は許容する（タイトルの文字数表示はデザインにないため）。実装計画 §7.8 も同じ規則とする。
- 復号後のスキーマ検証では `normalizeText(x) === x` かつ長さ範囲内であることを確かめる（正規化されていない値を受け入れない）。
- テスト例: `"𠮷"` は 1、`"👨‍👩‍👧"` は 5（コードポイント 5 個）、`"が"`（U+304B U+3099）は NFC で U+304C の 1、前後の `"　"`（U+3000）は除去される。

---

## 12. 鍵の保持と確定保存（UI 仕様 §3.2・§5.3 との整合）

### 12.1 照合してから保存する

`packages/crypto` は、鍵を保存する前に照合を完了できるよう、**純粋な検証関数**だけを提供する（`sessionStorage` には触れない）。

| 関数 | 入力 | 照合内容 |
|---|---|---|
| `openScheduleAsOrganizer(scheduleId, masterSeed, scheduleRecord)` | 管理用 URL | §7.5 の手順 0〜5 |
| `openScheduleAsRespondent(scheduleId, formKey, scheduleRecord)` | 回答用 URL | §7.5 の手順 0, 2〜5 |
| `verifyResponse(scheduleId, responseRecord, scheduleContext, { responseSeed })` | 回答編集用 URL | §8.5（回答者本人の経路） |
| `verifyResponse(scheduleId, responseRecord, scheduleContext, { organizer })` | 管理画面の集計 | §8.5（主催者の経路、1 件ずつ） |

`scheduleContext` は照合済みの `{ scheduleId, form, formVersion }`。日程を開く 2 関数は `Promise<Verified<FormDefinition>>`、`verifyResponse` は 1 件の回答を検証し、`Promise<Verified<ResponseBody>>` を返す。集計画面では各回答に対して順に呼び出し、検証できた回答を集計する。

`apps/web` の鍵管理モジュール（`keys/`）は次の順で扱う。

1. URL の `#` または `KeyRestoreForm` の値を**候補鍵**としてメモリにだけ持つ。
2. 形式検査（§6.1）→ API で取得 → 上の関数で照合。
3. `ok: true` のときだけ、検証済み鍵をメモリの鍵保管庫（モジュールスコープの `Map`）に入れ、`sessionStorage` にも確定保存する（キー設計は UI 仕様 §3.2）。
4. 失敗したら候補鍵を捨てる。保管庫と `sessionStorage` の既存の鍵には触らない。

### 12.2 実行時の鍵の参照先（「メモリからのコピー」）

- 実行時の鍵の参照先は、**メモリの鍵保管庫（検証済み鍵だけが入る）**とする。`sessionStorage` は再読み込みに備えた保存先で、ページ読み込み時に保管庫へ読み込むときだけ参照する（読み込んだ鍵も確定済みとして扱い、照合に失敗したら UI 仕様 §4.8 のとおり改ざんなどとして扱う）。
- `KeyUrlCard`（UI 仕様 §5.3）のコピーと「表示」は、保管庫の鍵から URL を組み立てる。`sessionStorage` が使えない環境でも、同じ経路でコピーできる。
- 保管庫は React の state や props に鍵の値を置かない。コンポーネントには「URL を組み立てる関数」だけを渡し、伏せ字の間は完全な URL を DOM に描画しない。
- 秘密値をログ、エラー報告、`document.title`、Turnstile の `action` / `cData`、DOM 属性、`window` のプロパティに置かない。

### 12.3 新しい鍵（W1・W2）の確定保存と保留の消去

W1（`masterSeed`）と W2（`responseSeed`）では、送信前に保留状態（UI 仕様 §3.4 の `sa:pending-*`）を保存し、201 を受けてから確定保存する。**201 を受けても、確定保存が終わるまでは保留を消さない。** 回答の保留には、候補の値で回答を引き継ぐために暗号化日程レコードも含める（実装計画 §7.12）。

保留には `outcomeUnknown: boolean` を持たせ、送信が応答不明（通信エラー・応答なし・タイムアウト・5xx）で終わったとき、またはページの読み込み時に保留が残っていたときに `true` にして保存し直す。一度 `true` にしたら戻さない。**`outcomeUnknown === true` の保留は、その後の再送が DB に到達する前のエラー（400・401・413・415 など）や、登録されていないことを示す応答を返しても自動では消さない。** 先の応答不明の送信がすでに登録済みである可能性が残るためである。照合用の GET（R1・R2）で登録済みと確かめて下の手順で確定保存するか、利用者が明示的に破棄するまで保持する（詳細は実装計画 §7.11・§7.12）。

**例外**: W2 で日程そのものが存在しないと分かったとき（W2 の 404、または結果確認の R1 が 404）は、`outcomeUnknown` にかかわらず保留を消す（UI は E-A6）。日程の削除で回答も同じ文の中で消える（API 仕様 §6.5）ため、保留中の `responseSeed` で取り戻せるデータが残らないからである。

1. 201（または結果の確認で登録済みと分かった）を受けたら、まず検証済み鍵をメモリの保管庫に入れる。
2. `sessionStorage` に確定キー（`sa:master:<id>` / `sa:response:<id>` と `sa:created` / `sa:answered:<id>`）を書く。
3. 保留を消してよいのは、次のどちらかを満たしたときだけ:
   - (a) 手順 2 の書き込みがすべて成功した。
   - (b) 手順 2 が失敗した（容量超過など）が、鍵はメモリの保管庫にあり、利用者が鍵付き URL（管理用 URL / 回答編集用 URL）を保存したことを確認した（UI 仕様 §3.4「保留を保存できないとき」と同じ「このURLを保存しました」の確認）。
4. (a)・(b) のどちらも満たさない間は、保留を残したまま完了画面（S2 / S5）に鍵付き URL を表示し、保存の確認を求める。同じタブで再読み込みしても保留が残るため、再読み込み時に結果の確認（UI 仕様 §3.4）から同じ鍵を取り戻せる。

この遷移の画面表示は UI 仕様 §3.4「登録後に確定保存できないとき」および `docs/designs/claude-design/project/Completion-D8.dc.html` に従う。

---

## 13. テスト要件（`packages/crypto`）

| 種別 | 内容 |
|---|---|
| 既知解（KAT） | X-Wing: **draft-connolly-cfrg-xwing-kem-10**（`@noble/post-quantum` 0.7.1 の README が参照する版）の付録テストベクトル 1 件以上で、`ml_kem768_x25519` の鍵生成・カプセル化（決定論的乱数を与える）・デカプセル化の出力バイト列が一致すること。テストファイルに参照版の番号を書く。noble を更新して参照版が変わった場合は、本書とテストの版番号を同じ作業で更新する |
| 固定ベクトル | 固定の `masterSeed` / `responseSeed` から導出した `scheduleId`・`responseId`・`formKey`・公開鍵の SHA-256 を、テストファイルに固定値として持つ（形式を意図せず変えたら落ちる） |
| 往復 | フォーム・回答の封筒を作って開くと元の平文に戻る（主催者経路・回答者経路） |
| ステージ判別 | 次の改変それぞれで、期待するステージ・コードで失敗する: 公開鍵 1 バイト変更（`identity`）、`scheduleId` 不一致、署名の ML-DSA 部分だけ破損、Ed25519 部分だけ破損（どちらも `signature`）、暗号文・IV・`kemCt`・`wrappedKey` の単独改変（署名で先に検出され `signature` になる）、**回答者鍵で正しく署名し直した不正な AEAD 封筒**（別の鍵で暗号化した本文、壊したラップ済み鍵。`decrypt`）、正しく署名し直した別 `formVersion` の AAD（`decrypt`）、正しく暗号化・署名された不正な平文（`schema`）、封筒フィールドの長さ不正（`format`） |
| 片側署名 | ML-DSA だけ正しい署名、Ed25519 だけ正しい署名のどちらも invalid |
| パディング・鍵との照合 | 回答の暗号文は最大 3,060 B の JSON を含めて常に 4,112 B。フォームは最大 18,735 B の JSON を含めて 6 区分と境界値を検証。署名・AEAD が有効でも、不正なパディングやサイズ、最小でない区分は `decrypt`。ラップ移植、別日程への移植、両経路での鍵コミットメント不一致、参加トークン検証値の改変と誤った鍵を拒否する |
| 用途の分離 | `form`・`response`・`request` の署名をそれぞれ他用途として検証すると invalid。ML-DSA の `context` なし署名が invalid |
| リクエスト署名 | メソッド・パス・ボディ 1 バイト・タイムスタンプのいずれかを変えると invalid |
| 形式 | Base64url の非正規表記（末尾ビットが 0 でない 43 文字目）、42/44 文字、`=` 付きを拒否 |
| 環境 | テストは Node 上の Vitest で実行する。ソースに `node:` の import や `Buffer` がないことを ESLint（`no-restricted-imports` / `no-restricted-globals`）で確かめる |

---

## 14. 共有結果モード

### 14.1 鍵と認可

共有用URLを持つ人はフォームと全回答を復号できる。削除用URLは共有用URLの権限も持つ。回答編集用URLは共有鍵に加え、対象回答の更新に必要なシードを持つ。シードと共有鍵は URL のフラグメントに置き、クライアントからサーバーへ送らない。サーバー側の閲覧・登録・更新・削除の認可には、用途別に導出したベアラートークンを使う（API 仕様 §4.9）。`PROTOCOL`、`F`、HKDF とエンコーディングは §3・§5.1 を使う。

```text
adminSeed      = random(32)
shareKey       = HKDF(adminSeed, "shared/share-key")
formKey        = HKDF(shareKey, "shared/form-key")
joinToken      = HKDF(shareKey, "shared/join-token")
joinVerifier   = SHA-256(F("join-verifier", joinToken))
deleteToken    = HKDF(adminSeed, "shared/delete-token")
deleteVerifier = SHA-256(F("delete-verifier", deleteToken))

editSeed       = random(32)   // 回答ごと。更新では同じシードを使用
editToken      = HKDF(editSeed, "shared/edit-token")
editVerifier   = SHA-256(F("edit-verifier", editToken))
responseId     = Base64url(SHA-256(F("shared-response-id", editVerifier)))
responseKey    = HKDF(shareKey, "shared/response-key", UTF8(scheduleId), UTF8(responseId))
```

### 14.2 フォームと回答の暗号化

```text
aad_form   = F("shared-form-aad")
(formIv, formCt) = AES-256-GCM(formKey, Pad(UTF8(JSON(FormDefinition)), bucket), aad_form)
scheduleId = Base64url(SHA-256(F("shared-schedule-id", joinVerifier, deleteVerifier, formIv, formCt)))

aad_resp   = F("shared-response-aad", UTF8(scheduleId), UTF8(responseId))
(respIv, respCt) = AES-256-GCM(responseKey, Pad(UTF8(JSON(encodeResponseWire(body))), 4096), aad_resp)
```

ハッシュに入れる検証値・IV・暗号文はデコード済みのバイト列、AAD と HKDF に入れる ID は Base64url 文字列の UTF-8 とする。フォームは §7.2 の最小パディング区分（マーカー込みで収まる 1・2・4・8・16・32 KiB のいずれか）を使う。回答のタグ込み暗号文は 4,112 B。フォームは作成時に固定される。フォーム AAD と `joinToken` の導出に `scheduleId` を入れると循環するため、これらには ID を使わない。内容アドレスに `deleteVerifier` を含めることで、同じ内容アドレスで削除用の検証値を差し替えられない。

AES-GCM は暗号化のたびに 96 ビットの独立なランダム IV を生成する。同じ暗号文の再送には保存済みの封筒を使う。同一鍵での暗号化は、失敗や未送信の試行も含めて 2^32 回以下とする（§5.3）。一様な 96 ビット IV の衝突確率は `q(q−1)/2^97` 以下で、`q = 2^32` のとき約 `2^-33`。通常はフォーム鍵を作成時に一度だけ使い、回答鍵は特定の日程・回答の登録と更新に使う。サーバーは暗号化回数を計測しない。

### 14.3 クライアントでの検証

- `openSharedSchedule` は、ID・鍵・レコードの形式（`format`）、要求した ID とレコードの ID および再計算した内容アドレスの一致（`identity`）、共有鍵から導出した参加検証値の一致・AEAD 復号・パディングと最小区分（`decrypt`）、厳格な UTF-8 と JSON および `FormDefinition` スキーマ（`schema`）の順で検査する。削除用シードから開く場合は、復号ステージで削除検証値も照合する。
- `openSharedResponse` は、日程 ID・鍵・レコードの形式（`format`）、日程と回答の ID を使った鍵導出・AAD 照合・AEAD 復号・4,096 B のパディング（`decrypt`）、厳格な UTF-8 と JSON およびフォームに対応する回答スキーマ（`schema`）の順で検査する。
- SR1 には `editVerifier` を含めない。回答 ID は SW2 でサーバーが照合する。取得した回答についてクライアントが確かめるのは、共有鍵と対象の日程・回答 ID に適合する暗号文であること。

### 14.4 保護範囲と観測できる情報

§1.2 の配信コードと端末に関する前提を共有する。共有鍵を持たないサーバーや DB の閲覧者からフォームと回答の平文を守る。日程 ID だけで SR1 の内容や件数を取得することはできないが、404 と 401 の違いから日程の存在は分かる。フォームの差し替えは、共有鍵を持つ参加者がサーバーと協力する場合も内容アドレスで検知できる。固定済みの ID に一致する別の封筒を探すには SHA-256 の第二原像が必要で、事前に二つの封筒を選んで同じ ID を作るには衝突が必要になる。一般的な古典攻撃の計算量はそれぞれ約 2^256、約 2^128。参加検証値も内容アドレスに含めて共有鍵を照合するため、AES-GCM 単体の鍵コミット性には依存しない。

回答更新のベアラートークン方式（Option B）は、仕様どおりに動くサーバーが他の参加者による上書きを拒否する。共有鍵を持たないサーバー単独は新しい有効な回答暗号文を作れないが、共有鍵を持つ参加者と共謀すれば、その日程の任意の回答 ID に対応する暗号文を作り差し替えられる。回答者本人の署名や実名の証明はない。回答の欠落、クライアント間での出し分け、SW3 更新前の有効な暗号文の再提示は検知できない。主催者のみが閲覧するモードでも、W3 更新前の署名済み回答の再提示は検知できない（§1.3）。

| 項目 | サーバーから観測できる情報 |
|---|---|
| 識別子と検証値 | 日程 ID・回答 ID・両者の関連付け、参加・編集・削除の検証値 |
| トークン | SR1/SW2 の参加トークン、SW3 の編集トークン、SW5 の削除トークンを処理時に観測できる。DB にはトークンの検証値を格納する。 |
| 暗号文サイズ | フォームの 6 区分。回答は固定長。 |
| 件数と時刻 | 日程ごとの回答件数、日程と回答の初回登録時刻、日程の削除時刻、リクエストから分かる閲覧と更新の時刻 |
| 接続情報 | §1.3 と同じく送信元 IP アドレスや User-Agent |
