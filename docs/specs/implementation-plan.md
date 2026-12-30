# 実装計画書

E2EE 日程調整サービスを実装するための計画。根拠となる文書は次のとおり。

| 文書 | 正とする範囲 |
|---|---|
| `docs/designs/claude-design/` | UI の見た目（Claude Design キャンバス。アートボード一覧は同フォルダーの `README.md`） |
| `docs/specs/ui-spec.md` | UI の挙動・状態・鍵と保留・エラー・表記・アクセシビリティ（文言の最終版は `apps/web/src/copy/`） |
| `docs/specs/crypto-spec.md` | 脅威モデル、暗号方式、バイト列、検証手順、リクエスト署名、鍵の保持 |
| `docs/specs/api-and-db-spec.md` | API、処理パイプライン、エラーコード、D1 スキーマ、原子的な競合制御、Turnstile、ヘッダー、サイズ上限 |
| 本書 | リポジトリ構成、依存パッケージ、テスト戦略、実装の順序、検証と CI、HTTP 応答と UI の対応、受入条件 |

---

## 1. 方針の要約

- **コンセプト**: セミオネスト（honest-but-curious）なサーバーを前提とした E2EE の日程調整サービス。DB に保存するタイトル・候補日時・設定・回答はすべてブラウザ内で暗号化する（暗号仕様 §1）。このコンセプトと信頼境界を `README.md` の冒頭に書く（§9）。
- **段階的に作る**（`AGENTS.md` 方針 3）: まず「作成 → 回答 → 集計」が暗号化込みで端から端まで動く最小構成を作り、確認してから更新・編集・削除・保留・競合の各フローとデザインの細部を足す（§6）。
- **テストを先に書く（弱めの TDD）**: 各ステップで、仕様書から導いたテストケース・Story・E2E シナリオを先に書き、それを通すように実装する（§4.6）。
- **ライブラリを優先する**（方針 5・6）: 暗号は noble、Base64url は `@scure/base`、検証は zod、ルーティングは Hono、DB は Drizzle、アイコンは `lucide-react`、UI テストは Storybook + Vitest、E2E は Playwright。暗号プリミティブを自作しない。

---

## 2. リポジトリ構成

```
/
├─ package.json               ルートスクリプト（§5）・devDependencies（ESLint, TypeScript, @playwright/test など）
├─ pnpm-workspace.yaml        packages: apps/*, packages/*, e2e。catalog（共通の版）と minimumReleaseAge（§3）、期限付きの待機期間の例外 minimumReleaseAgeExclude（§3、§5.6）
├─ tsconfig.base.json         共通の compilerOptions（strict, ES2022, moduleResolution: Bundler）
├─ eslint.config.js           flat config（§5.3）
├─ .nvmrc                     Node のメジャー版
├─ README.md                  §9
├─ scripts/
│  ├─ check-terms.mjs         禁止語チェック（§5.4）
│  ├─ forbidden-terms.json    禁止語の定義
│  ├─ deps-report.mjs / deps-report.test.mjs
│  └─ notify-discord.mjs / notify-discord.test.mjs
├─ .github/workflows/
│  ├─ ci.yml                §5.5
│  └─ daily-deps.yml        §5.6
├─ apps/
│  ├─ web/                    React + Vite（クライアント UI）+ Storybook
│  └─ worker/                 Cloudflare Workers（API）+ D1 + Drizzle
├─ packages/
│  ├─ shared/                 型・平文スキーマ・API スキーマ・正規化・グリッド計算・定数
│  └─ crypto/                 暗号（鍵導出・封筒・署名・検証）
├─ e2e/                       Playwright によるフルスタック E2E（§4.5）
└─ docs/
   ├─ designs/claude-design/  Claude Design キャンバスデータ
   └─ specs/                  本書・ui-spec.md を含む仕様書
```

### 2.1 パッケージの責務と依存方向

```
apps/web ──▶ packages/crypto ──▶ packages/shared
   │                                  ▲
   └──────────────────────────────────┘
apps/worker ─▶ packages/crypto（ID 計算・リクエスト署名の検証のみ）
     └──────▶ packages/shared（API スキーマ・定数）
e2e ─────────▶ packages/crypto・packages/shared（フィクスチャの作成、定数の参照のみ）
```

| パッケージ | 名前 | 責務 | 持たないもの |
|---|---|---|---|
| `packages/shared` | `@sa/shared` | ドメイン型、平文スキーマ（zod、暗号仕様 §7.1・§8.1）、API の DTO スキーマとエラーコード（API 仕様 §2.4・§3）、`normalizeText`・`countCodePoints`（暗号仕様 §11）、グリッド計算（`slotCount`・`cellIndex`・`remapDisabledIndexes`）、Turnstile の `action` 定数、サイズ上限・回答件数上限の定数 | 暗号、DOM、D1 |
| `packages/crypto` | `@sa/crypto` | 暗号仕様のすべて: `encodeFields`、Base64url、HKDF・AES-GCM、X-Wing・ML-DSA・Ed25519 のラッパー（`primitives/`）、鍵導出、Self-Certifying ID、封筒の作成と検証、リクエスト署名の作成と検証、`Verified<T>` 結果型 | `sessionStorage`、`fetch`、UI |
| `apps/worker` | `@sa/worker` | Hono のルート、処理パイプライン（API 仕様 §4.0）、Turnstile アダプタ、Drizzle のリポジトリと判別ロジック、マイグレーション、`wrangler.jsonc` | 平文の扱い、封筒署名の検証（API 仕様 §4.4） |
| `apps/web` | `@sa/web` | 画面（S1〜S7）、コンポーネント、API クライアント、鍵保管庫と `sessionStorage`（`keys/`）、保留状態（`pending/`）、UI 文言（`copy/`）、Storybook | 暗号の詳細（`@sa/crypto` の関数を呼ぶだけ） |
| `e2e` | `@sa/e2e` | Playwright の設定・シナリオ・フィクスチャ | 本番コード |

- ワークスペース内のパッケージは TypeScript のソースをそのまま `exports` で公開する（`"exports": { ".": "./src/index.ts" }`）。パッケージ単体のビルド工程は作らない。Vite と Wrangler（esbuild）が取り込んでバンドルする。
- `packages/crypto` と `packages/shared` は `node:*` と `Buffer` を使わない（ESLint で禁止。§5.3）。

### 2.2 `apps/web` の構成

```
apps/web/
├─ index.html
├─ public/_headers            CSP などのヘッダー（API 仕様 §2.3）
├─ .storybook/                main.ts / preview.ts（styles.css の読み込み、a11y の設定）
├─ vite.config.ts             React・Tailwind CSS プラグイン、開発用プロキシ・許可ホスト・ファイル配信制限（§5.2）
├─ vitest.config.ts           projects: "unit"（Node）、"storybook" と "layout"（ブラウザ、Tailwind CSS プラグイン）。§4
└─ src/
   ├─ main.tsx / App.tsx      pathname による簡易ルーティング（ID は Base64url 43 文字）
   ├─ styles.css              Tailwind CSS v4 の入口、基礎スタイル、UI 仕様 §2・`docs/designs/claude-design/project/Main.dc.html` のトークン
   ├─ copy/                   UI 文言のすべて（UI 仕様 §4.8・§6 の指針に沿った文言、曜日・月の表示ラベルを含む）
   ├─ api/                    fetch ラッパー。成功・HTTP エラー（code）・通信エラーを判別可能な型で返す。リクエスト署名の付与と auth_expired の 1 回再署名
   ├─ keys/                   鍵保管庫（メモリ）、sessionStorage のキー設計（UI 仕様 §3.2）、URL フラグメントの解析・生成、KeyRestoreForm の入力検証、候補鍵の照合フロー
   ├─ pending/                W1・W2 の保留状態、結果の確認、保留の消去条件（§7.12）
   ├─ flows/                  画面ごとの読み込み・送信の状態機械（create / answer / manage）。HTTP 応答と UI 状態の対応（§7.11）
   ├─ domain/                 回答の引き継ぎ（W2 の 409）、集計・ヒートマップの段、回答者フィルター、除外件数の内訳
   ├─ components/             UI 仕様 §5・`docs/designs/claude-design/` に基づくコンポーネント。各コンポーネントの隣に *.stories.tsx
   ├─ pages/                  CreatePage / AnswerPage / ManagePage
   └─ utils/                  date・calendar（曜日・月のラベルは copy/ から import する）
```

- `keys/`・`pending/`・`flows/`・`domain/`・`utils/` は React と DOM に依存しない純粋なモジュールにする。`sessionStorage` は `Storage` 互換のインターフェースとして引数で受け取り、テストではメモリ上の偽物（書き込み失敗を起こせるもの）を渡す。これにより Layer 1（§4.2）でブラウザなしにテストできる。
- コンポーネントは props だけで状態を受け取る表示用の部品とし、`api/`・`keys/`・`pending/`・`flows/` を直接 import しない。画面（`pages/`）が `flows/` を呼び、結果を props でコンポーネントに渡す。
- `KeyUrlCard` には鍵そのものではなく「URL を組み立てる関数」を渡す（暗号仕様 §12.2）。関数の出どころは、検証済みの鍵の保管庫、または送信前の保留（未登録のシード。UI 仕様 §3.4「保留を保存できないとき」と §7.12 の確定保存失敗時）のどちらか。Story ではダミーの関数を渡す。

### 2.3 `apps/worker` の構成

API 仕様 §9 のとおり。判別ロジック（API 仕様 §6 のスナップショットから結果を決める部分）、Content-Type のメディアタイプ抽出、署名ヘッダーの解析と時刻境界、ボディ上限の判定、Turnstile 応答の判定は、D1 や `Request` に依存しない純粋関数として切り出す（Layer 1 で Miniflare なしにテストするため）。

`wrangler.jsonc` で次を設定する。

- `main: "./src/index.ts"`、`compatibility_date` は固定した workerd がサポートする日付（2026-11-23）、`compatibility_flags` は付けない（Node API を使わないため `nodejs_compat` は不要）。
- `assets: { directory: "../web/dist", not_found_handling: "single-page-application", run_worker_first: ["/api", "/api/*"] }`
- `d1_databases`: binding `DB`、`migrations_dir: "./migrations"`
- `vars`: `TURNSTILE_ALLOWED_HOSTNAMES`。本番の `TURNSTILE_SECRET_KEY` は Worker シークレットとして登録する。
- ローカル開発は `.dev.vars.example` から設定した `.dev.vars`、E2E は `wrangler.e2e.jsonc` と `--env-file .dev.vars.example` で公式テストキーを使う（API 仕様 §8.2）。

---

## 3. 依存パッケージ

調査日は 2026-12-02。Storybook と Vitest は 2026-12-12 時点、`@noble` 系は 2026-12-18 時点の採用版を記す。導入時は**リリースから 7 日以上たった版を完全一致で固定**し（`latest` や `^` は使わない）、`pnpm-workspace.yaml` に `minimumReleaseAge: 10080`（分）を設定して pnpm に強制させる。複数のワークスペースパッケージで使う依存や、Storybook 関連のように版をそろえる依存は、`pnpm-workspace.yaml` の `catalog` にまとめ、各 `package.json` から `catalog:` で参照する。

| パッケージ | 調査時点の版 | 使う場所 | 採用理由 |
|---|---|---|---|
| `@noble/post-quantum` | 0.8.0 | crypto | X-Wing（`hybrid.js` の `ml_kem768_x25519`、draft-connolly-cfrg-xwing-kem-10）と ML-DSA-65。監査済み・Pure TS・継続保守 |
| `@noble/curves` | 2.5.0 | crypto | Ed25519 |
| `@noble/hashes` | 2.5.0 | crypto | `info` が 1,024 B を超える場合の HKDF-SHA256 |
| `@scure/base` | 2.4.0 | crypto | Base64url（noble と同じ作者・依存なし） |
| `zod` | 4.6.x | shared, worker, web | 平文スキーマと API スキーマを 1 か所で定義し、型も導出する |
| `hono` | 5.0.x | worker | Workers 向けの実績あるルーター |
| `drizzle-orm` / `drizzle-kit` | 0.45.4 / 0.31.11 | worker | ORM。`insert().select()`・`notExists`・`onConflictDoNothing`・複合外部キーに対応 |
| `react` / `react-dom` | 19.x | web | UI コンポーネント |
| `lucide-react` | 1.79.0 | web | §7.10 |
| `@oddbird/popover-polyfill` | 0.7.3 | web | Popover API 非対応時にだけ読み込む（UI 仕様 §5.2） |
| `vite` / `@vitejs/plugin-react` | 最新 | web | 開発サーバーとビルド |
| `wrangler` / `@cloudflare/vitest-plugin` / `@cloudflare/workers-types` | 4.168.0 / 1.9.2 / 5.20261124.1 | worker, e2e | ローカル開発、統合テスト、E2E |
| `vitest` | 5.1.2 | 全体 | Layer 1〜3 のテストランナー |
| `storybook` / `@storybook/react-vite` | 11.0.2 | web | Layer 3。コンポーネントの状態を Story として定義する |
| `tailwindcss` / `@tailwindcss/vite` | 4.3.5 / 4.3.5 | web | コンポーネントのスタイリングと Vite での CSS 生成 |
| `@storybook/addon-vitest` / `@vitest/browser-playwright` | 11.0.2 / 5.1.2 | web | Story を Vitest のブラウザモード（Chromium）でテストとして実行する |
| `@storybook/addon-a11y` | 11.0.2 | web | Story ごとに axe-core の検査を行い、違反をテスト失敗にする |
| `@playwright/test` | 1.65.x | ルート, e2e | Layer 4 の E2E、Vitest ブラウザモードのブラウザ、ルートからの `playwright install` |
| `typescript` / `eslint` / `typescript-eslint` / `eslint-plugin-react-hooks` | 最新 | ルート | 型検査と lint |
| `eslint-plugin-storybook` | 11.0.2 | ルート | Storybook の設定と Story の lint |

- Vitest・`@vitest/browser`・`@vitest/browser-playwright` は、Workers 統合テスト用の `@cloudflare/vitest-plugin` と UI テスト用の `@storybook/addon-vitest` の両方が対応する 5.1.2 にそろえる。
- ルートの開発依存 `semver` は更新候補の比較、`yaml` は作業領域設定と複数文書のロックファイルの検証に使う。どちらも版を完全一致で固定する。
- 推移依存は親の更新を優先し、親の宣言範囲に修正版が入る場合はロックファイルを更新する。両方で解消できない場合に限り、親と対象範囲を絞った override を使う。現在の override の理由と GHSA は `pnpm-workspace.yaml` の各コメントに記載する。
- 通常の更新候補は公開から 7 日経過した安定版とする。上流が指定した推移依存には、Wrangler が使う Miniflare のようにプレリリースが含まれる。OSV または pnpm audit が検出した問題は、§5.6 の条件を満たす修正版に限り、待機期間内でも日次 PR の候補にできる。期限に達した例外は日次処理で削除する。日次処理で適用できない脆弱性の修正は、手動の PR で修正版と、その修正版が必要とする待機期間内の推移依存を、同じ書式（ID と満了日のコメント付きの厳密な版）で例外に追加できる。
- 型情報付き ESLint の対応範囲に合わせて TypeScript は 6.0.3 を使用する。

- **Web のスタイリング**は Tailwind CSS v4 を使う。アプリ用の `vite.config.ts` と、独立した `vitest.config.ts` の Storybook プロジェクトに `tailwindcss()` を登録する。
- `src/styles.css` の読み込み対象を `source("./")` で `src/` に限定する。キャンバス由来のトークンは `@theme` に、全画面共通の基礎スタイルは `@layer base` に置く。各部品はユーティリティクラスを JSX に置き、共通のボタンなどでクラスを共有する。状態ごとのクラスは完全な名前で記述し、検証にはロールや `data-*` 属性を使う。
- **Playwright CLI の置き場所**: `@playwright/test` をルートの devDependencies と `e2e` の devDependencies の両方に `catalog:` で同じ版を入れる。ブラウザのインストールはルートで `pnpm exec playwright install --with-deps chromium`（CI）/ `pnpm exec playwright install chromium`（ローカル）を実行する。`e2e` の `test` スクリプトは自分の `node_modules/.bin/playwright` を使う。Vitest ブラウザモード（`@vitest/browser-playwright`）も同じ版のブラウザを使う。
- 採らないもの: 独自の暗号実装、Web Crypto 以外の AES 実装、ルーティングライブラリ（pathname で画面を振り分ける）、状態管理ライブラリ、クラス結合用の追加ライブラリ、Web Worker（暗号仕様 §8.5）、jsdom と `@testing-library/react`（純粋ロジックは Node で、コンポーネントは実ブラウザの Storybook テストで検証するため不要）、並行起動用のツール（`pnpm --parallel` で足りる）。
- Node はアクティブ LTS のメジャー版（現在は 26）を `.nvmrc` と `engines` に書く。`@types/node` は同じメジャー版を `pnpm-workspace.yaml` の catalog で固定する。pnpm は `packageManager` フィールドで版を固定する（Corepack で有効化）。

---

## 4. テスト戦略

### 4.1 4 層構成

テストは責務と実行環境で 4 層に分ける。層をまたいで同じことを検証しない。下の層ほど速く、細かい規則と境界値を受け持つ。

| 層 | 対象 | 実行環境 | 置き場所 | コマンド |
|---|---|---|---|---|
| **Layer 1** 純粋ユニット | `packages/*` のすべて、`apps/worker` と `apps/web` 固有の純粋なビジネスロジック | Vitest（Node。D1・Miniflare・ブラウザなし） | 各パッケージの `src/**/*.test.ts` | `pnpm test:unit` |
| **Layer 2** API 統合 | `apps/worker` の HTTP 経路全体（パイプライン・D1・原子性） | Vitest + `@cloudflare/vitest-plugin`（Miniflare の D1） | `apps/worker/test/**/*.test.ts` | `pnpm test:integration` |
| **Layer 3** UI コンポーネント | コンポーネントの状態・操作・エラー表示・アクセシビリティ | Storybook + `@storybook/addon-vitest`（Vitest ブラウザモード、Chromium）+ `@storybook/addon-a11y` | `apps/web/src/components/**/*.stories.tsx と apps/web/src/pages/**/*.stories.tsx` | `pnpm test:ui` |
| **Layer 4** フルスタック E2E | 画面の流れ全体（ブラウザ ↔ Worker ↔ D1）とエッジケース | Playwright + `wrangler dev` + Cloudflare Turnstile の公式テストキー | `e2e/tests/*.spec.ts` | `pnpm test:e2e` |

- `apps/worker/vitest.config.ts` では `unit`（Node、`src/**/*.test.ts`）と `integration`（`@cloudflare/vitest-plugin` の `cloudflareTest()`、`test/**/*.test.ts`）を定義する。
- `apps/web/vitest.config.ts` では `unit`（Node）、`storybook`（Chromium、幅 320・768・1280 px）、`layout`（Chromium、`src/storybook/layout.test.ts`）を定義する。

### 4.2 Layer 1: 純粋ユニットテスト

**共通パッケージ**

| 対象 | 内容 |
|---|---|
| `packages/crypto` | 暗号仕様 §13 のすべて |
| `packages/shared` | 平文スキーマの境界値（31 日、96 時間帯、2,976 セル、未ソート・重複の拒否、無効マスの範囲）、`normalizeText`・`countCodePoints`（暗号仕様 §11 のテスト例）、グリッドのセル数・添字・無効マスの再対応付け、API スキーマ |

**`apps/worker` 固有（Miniflare / D1 なし）**

| 対象 | 内容 |
|---|---|
| リクエスト検証 | `Content-Type` のメディアタイプ抽出（パラメータ付き・大文字小文字・空白・不正値）、ボディ上限の判定（宣言超過・実バイト超過・境界 98,304 / 98,305）、署名ヘッダーの形式、タイムスタンプ境界（ずれ 300 秒は合格、301 秒は不合格、未来側も同じ）、正規パスの判定（末尾スラッシュ・クエリ）、署名対象 `M_req` の組み立て（メソッド・パス・ボディハッシュ） |
| パイプラインの順序 | 各手順をスタブにした `pipeline.ts` に複数の不備を同時に与え、API 仕様 §4.0 の順で最初の失敗が返ること。手順 7 が失敗したら Turnstile のスタブが呼ばれないこと |
| Turnstile アダプタ | siteverify 応答の判定（`success`・`action` 一致・`timeout-or-duplicate`・5xx・通信失敗）を、注入した `fetch` で検証。テスト秘密鍵に限った `action` 欠落時の例外、ホスト名の照合、本番設定のガードも検証 |
| DB 判別ロジック | スナップショットから結果を決める関数（API 仕様 §6.2〜§6.4）の判定優先順位: W2 の認証で日程がなければ `not_found` を返す。W2 の DB 書き込み時の判別は `already_exists` → `not_found` → `form_version_mismatch` → `response_limit_reached` → 500、W4 は `not_found` → 同一封筒の 200 → `schedule_locked` → `form_version_mismatch` → 500、W3 は `not_found` → `form_version_mismatch` → 500。条件を組み合わせた全パターン |

**`apps/web` 固有（Storybook / ブラウザなし）**

| 対象 | 内容 |
|---|---|
| URL フラグメント | `#<masterSeed>`・`#<formKey>`・`#<formKey>.<responseSeed>` の解析と生成、形式不正（長さ・文字種・非正規表記・区切りの数）の判定、管理用 URL・回答用 URL・回答編集用 URL の組み立て |
| `KeyRestoreForm` の入力検証 | UI 仕様 §5.8 の表の順: URL として解釈できるか → 同一オリジン → パスが `/:scheduleId/edit` と一致（`/answer` は不可）→ `#` 以降の有無 → 鍵の形式 |
| 鍵保管庫と `sessionStorage` | 候補鍵は照合成功まで保存しない／失敗時に既存の鍵を残す、`#` の扱い（照合成功・保存成功で消す、確定的失敗で消す、一時的失敗と保存不能時は残す）、`formKey` が変わったら `response`・`answered` を消す、回答用 URL での照合成功時に `response`・`answered` を消す、削除成功時に関連キーをすべて消す、`sessionStorage` が使えないときメモリだけで続ける（UI 仕様 §3.2） |
| 保留状態 | 保存・復元、保留を消してよい条件（§7.12）の全パターン（201 後に確定保存が失敗したら保留を残し、URL 保存の確認後に消す、を含む） |
| HTTP 応答と UI 状態 | `flows/` が §7.11 の表どおりに状態を決めること（API クライアントはスタブ） |
| 回答の引き継ぎ | W2 の 409 後、候補（日付または曜日）と時間帯の値で対応付けてマージする（一致は残す、新しい候補は「×」と「新しい候補」印、消えた候補は捨てる。UI 仕様 §4.4） |
| 集計 | 回答の集計、スコアから 5 段階のヒートマップの段（UI 仕様 §2.1 の境界 0.2 / 0.4 / 0.6 / 0.8）、回答者フィルター、集計対象 0 人、検証失敗の回答の除外と内訳（最初に失敗したステージで 1 回だけ数える） |
| カレンダー・候補操作 | 日本時間での「今日」の算出（UTC の端末で前日にならない）、候補日の追加・削除・31 日上限、時間帯の生成、`YYYY-MM-DD` からの曜日計算 |

### 4.3 Layer 2: API 統合テスト

API 仕様 §10 のすべて（将来版と版更新の競合を含む）。Layer 1 で判定関数を網羅したうえで、Layer 2 では「実際の D1 で書き込み文と判別用スナップショットが期待どおりに動くこと」「同時実行での原子性」「HTTP の入出力」を確かめる。判定の全組み合わせは Layer 1 に任せ、Layer 2 は各結果に 1 件ずつ実際の経路で到達することを確かめる。

### 4.4 Layer 3: Storybook の対象と観点

`src/pages/` の `App`、`CreatePage`、`AnswerPage`、`ManagePage` の Story は `src/storybook/` の共通ハーネスで実行する。ハーネスは本番の API クライアントにメモリ内の通信先を渡し、リクエスト署名を検証する。暗号化・署名・復号を実際の `@sa/crypto` で実行し、外部サービスに接続せずに競合・通信エラー・保管庫の書き込み失敗を注入する。仮想ナビゲーションによる再読み込み時は保管庫を作り直し、一時保存の結果から画面を復元する。

ページ Story の操作で、作成・回答・更新・管理・削除、3 モード、版競合、保留復元と破棄、確定保存の確認、鍵の復元およびエラー画面を検証する。コンポーネント Story では 200 回答の終日集計を 320 / 768 / 1280px のコンテナで表示し、前後のキーボード移動でセルが見えることを確認する。

| コンポーネント | Story（状態） | 主な検証（`play` と a11y） |
|---|---|---|
| `SharedResultsPage` | S8：0・5・200 件、回答済み、削除用ページ、D4 | 320 / 768 / 1280px、重なり・はみ出し・axe、本人の印、操作の可否 |
| `SharedAnswerPage` | S9：新規・編集・上限。S10：送信・更新・D-8 | 320 / 768 / 1280px、重なり・はみ出し・axe、伏せ字、保存確認 |
| `KeyUrlCard` | admin / answer / response × 通常・compact、コピー成功、コピー失敗（伏せ字あり・なし）、表示中、未登録シード（送信前の保存確認） | コピーで `navigator.clipboard.writeText` に完全な URL が渡る。伏せ字の間は DOM に完全な URL がない。失敗時は伏せ字を維持し、「表示」を押すと URL が選択される。表示切替の `aria-pressed`。accessible name「管理用URL（伏せ字で表示中）」 |
| `SecurityBadge` / `SecurityDetailPopover` | 作成画面・管理画面・回答画面（署名確認済み） | 文言とアイコンの切替。開閉と `aria-expanded`。Esc / 閉じる・Tab で外に出たときにパネルが閉じる。バッジで開閉してもタイトル入力欄にフォーカスが戻らない（UI 仕様 §5.2） |
| `ErrorState` | E-A1〜E-A7、E-M1〜E-M5、「このタブで前に開いた鍵で開く」あり | 初期表示と画面切り替えのどちらもブラウザーの標準のフォーカス動作に従う。重大度ごとのアイコン、「技術的な詳細」にコードが出る |
| `Banner` / `ExcludedResponsesBanner` | 各状態、内訳あり（0 件の項目を省く） | `role="alert"` は error だけ。内訳の件数表示 |
| `TurnstileField` | 読込中・確認待ち・確認済み・期限切れ・失敗 | 送信ボタンの有効・無効、「もう一度確認する」で reset が呼ばれる（`window.turnstile` はスタブ） |
| `CalendarPicker` / `ScheduleEditor` | 日付と時間帯・終日モード、複数月・0 か月、年の選択肢の範囲外の保存済み日付 | 年月セレクトの年越し・上限年 12 月・重複時の無効化と通知、モード往復での表示月と候補日の保持、月削除後の候補と無効マスの再対応、31 日上限、320 / 768 / 1280px でのはみ出し・重なり・axe 検査 |
| `ScheduleGrid` | date / weekday / 軸入替 / 無効マスあり | クリックで有効・無効が切り替わる。accessible name |
| `AnswerGrid` / `CalendarAnswer` | 通常、一括変更、新しい候補（UI 仕様 §4.4 の警告枠） | セル操作で ○→△→× の循環。accessible name「{候補} {時間帯} {参加可\|調整可能\|不可}」。新しい候補の枠が操作で消える |
| `ResultGrid` / `CalendarResult` | 5 段階のヒート、集計対象 0 人 | 「○ n △ n」の一行表示、accessible name、セルでダイアログが開く |
| `ModeSelector` | 作成時の 3 モード | ラジオのキーボード操作 |
| `KeyRestoreForm` | 各インラインエラー、確認中 | `aria-describedby` でエラーが関連付く |
| `CryptoProgress` / `Toast` / 各ダイアログ | 進行段階、10 秒超え、削除中 | `role="status"`、削除中は Esc とキャンセルが無効 |
| 名前入力（`NameField`） | 0/10、10/10、超過、サロゲートペア・ZWJ 絵文字 | 「n/10」がコードポイント数で表示され、超過で送信不可。`maxlength` 属性がない |

- 全 Story で a11y 検査を `error` 扱いにする（`parameters.a11y.test = "error"`）。集計セルの読み上げ名は、視覚的に隠す説明文と表示される件数で構成し、操作テストで確認する。
- コンポーネント Story には props で初期状態を与える。ページ Story は共通ハーネスを使い、Layer 4 ではローカルサーバーと実ブラウザを通した画面遷移を検証する。
- Storybook の静的ビルド（`pnpm build-storybook`）を CI で行う。公開・デプロイはしない。

### 4.5 Layer 4: Playwright E2E

**構成**

- `e2e/playwright.config.ts` の `webServer` で `wrangler dev --config wrangler.e2e.jsonc --env-file .dev.vars.example` を起動する。ビルド済みの `apps/web/dist-e2e` を配信し、空の一時ディレクトリをローカル D1 のマイグレーションと起動の両方で `--persist-to` に指定する。
- 静的アセットは本番と同じく Worker から配信するため、`_headers` の CSP も含めて検証できる。
- ブラウザは Cloudflare の Turnstile を直接読み込み、公式テストキーでトークンの発行を確認する。GitHub Actions での読み込み遅延を考慮し、トークン入力欄が期待値になるまで最大 20 秒待つ。
- 悪意あるサーバーの再現は、(1) 実 API で登録できるもの（正しくリクエスト署名した不正な封筒）は `e2e/fixtures/` のフィクスチャで実際に登録し、(2) サーバーが受け付けないもの（公開鍵と ID の不一致など）は `page.route` で API の応答 JSON を書き換えて行う。D1 を直接書き換えない。
- フィクスチャは `@sa/crypto` を Node 上で使って作る。Turnstile は公式テストトークン（`XXXX.DUMMY.TOKEN.XXXX`）を直接使う。
- ブラウザは Chromium だけ。全画面遷移を 320px と 1280px の幅で検証する。各テストは新しいブラウザコンテキストで行い、`sessionStorage` を共有しない。複数人の操作は複数のコンテキストで再現する。
- 要素の特定はロールと accessible name（`getByRole`）を基本にする。ステップ 4〜6 では簡易 UI のため一部を `data-testid` で特定してよいが、ステップ 7 でロールに置き換える。`data-testid` に鍵や平文を入れない。

**シナリオ**

| # | シナリオ | 確かめること |
|---|---|---|
| E1 | 作成 → 日程の編集 → 回答 → 回答の更新 → 集計 | すべての `/api/*` リクエストの URL・ヘッダー値・本文に平文や鍵がなく、フラグメントと Referer が送信されない。W4 の本文は `form` と `turnstileToken` のみ。Worker と同じローカル D1 の行に平文や鍵がなく、回答暗号文は Base64url デコード後にすべて 4112 バイト |
| E2 | 回答の編集 | S5 の回答編集用 URL を開き直すと以前の回答が入った S4 になり、W3 で更新できる |
| E3 | 日程の編集（回答 0 件） | S6 で候補を変えて保存 → 回答用 URL で新しい候補が表示される |
| E4 | 回答 1 件以上での 409 ロック | 管理画面 S6 を開いたまま、別コンテキストで回答 → S6 で保存 → `schedule_locked` のバナーと S7 への切替（UI 仕様 §4.6） |
| E5 | `formVersion` 競合 | 回答画面 S3 で入力中に、主催者が日程を編集・保存 → 回答を送信 → 日程変更のバナー、回答の引き継ぎ、新しい候補の枠、再送信で登録される（UI 仕様 §4.4） |
| E6 | 保留の復元（作成・登録済み） | W1 をサーバーへ転送したうえで、ブラウザには通信失敗を返す（`route.fetch()` の後に `route.abort()`）→ 「送信結果を確認できませんでした」→ 再読み込み → 自動確認で S2 になる |
| E21 | 応答不明後の再送での誤消去防止 | W2 をサーバーへ転送して登録させたうえでブラウザには通信失敗を返す → 再送のリクエストを `page.route` で 400 `invalid_request` の応答にすり替える → 保留が消えず、結果の確認（R2）で登録済みと分かり S5 になる |
| E7 | 保留の復元（回答・未登録） | W2 を転送せずに失敗させる → 再読み込み → 「前回の回答は送信できていません」→ Turnstile を通して再送信で S5 |
| E8 | 保留を保存できないとき | `sessionStorage.setItem` が例外を投げるよう初期化スクリプトで差し替え → 送信前の URL 保存の案内 → チェックを入れるまで送信不可 |
| E9 | 201 後の確定保存の失敗 | 保留キーの書き込みは成功し、確定キー（`sa:master:`）の書き込みだけ失敗するよう差し替え → 201 後も保留が残り、管理用 URL の保存確認を求められる → 確認後に保留が消える（§7.12） |
| E10 | 回答用 URL を開いたときの状態リセット | 回答済み（S5）のタブで回答用 URL を開く → S3 になり、`sa:response:<id>`・`sa:answered:<id>` が消えている |
| E11 | 誤った鍵での上書き防止 | 正しい回答用 URL で開いた後、同じタブで `#` を 1 文字変えた URL を開く → E-A2、[このタブで前に開いた鍵で開く] が出て、`sa:form:<id>` は元の値のまま |
| E12 | 日程データの差し替え検知 | R1 の応答の公開鍵を書き換え → E-A3。署名を書き換え → E-A4。M1 で別の主催者鍵の日程を返すよう書き換え → 401 ではなく照合で E-M3。いずれも平文を描画しない |
| E13 | 不正な回答の除外 | フィクスチャで、(a) 回答者鍵で正しく再署名した不正 AEAD 封筒（別の鍵で暗号化した本文、壊したラップ済み鍵）、(b) 署名だけ壊した封筒、(c) 正しく暗号化・署名した形式不正の平文（11 文字の名前）を実 API で登録し、正常な回答 1 件と並べる → 「確認できなかった回答が 3 件あります」、内訳「署名 1 / 暗号の解除 1 / 形式 1」、集計と回答者一覧は正常な 1 件だけ。(d) 公開鍵と ID の不一致は `page.route` で M1 の応答に混ぜ、「回答者の確認」に数えられる |
| E14 | 管理用 URL の貼り付け | `#` なしで管理画面を開く → E-M1 → `KeyRestoreForm` に管理用 URL を貼り付けて開ける。回答用 URL を貼るとインラインエラー |
| E15 | 日程の削除 | 削除ダイアログで Turnstile → 削除 → `/` に移り、関連する `sa:*` キーが消え、回答用 URL が E-A6 になる |
| E16 | Turnstile の拒否 | `page.route` で一度だけ 403 `turnstile_failed` を返す → 期限切れの案内を表示し、保留を維持する → トークンを取り直して同じ内容を再送信し、完了後に保留を消す |
| E18 | 時計ずれ | トークン取得後、`page.clock` でブラウザの時刻を 10 分戻して W4 を送信 → 401 `auth_expired` の後に同じトークンで 1 回だけ再署名し、200 を受け取る |
| E19 | 回答件数の上限 | フィクスチャで 200 件登録した日程に回答 → 送信エラーが表示され、保留が消える |
| E20 | セキュリティヘッダー | `/` の応答に CSP などが付いている（API 仕様 §2.3） |

共有結果モードの E2E では、作成から削除までの遷移、別コンテキストの閲覧・編集権限、HTTP と D1 に平文や鍵が含まれないことを検証する。D1 に認可用トークンも保存されていないことを確認する。

### 4.6 弱めの TDD の進め方

各ステップ（§6）は次のサイクルで進める。

1. **テストを先に書く**: そのステップの仕様（暗号仕様・API 仕様・UI 仕様の該当節、本書 §7）から、Layer 1・2 のテストケース、Layer 3 の Story と `play`、Layer 4 の E2E シナリオを書く。テスト名には根拠の節番号を入れる（例: `"W2: already_exists を form_version_mismatch より先に返す（API 仕様 §6.2）"`）。
2. **失敗を確かめる**: 書いたテストが、実装がないために失敗することを確かめる（型エラーで失敗するのも可）。
3. **実装してグリーンにする**: テストが通る最小の実装をする。
4. **整える**: 重複を除き、責務を分ける。テストは通ったまま。

「弱め」とは次の意味で運用する。

- テスト 1 件ずつ赤→緑を繰り返すことまでは求めない。ステップ（またはその中の機能単位）ごとに、テストをまとめて先に書けばよい。
- 実装中に仕様の不足や矛盾が見つかったら、テストを書き換える前に仕様書（`docs/specs/`）を直す。仕様書・テスト・実装は同じ作業で一致させる（`AGENTS.md`）。
- コミットは「テスト追加」と「実装」を分けても同じコミットにしてもよい。ただしレビューでは、テストが実装より先に仕様を表していることを確かめる。
- 見た目の細部（余白・色）は Story で目視し、テストで固定しない。

---

## 5. スクリプト・開発環境・検証・CI

### 5.1 ルートの `package.json` スクリプト

| スクリプト | 内容 |
|---|---|
| `pnpm build` | `pnpm --filter @sa/web build`（Vite で `apps/web/dist` を作る。Worker は wrangler がデプロイ時にバンドルする） |
| `pnpm typecheck` | `pnpm -r typecheck`（各パッケージで `tsc --noEmit`） |
| `pnpm lint` | `eslint .` |
| `pnpm test` | `pnpm build && pnpm test:unit && pnpm test:integration && pnpm test:ui`（Layer 1〜3。統合テストがビルド成果物を検証するため、先にビルドする。`AGENTS.md` の作業フロー 3 の全体チェックはこのコマンド） |
| `pnpm test:unit` | `node --test scripts/*.test.mjs && pnpm -r --filter "!@sa/e2e" test:unit`（Layer 1。各パッケージの `vitest run --project unit`、packages と tools は `vitest run`） |
| `pnpm test:integration` | `pnpm --filter @sa/worker test:integration`（Layer 2。`vitest run --project integration`） |
| `pnpm test:ui` | `pnpm --filter @sa/web test:ui`（Layer 3。`vitest run --project storybook --project layout`） |
| `pnpm test:e2e` | `pnpm --filter @sa/web build:e2e && pnpm --filter @sa/e2e test`（Layer 4。`playwright test`） |
| `pnpm build-storybook` | `pnpm --filter @sa/web build-storybook` |
| `pnpm storybook` | `pnpm --filter @sa/web storybook`（開発用の Storybook サーバー） |
| `pnpm check:terms` | `node scripts/check-terms.mjs` |
| `pnpm licenses:generate` | `node scripts/generate-licenses.mjs` で配布する依存のライセンスと NOTICE を収集 |
| `pnpm check:licenses` | 生成結果と `THIRD_PARTY_LICENSES.md` を照合 |
| `pnpm dev` | §5.2 |

- Layer 3・4 は Chromium を使う。初回はルートで `pnpm exec playwright install chromium` を実行する（README に書く）。
- `pnpm test` は E2E を含めない（所要時間が長く、ローカルの常用チェックを重くしないため）。E2E は CI で毎回実行し、UI の流れや API を変えた作業では、コーダーがローカルでも `pnpm test:e2e` を実行する。

### 5.2 ローカル開発（`pnpm dev`）

素の `pnpm dev` 1 回で、ビルド成果物と D1 の前提がそろった状態で起動する。

1. `predev`: `pnpm build`（`wrangler dev` は `assets.directory` の `apps/web/dist` が存在することを前提とするため）→ `pnpm --filter @sa/worker db:migrate:local`（ローカル D1 に未適用のマイグレーションを適用。適用済みなら何もしない）。
2. `dev`: pnpm の暗黙的な pre/post スクリプトを無効にし、`pnpm predev` に続けて `pnpm --parallel --filter @sa/worker --filter @sa/web dev` で次を同時に起動する。
   - `wrangler dev`（`8787`。`.dev.vars` で公式テストキーを指定する）
   - Vite の開発サーバー（`127.0.0.1:5173`）。`/api` は `http://127.0.0.1:8787` にプロキシする。
3. 利用者は Vite（`http://localhost:5173`）を開く。

- `.dev.vars` がなければ `predev` が `.dev.vars.example` からコピーする（上書きはしない）。
- 既存の `.dev.vars` は `.dev.vars.example` を参照して更新する。

#### 別端末（スマホ等）から確認する

1. `pnpm dev` を起動する。
2. 別のターミナルで `cloudflared tunnel --url http://localhost:5173` を実行する。
3. 表示された `https://*.trycloudflare.com` の URL を別端末で開く。

Vite の `server.allowedHosts` に `".trycloudflare.com"` を追加する。`server.fs.deny` は `".env"`、`".env.*"`、`"*.{crt,pem,key,p12,pfx,cer,der}"`、`".npmrc"`、`".yarnrc.yml"`、`"**/.git/**"`、`".dev.vars*"` とする。

トンネルの起動中は、URL を知っている誰もがアクセスできる。確認後はすぐにトンネルを停止する。`.dev.vars` に実際のシークレットを設定した状態でトンネルを起動しない。トンネルでは Cloudflare の公式テストキーを使う。本番の Cloudflare Turnstile、`mkcert`、Vite の `--host` を使った別端末確認はサポート対象外とする。

### 5.3 ESLint

- `typescript-eslint` の推奨設定（型情報付き）、`eslint-plugin-react-hooks`、`eslint-plugin-storybook`。
- `packages/crypto`・`packages/shared`: `no-restricted-imports` で `node:*` を、`no-restricted-globals` で `Buffer` を禁止する。
- `packages/crypto/src/primitives/**` 以外では `no-restricted-imports` で `@noble/*` を禁止する。
- `apps/web/src`（`copy/`・`*.stories.tsx`・`*.test.ts` を除く）: `no-restricted-syntax` で、日本語（`[　-鿿＀-￯]`）を含む文字列リテラル・JSX テキストを禁止する。**UI に表示する文字列はすべて `copy/` に置き、他のモジュールは `copy/` から import する。** `utils/date.ts` の曜日（日〜土）・月・日付の表示ラベルも `copy/calendar.ts` に置いて import する。禁止語チェック（§5.4）と表記の統一（UI 仕様 §6.3）を 1 か所で確かめられるようにするためである。
- `console.*` は `no-console`（Worker の構造化ログ 1 か所だけ許可）。鍵や平文をログに出さない（暗号仕様 §12.2）。
- 対象外: `**/dist/`、`**/dist-e2e/`、`**/storybook-static/`、`apps/worker/migrations/`、`e2e/test-results/`、`e2e/playwright-report/`。

### 5.4 禁止語チェック（`pnpm check:terms`）

`scripts/forbidden-terms.json` に規則を持ち、`scripts/check-terms.mjs`（依存なしの Node スクリプト）が対象ファイルを走査する。1 件でも見つかれば、ファイル・行・語・理由を出力して終了コード 1 で終わる。

規則は対象範囲の違う 3 つに分ける。**仕様書（`docs/specs/*.md`）は技術文書として「鍵」「署名の検証」「ハッシュ」などの専門用語を使うため、専門用語の規則を `docs/` に適用しない。**

| 規則 ID | 対象パス | 語の種類 | 理由 |
|---|---|---|---|
| `ui-notation` | `apps/web/src/copy/**`、`README.md`、`docs/**/*.md` | UI 仕様 §6.3 の管理用URL・回答用URL・回答編集用URL・共有用URL・削除用URLに対する表記揺れ 11 語 | 呼称は文書と UI で統一する |
| `ui-promise` | `apps/web/src/copy/**`、`README.md` | 保護範囲を超える表現 11 語。共有結果モードで改ざんや書き換えを防げると断定する表現 2 語を含む（禁止語一覧は `scripts/forbidden-terms.json`） | 保護範囲を超えて約束しない（UI 仕様 §1.2） |
| `ui-jargon` | `apps/web/src/copy/**`（`copy/securityDetail.ts` を除く） | UI 本文で使わない専門用語: UI 仕様 §6.3 の表のうち、鍵・暗号を解除・署名を確認・日程調整・「#」以降 の行の「使わない表記」 | UI 本文の専門用語を避ける（UI 仕様 §6.1-1） |

```jsonc
{
  "rules": [
    { "id": "ui-notation", "paths": ["apps/web/src/copy/**", "README.md", "docs/**/*.md"], "terms": ["…"], "reason": "…" },
    { "id": "ui-promise",  "paths": ["apps/web/src/copy/**", "README.md"], "terms": ["…"], "reason": "…" },
    { "id": "ui-jargon",   "paths": ["apps/web/src/copy/**"], "exceptPaths": ["apps/web/src/copy/securityDetail.ts"], "terms": ["…"], "reason": "…" }
  ],
  "ignore": ["scripts/forbidden-terms.json", "LICENSE", "THIRD_PARTY_LICENSES.md"]
}
```

- 語の一覧は本書や `ui-spec.md` には書かず、`forbidden-terms.json` だけに置く（`docs/**/*.md` のすべてが `ui-notation` の対象のため）。
- 「技術的な詳細」（UI 仕様 §5.2）に出す専門用語（X-Wing など）は `copy/securityDetail.ts` に置き、`ui-jargon` から除外する。
- ステップ 0 で、現在の `docs/` 配下の仕様書すべてが通ることを確かめる。

プロジェクトの MIT ライセンスはルートの `LICENSE` に置く。実行時依存と、生成物にコードが含まれる Tailwind CSS・Vite の告知は `THIRD_PARTY_LICENSES.md` に収録する。先頭の一覧にパッケージ名・バージョン・ライセンスを載せ、各パッケージの著作権表記と本文を掲載する。Vite は本番のビルドに含まれる modulepreload ヘルパーに適用されるコアライセンスを掲載する。許可された SPDX 識別子は MIT、ISC、BSD-2-Clause、BSD-3-Clause、Apache-2.0、0BSD。配布パッケージに本文がない場合は、確認済みのパッケージ版に対応する SPDX 本文を使用する。

### 5.5 GitHub Actions（`.github/workflows/ci.yml`）

トリガーは `push`、`pull_request`、`workflow_dispatch`、`workflow_call`。再利用呼び出しでは `ref` で検証対象を指定する。同じ実行グループの古い実行は既定ブランチ以外で取り消す。アクションはコミット SHA で固定する。

| ジョブ | 手順 | 上限 |
|---|---|---|
| `verify` | 型検査・lint・禁止語・ライセンス検査、Chromium の準備、`pnpm test`、作業ツリーの差分検査 | 30 分 |
| `storybook` | `pnpm build-storybook`、作業ツリーの差分検査 | 20 分 |
| `e2e` | Chromium の準備、`pnpm test:e2e`。失敗時のレポートと trace は 7 日間保持する | 30 分 |
| `security` | `pnpm audit` の応答を検証し、低以上のアドバイザリがあれば失敗する。OSV Scanner はルートのロックファイルを調べ、検出やスキャンの失敗でジョブを失敗させる | 10 分 |

- 全ジョブで成功を確認してからマージする。push 後は `gh run list` / `gh run watch` で確認する。
- 通常の CI は pnpm ストアと Playwright のブラウザをキャッシュする。日次の候補検証では `cache_read_only` を指定し、キャッシュへの書き込みを無効にする。
- デプロイは Cloudflare Workers Builds（Git 連携）で行う（§9）。

### 5.6 日次の依存メンテナンス（`.github/workflows/daily-deps.yml`）

毎日 09:00 JST に既定ブランチで実行する。手動実行でも同じ処理が走る。このワークフローは同時に 1 件ずつ実行する。

| ジョブ（実行順） | 権限 | 処理 |
|---|---|---|
| `check` | contents: read | 基点の SHA を記録し、OSV、監査、公開から 7 日経過した安定版への更新、待機期間の新規例外候補、期限切れ例外と解除候補の override を調べる。例外候補は pnpm で解決を確認する。`report.json` を保存し、書き込んだバイト列の SHA-256 を出力する。問い合わせや解析に失敗した場合はジョブを失敗させる |
| `remediate` | contents: read | 対応候補があれば、記録した SHA に対して Claude Code が差分と判断結果を提出する |
| `stage` | contents: write | レポートと `check` の SHA-256 を照合し、PR 用の差分があれば基点の SHA の Git index にパッチを適用する。差分の有無にかかわらず、許可された変更と残存アドバイザリを検査する。確定した脆弱性が未解消で、対応する security の Issue 指定がそろっている場合は、候補の PR 作成・更新を見送る（更新保留）。合格した差分がある場合はライフサイクルスクリプトと pnpm フックを無効にして依存をインストールし、ライセンス一覧を再生成してから候補を一時ブランチに置く |
| `verify` | contents: read | `gate=pass` の候補 SHA に対して §5.5 の全ジョブを再利用する |
| `publish` | contents / pull-requests / issues / actions: write | 合格した候補から固定ブランチ `deps/daily-maintenance` の PR を作成または更新する。手動起動で PR のブランチに CI を実行し、検証用ブランチを削除する。更新保留、対応できない更新、検証失敗は Issue に記録する |
| `notify` | contents: read | 事前確認ジョブを実行した場合は成否にかかわらず実行し、Discord に検出数、更新候補数、リンク、ジョブ結果を送る。Webhook が未設定なら通知をスキップする |

Claude Code は読み取り専用の GitHub トークンで動作する。アドバイザリとパッケージ情報は入力データとして扱い、候補の内容は別のジョブで検査する。トリガーは予定実行と既定ブランチでの手動実行に限定する。

`remediate` は `dontAsk` モードで、作業ツリーのルートを起点とする `Edit` の許可規則を使う。対象は `pnpm-workspace.yaml`、ルートの `package.json`、`apps/*/package.json`、`packages/*/package.json`、`e2e/package.json`。`Write`、`WebFetch`、`WebSearch` は明示的に禁止する。ロックファイルは許可した pnpm コマンドで更新し、Git の差分・状態確認には引数を固定したコマンドを使う。固定した Claude Code Action v1.0.289 の入力に `experimental_allowed_domains` はなく、pnpm の通信先を制限する設定は設けていない。

1. R1: 直接依存と catalog は、適用できる同じメジャーの修正版に完全一致で固定する。
2. R2: 推移依存は、修正版を導入する同じメジャーの親の更新を優先する。
3. R3: 宣言済みの範囲で修正版を使える場合はロックファイルを更新する。
4. R4: それでも解消できない場合は、親と対象範囲を絞った override に GHSA と理由を記録する。
5. R5: R1〜R3 で修正版を使えるようになった override を外す。
6. R6: メジャー更新、上流で修正されていない問題、`releaseAgeExceptions` に載っていない待機期間内の修正、ソース・設定変更が必要な更新は Issue にする。候補のロックファイルに残る `unresolvedAdvisories` ごとに、`package` と `advisory` を完全一致させた `security` の Issue を指定する。`blockedReleaseAgeExceptions` の修正は試行せず、`security` の Issue を指定する。未解消のアドバイザリがあれば `pr_and_issue` または `issue` を選ぶ。
7. R7: `expiredExcludes` に載っている期限切れの例外を外す。
8. R8: Claude Code はライフサイクルスクリプトと pnpm フックを無効にしてロックファイルを更新する。構造検査の合格後に `stage` が配布する依存のライセンス一覧を再生成する。
9. R9: 待機期間内の脆弱性修正は、`releaseAgeExceptions[].entry` に完全一致する `<pkg>@<version>` に限り、R1〜R4 でその厳密な版を適用する。`minimumReleaseAgeExclude` のブロックシーケンスに追加し、直前の行に `# <ID を「、」で連結>。<expiresOn> に待機期間が満了する。` と記載する。候補外の版、範囲指定、親パッケージの追加、`minimumReleaseAge` の変更は禁止する。`requiredBy` がある推移依存の例外は、その起点の修正と一緒に追加または取り消す。推移依存のコメントには `# <ID を「、」で連結>（<requiredBy を「、」で連結> の依存）。<expiresOn> に待機期間が満了する。` と記載する。

`check` は、OSV の npm パッケージと pnpm audit の低以上のアドバイザリからロック中の脆弱な版を集める。公開済みの安定版を対象に、いずれかの脆弱な版より新しい同一メジャーで、OSV の `SEMVER` または `ECOSYSTEM` の `fixed` に一致するか、pnpm audit の有効な `patched_versions` を満たす版を調べる。`patched_versions` は前後の空白を除いて判定し、空文字と `<0.0.0` は修正版の根拠に使わない。同じパッケージに対するレポート内の全アドバイザリで影響範囲外と確認できることを条件とする。OSV の明示的な版と `introduced`、`fixed`、`last_affected` の範囲を評価し、未知の範囲種別やイベント、不正な版、監査の不正な `vulnerable_versions` があれば安全と判定しない。

パッケージとメジャーごとに、実行時刻までに公開された安全な修正版を調べる。待機期間を満たす版、または `minimumReleaseAgeExclude` に完全一致し、すでにロックファイルで使われている版が一つでもあれば、新規例外は作らない。どちらもなければ、公開日時が「実行時刻から待機期間を引いた時刻」より後で、実行時刻以前の安全な修正版から最小版を採用する。レポートには `{ entry, package, version, advisories, publishedAt, expiresOn }` を `entry` 順に載せる。`advisories` はロック中の同一メジャーの脆弱版から更新して解消する ID を重複排除して並べ、`expiresOn` は公開日時に待機期間を加えた時点の JST の日付（`YYYY-MM-DD`）とする。`publishedAt` はエポックからのミリ秒で記録する。

各修正版を起点に、pnpm を 2 回実行する。毎回、Git が追跡している依存マニフェストと基点のロックファイルを新しい一時ディレクトリにコピーし、修正版と同じメジャーでそれより古いロック中の脆弱版だけを置き換える override を設定する。対象の版がなければその起点を保留する。1 回目は起点を除外して `minimumReleaseAgeStrict: false` で解決する。全ロック文書の `packages` の差分から、起点の `snapshots` の通常・任意依存をたどって到達できる新規の版を集める。そのうち、待機期間内で既存の除外にない版を推移依存の例外候補とする。2 回目は起点と推移依存の候補を除外して `minimumReleaseAgeStrict: true` で解決し、1 回目と同じロックファイルになることを確認する。対象の脆弱版が残る場合や、追加された版が既知の影響範囲に入る場合も候補を除く。除いた起点と理由は `blockedReleaseAgeExceptions` に記録し、レジストリ問い合わせなど解決エラー以外の失敗は `check` を失敗させる。採用した起点で共有する例外は、`requiredBy` とアドバイザリ ID を重複排除して並べ、満了日は推移依存自身の公開日時で計算する。各例外の期限は個別に判定する。

試行の override は例外の検出に使う。実際の修正方法は R1〜R4 に従い、候補の解決結果を `stage` と `verify` で検証する。試行で起点から到達できない新規依存が待機期間に抵触し、厳格な解決が失敗した場合も起点を保留する。pnpm 本体は `packageManager` で管理し、この override による試行を省く。

`stage` は照合済みの `report.json` と `decision.json` をそれぞれ `validate-stage --report` と `--decision` に渡す。例外一覧は重複のない文字列配列とし、既存項目の削除は許可する。新規項目は厳密な安定版指定を使うブロックシーケンスの要素に限り、レポートとの完全一致、直前の YAML コメントに含まれるすべての ID と満了日を検査する。Git index の最終ロック文書の `packages` に対象の版が存在し、`importers` の通常・開発・任意依存、または `snapshots` の解決記録にもその版があることを確認する。pnpm はルート importer の `packageManagerDependencies.pnpm.version` が対象の版と一致する場合も実使用と認める。最終文書で実使用を確認できない pnpm の例外は、複数文書があり、先頭文書の `packages` に対象の版が存在し、同文書のルート importer の `packageManagerDependencies.pnpm.version` が除外対象の版と完全一致する場合に限り受理する。推移依存の新規例外は、`requiredBy` がバージョンを厳密に指定したパッケージの空でない配列であり、そのうち少なくとも一つが `packages` に存在し、同じ文書の `snapshots` の依存経路で例外に到達することを確認する。起点自体を除外一覧に含める必要はない。受理した新規例外のレポート項目だけを `release_age_exceptions` として `publish` に渡す。

`report.json` の `unresolvedAdvisories` は、基点で検出した npm の OSV と低以上の pnpm audit のパッケージ、版、ID の一覧である。OSV の別名に audit と同じ GHSA がある場合は、その GHSA に統一する。`stage` は基点の検出結果と Git index の全ロック文書を照合し、検出された厳密な版が残っているアドバイザリを確認する。候補で新たに入る版の脆弱性は `verify / security` が検査する。残存する組ごとに `security` の Issue 指定が `package` と `advisory` の両方に完全一致すれば `validate-stage` は `gate=blocked` を出力する。一致する指定を欠く場合は終了コード 2 で失敗し、ステップが `gate=fail` を出力する。残存がなければ、Git index の差分が空なら `gate=no_change`、差分があれば `gate=pass` を出力する。

`packageManager` の変更を許可するのはルートの `package.json` に限る。変更前後を付帯情報のない厳密な安定版 `pnpm@<version>` とし、同一メジャーの上位版への更新だけを受理する。レポートの `updates` に pnpm の変更前後の版が `minor/patch` として載っているか、変更後の版が `releaseAgeExceptions` に載っていることを必須とする。待機期間の例外を新規追加する場合は、上記の検査も適用する。Git index の先頭または最終ロック文書のルート importer に `packageManagerDependencies.pnpm` があれば、解決された版が変更後の版と一致することを確認する。先頭にパッケージマネージャー用の文書がある場合、その差分はルート importer の pnpm 指定と、変更前後の版に対応する pnpm 本体・プラットフォーム別実行ファイルの解決記録に限定する。`packages` と `snapshots` の実行ファイルは変更前と同じ集合を新しい版で解決し、旧版の pnpm 本体や実行ファイルの記録は拒否する。新しい pnpm の snapshot の `dependencies` と `optionalDependencies` に記載できるのは、同じ版の `@pnpm/exe.*` で、`packages` にも存在するものに限る。サブパッケージの `packageManager` は追加・変更・削除を拒否する。

Claude Code は `summary`、`changes[].reason`、`issues[].title`、`issues[].body` を簡潔な日本語の常体で書く。パッケージ名、版、GHSA・OSV ID、コマンド、ファイル名は原文を使い、`changes[].rule` には R1 などのルール ID を入れる。

PR のタイトルは「chore(deps): 依存パッケージの日次更新」。本文は要約と `- <pkg>: <from> → <to>（<reason>）` の一覧を連結してメンションを無効化し、先頭 12,000 文字までを使う。その後、受理した新規例外があれば「待機期間の例外」節を追加し、`<pkg>@<version>`、ID の一覧（`、` 区切り）、満了日を記載する。推移依存は同じ括弧内に `、<requiredBy を「、」で連結> の依存` を追記する。例外一覧のメンションを無効化する。最後に「検証: <RUN_URL>」を付ける。

PR の作成時と更新時は `dependencies` と `automated` を付ける。今回の実行で OSV または pnpm audit が脆弱性を検出した場合は `security` も付ける。どちらも検出しなかった場合は、既存 PR に付いている `security` を外す。

| Issue の種別 | タイトル |
|---|---|
| `major` | `deps: <pkg> — メジャー更新（v<targetMajor>）` |
| `security` | `deps: <pkg> — <advisory>` |
| `blocked` | `deps: <pkg> — 手動対応が必要` |
| `verification_failed` | `deps: maintenance — 候補の検証に失敗` |

Issue のタイトルはメンションを無効化して先頭 240 文字で照合する。依存ラベル付きの既存 Issue を対象とし、メジャー更新はクローズ済みも含め、ほかの種別は開いている同一タイトルだけを再利用する。同じ実行内の同一タイトルも重複を避ける。`blocked` の本文は Claude Code のタイトルが空でなければ見出しにしてから本文を続ける。`verification_failed` の本文は「構造検査: <gate>。stage: <stage>。CI: <verify>。」に、存在すれば「失敗したジョブ:」とジョブ名を続ける。各 Issue の末尾に「実行: <RUN_URL>」を付け、本文のメンションを無効化する。

| 判断 | 条件 | `gate` | 候補の検証と公開 |
|---|---|---|---|
| `pr` / `pr_and_issue` | 差分あり、構造検査に合格し残存なし、`verify` 成功 | `pass` | 一時 ref で検証し、PR を作成または更新する。`pr_and_issue` は指定された Issue も作成または再利用する |
| `pr` / `pr_and_issue` | 空の差分、残存なし | `no_change` | PR 用の処理を省く。`pr_and_issue` は指定された Issue を作成または再利用する |
| `issue` / `no_change` | 残存なし | `no_change` | パッチは適用しない。`issue` は指定された Issue を作成または再利用する |
| `issue` / `pr_and_issue` | 差分の有無にかかわらず、残存するすべてのアドバイザリに対応する Issue 指定あり | `blocked` | PR 用の処理を省き、Issue を作成または再利用する。Discord の結果は更新保留 |
| いずれも | 残存するアドバイザリに対応する Issue 指定を欠く | `fail` | PR 用の処理を省き、指定された Issue と検証失敗 Issue を処理する |
| いずれも | SHA-256 の不一致、パッチ適用失敗、構造違反、または検査入力の不備 | `fail` | PR 用の処理を省き、指定された Issue と検証失敗 Issue を処理する |
| いずれも | `stage` の準備や依存インストールが gate の前に失敗、または gate の前に失敗・取り消し | 未出力 | PR 用の処理を省く。`publish` が実行されれば、指定された Issue と検証失敗 Issue を処理する |
| `pr` / `pr_and_issue` | gate 通過後に `stage` が失敗・取り消し。ライセンス生成、候補の push、push 後の失敗を含む | `pass` | PR は公開せず、`publish` が実行されれば Issue を処理して、一時 ref があれば削除する |
| `pr` / `pr_and_issue` | `verify` が失敗・取り消し | `pass` | PR は公開せず、指定された Issue と検証失敗 Issue を処理し、一時 ref を削除する |
| 判断なし | `remediate` が失敗・取り消し | 未出力 | `stage` は実行せず、公開できる候補と判断結果がないため Discord に失敗を通知する |
| 判断なし | `check` で対応候補なし | 未出力 | 依存を変更せず、Discord に変更なしを通知する |

`publish` が実行された場合は、公開の成否にかかわらず一時 ref の削除を試行する。対応する Issue が既に開いている場合はその URL を通知する。Discord の結果は `gate=blocked` を優先し、それ以外では実際の PR 作成・更新と新規 Issue 作成から求める。いずれのジョブでも失敗または取り消しがあれば通知は赤になる。

Discord のタイトルは「日次の依存メンテナンス」、失敗または取り消し時は「日次の依存メンテナンス（失敗）」。フィールド名は「実行」「日付（JST）」「OSV」「pnpm audit」「更新候補」「結果」「PR」「Issue」「ジョブ結果」。結果は `no_change` を「変更なし」、`blocked` を「更新保留」、`pr_created` を「PR 作成」、`pr_updated` を「PR 更新」、`issue_created` を「Issue 作成」、`pr_and_issue_created` を「PR と Issue」と表示し、未知の値はそのまま表示する。色は内部の結果値とジョブ結果で判定する。運用ログは英語で出力する。

| 通知の色（上から優先） | 条件 |
|---|---|
| 赤 | 失敗または取り消し |
| 黄 | Issue 作成または更新保留 |
| 青 | PR 作成または更新 |
| 緑 | 変更なし |

---

## 6. 実装ステップ

各ステップは §4.6 の弱めの TDD で進める（「先に書くテスト」欄を先に書き、失敗を確かめてから実装する）。各ステップの終わりに、**ルートで `pnpm typecheck`・`pnpm lint`・`pnpm test`・`pnpm check:terms` をすべて通す**（`--filter` だけで済ませない）。ステップ 4 以降は `pnpm test:e2e` も通す。ステップごとにコードレビュー（`AGENTS.md` の作業フロー 4）を受ける。

| ステップ | 内容 | 先に書くテスト | 完了条件 |
|---|---|---|---|
| 0 土台 | §2 の構成、ルートスクリプト、catalog、ESLint、TypeScript、禁止語チェック、CI、Storybook・Playwright の設定、`pnpm dev` の起動手順（§5.2）。各パッケージは空の `index.ts` | 各層 1 件ずつの雛形（Layer 1 の空テスト、Layer 2 の空テスト、Layer 3 の Story 1 つ、Layer 4 の「`/` が開ける」） | CI の 4 ジョブがグリーン。素の `pnpm dev` で `/` が開ける |
| 1 `packages/shared` | 平文スキーマ（暗号仕様 §7.1・§8.1）、`normalizeText`・`countCodePoints`（§11）、グリッド計算（`grid.ts`）、作成側の並べ替え `normalizeFormDraft`、API スキーマとエラーコード、Turnstile `action` 定数、上限の定数 | Layer 1: §4.2 の `packages/shared` | Layer 1 グリーン |
| 2 `packages/crypto` | 暗号仕様 §2〜§12。`primitives/` → `encoding` → `kdf` / `aead` → `keys` → `envelopes` → `request` → `verify` の順 | Layer 1: 暗号仕様 §13 のすべて | 固定ベクトルをテストに書き込み、全テストがグリーン |
| 3 `apps/worker` | Drizzle スキーマとマイグレーション（API 仕様 §5）、パイプライン（§4.0）、R1・R2・M1・W1〜W5（§4・§6）、Turnstile アダプタ、共通ヘッダー | Layer 1: §4.2 の `apps/worker` 固有。Layer 2: API 仕様 §10 のすべて | Layer 1・2 グリーン。`wrangler dev` 上で M1（200 件）・W2 の CPU 時間を確認（§11） |
| 4 最小の端から端まで | `apps/web` に W1・W2・M1 の経路と対応する UI（`ScheduleEditor`・`AnswerGrid`・`ResultGrid` など）を実装。鍵保管庫と URL フラグメントの扱い（照合してから保存、`#` の消去）、リクエスト署名の付与。**送信前の最小の保留退避**: W1・W2 は送信の直前に `sa:pending-*`（`outcomeUnknown` を含む。§7.12）を保存し、保存できなければ送信しない（簡易のエラー表示。URL 保存の案内はステップ 6）。201 で確定保存してから保留を消す（確定保存に失敗したら保留を残す）。応答不明なら `outcomeUnknown = true` にして保留を残す。読み込み時に保留があれば R1 / R2 で結果を確認し、登録済みなら確定保存、未登録なら簡易の [同じ内容で再送信] を出す。**送信前の退避なしで W1・W2 を通す実装は作らない。** 409 のフロー・保留の UI の作り込み・新規コンポーネントはまだ入れない | Layer 1: URL フラグメント、鍵保管庫の照合・確定保存、`pending/` の保存・復元・`outcomeUnknown` の遷移・消去条件（`true` のとき 400・401・413・415 で消さないことを含む）、`api/` の結果型、集計とヒートマップの段、カレンダー。Layer 3: グリッドの Story。Layer 4: E1、E6 | E1 グリーン。D1 に平文がないことを `wrangler d1 execute --local` でも目視確認 |
| 5 残りの書き込みと鍵の規則 | W3（S4）・W4（S6）・W5（D3）。UI 仕様 §3.2 のキー設計・読み込み規則・不要な鍵の消去・`sessionStorage` を使えないとき。時計ずれの再署名（暗号仕様 §9.4）。`KeyRestoreForm` | Layer 1: 鍵の消去規則と書き込み失敗、`KeyRestoreForm` の入力検証、`auth_expired` 再署名、§7.11 の W3〜W5 と M1 の行。Layer 4: E2・E3・E10・E11・E14・E15・E18 | 該当シナリオがグリーン |
| 6 保留状態と競合 | UI 仕様 §3.4 の保留の UI の作り込み（結果の確認の各表示、保留を保存できないときの URL 保存の案内、破棄の確認）、§7.12 の確定保存失敗時の保持、W2 の `form_version_mismatch`（UI 仕様 §4.4、回答の引き継ぎ）と `response_limit_reached`、W4 の `schedule_locked`（UI 仕様 §4.6）、集計時の回答ごとの検証と内訳（暗号仕様 §10） | Layer 1: 保留を消してよい条件の全パターン、§7.11 の W1・W2 の行、回答の引き継ぎ、内訳の数え方。Layer 4: E4・E5・E7〜E9・E12・E13・E16・E19・E21 | 該当シナリオがグリーン |
| 7 デザインの反映 | `docs/designs/claude-design/` の見た目・UI 仕様 §2 のトークン、§5 の新規コンポーネント、§4.8 のエラー画面、§7 のアクセシビリティ、§8 のレスポンシブ、§10 の確定事項 | Layer 3: §4.4 の表のすべての Story と `play`、a11y 検査。Layer 4: E20 と、既存シナリオの要素特定をロールに置き換え | Layer 3・4 グリーン。320px 幅・200% ズームで S1〜S7・全ダイアログ・エラー画面を目視確認（UI 仕様 §8.2） |
| 8 README と最終確認 | §9 の README | — | §8 の受入条件をすべて満たす |

- ステップ 4〜7 で UI 文言を新しく作る・大きく変える場合は、`AGENTS.md` の文章作成フローを通し、最終文言は `apps/web/src/copy/` に置く（UI 仕様 §6）。

---

Phase 4B の Web ルートは `/:id/shared`（結果）、`/:id/shared/answer`（新規・編集・完了）、`/:id/shared-admin`（結果・削除）。SR1・SW1・SW2・SW3・SW5 には `/api/shared` を使う。

## 7. 設計判断（仕様間の整合と引き継ぎ事項の確定）

### 7.1 `formVersion` の表現

単調増加の整数（1 始まり、上限 2^32−1）。AAD と署名対象に含める。理由と詳細は暗号仕様 §7.4・§5.3。W2 は封筒の `formVersion` を送り、W4 は「元の版 + 1」を送る。

### 7.2 409 の区別

`already_exists` / `form_version_mismatch` / `schedule_locked` / `response_limit_reached` をエラーコードで区別する（API 仕様 §2.4）。クライアントの `api/` は 409 をコード別の型で返し、画面のフローはコードで分岐する（§7.11）。

### 7.3 再送時の判定順（Codex 指摘）

W2 の認証で日程がなければ `not_found` を返す。W2 の DB 書き込み時の判別は `already_exists` → `not_found` → `form_version_mismatch` → `response_limit_reached` の順（API 仕様 §6.2）。W4 は `not_found` → 同一封筒の再送は成功 → `schedule_locked` → `form_version_mismatch` の順（API 仕様 §6.3）。判定は純粋関数にして Layer 1 で全組み合わせを、Layer 2 で実際の経路を確かめる。

### 7.4 W2・W4 の原子的な競合制御

D1 は対話的トランザクションを持たないため、条件は書き込み文の `WHERE` で判定する。W2 は条件付き `INSERT … SELECT`（ID 未登録・版一致・件数 < 200）、W4 は条件付き UPDATE（版一致・`NOT EXISTS` 回答）、W3 は条件付き UPDATE（版一致）。**書き込み文と判別用の SELECT を同じ `db.batch([...])`（D1 の単一トランザクション）で実行し**、0 行に終わったら書き込み時点と同じ状態から理由を決める。W4 の同一封筒の再送は、期待した次の版・IV・暗号文・署名の全体一致で判定する。W3 の同時更新は最終書き込み優先。DB の例外は 409 に読み替えず 500 にする（API 仕様 §5.3・§6）。

### 7.5 検証失敗ステージの判別

`packages/crypto` が `Verified<T>`（`stage` と `code` を持つ判別共用体）を返す。通信エラーと HTTP エラーは別の型にする（暗号仕様 §10）。

### 7.6 候補鍵の照合後にだけ保存する

`packages/crypto` は純粋な検証関数だけを持ち、`apps/web/src/keys/` が「候補鍵 → 照合 → 保管庫と `sessionStorage` に確定保存」の順を実装する（暗号仕様 §12.1）。

### 7.7 「メモリからのコピー」と `#` の扱い

- 実行時の鍵の参照先はメモリの鍵保管庫とし、`KeyUrlCard` のコピー・表示は保管庫から URL を組み立てる。`sessionStorage` は再読み込み用の保存先（暗号仕様 §12.2）。
- URL の `#` は、照合に成功し `sessionStorage` への確定保存にも成功したとき、および確定的な照合失敗のときに消す。**`#` を残すのは、一時的な失敗（通信エラーなど）と、照合に成功したが `sessionStorage` に保存できなかったときだけ**とする（UI 仕様 §3.2 の規則を、メモリ参照を前提に言い直したもの）。
- UI 仕様 §5.3・§3.2 および `docs/designs/claude-design/README.md` に反映済み（§10 の D-1・D-6）。

### 7.8 名前とタイトルの数え方

- `normalizeText`（制御文字除去 → NFC → 前後の空白除去）後の Unicode コードポイント数で数える（暗号仕様 §11）。
- **回答者名**: 1〜10。入力欄に `maxlength` 属性を使わない。
- **タイトル**: 1〜100。入力欄に `maxLength={100}` を設定する（UTF-16 の 100 以下はコードポイントでも 100 以下で、入力できる値は必ずスキーマに通るため）。暗号仕様 §11 と同じ規則。

### 7.9 Turnstile

W1〜W5 のすべてでサーバーが検証する。`action` を書き込みごとに分け、サーバーで一致を確かめる。ローカル開発と E2E は Cloudflare の公式テストキーを使う（API 仕様 §8）。

### 7.10 `lucide-react` の採用

**採用する。**

- 使うアイコンは UI 仕様 §2（§2.8）の 13 種（`lock`・`shield-check`・`shield-alert`・`triangle-alert`・`circle-x`・`key-round`・`copy`・`check`・`eye`・`eye-off`・`info`・`link-2-off`・`link`）。すべて lucide に同名で存在する。
- 名前付き import（`import { Lock } from "lucide-react"`）は ESM でツリーシェイクされ、使ったアイコンだけ（1 個あたり 1 KB 未満）がバンドルに入る。13 個で数 KB 程度。
- 自前で SVG を 13 個管理するより、保守されたライブラリのほうが線幅・サイズの指定（`strokeWidth={1.5}`・`size`）をそろえやすい（`AGENTS.md` 方針 5）。
- 使い方: `components/Icon.tsx` で `size`（16 / 20）・`strokeWidth={1.5}`・`aria-hidden="true"` を既定にした薄いラッパーを作り、各コンポーネントはそれを使う。

### 7.11 HTTP 応答と UI 状態の対応

`flows/` はこの表に従って状態を決める（Layer 1 で全行をテストする）。

**読み込み**

| API | 応答 | UI |
|---|---|---|
| R1（回答画面 S3・S4） | 200 | 暗号仕様 §7.5 の照合 → §10 の表 |
| | 404 | E-A6 |
| | 通信エラー・5xx | E-A7 |
| R2（回答編集 S4） | 200 | 暗号仕様 §8.5 の照合（失敗は E-A5b） |
| | 404 | E-A5b |
| | 通信エラー・5xx | E-A5a |
| M1（管理画面 S6・S7、`KeyRestoreForm` の照合） | 200 | 照合 → S6 / S7 |
| | 401 `auth_invalid` | **E-M3**（`masterSeed` から導出した `scheduleId` は URL と一致済みのため、サーバー上の公開鍵の差し替え・改ざんの疑い。暗号仕様 §10）。`KeyRestoreForm` でも E-M3 |
| | 401 `auth_expired` | 1 回だけ再署名（暗号仕様 §9.4）。再び `auth_expired` なら E-M5 |
| | 401 `auth_required` | E-M5（実装誤り。開発時のログで検出する） |
| | 404 | E-M4（`KeyRestoreForm` では E-M4 に切り替える） |
| | 通信エラー・5xx | E-M5（`KeyRestoreForm` ではインラインの通信エラー） |
| R1・R2（保留の結果確認） | | UI 仕様 §3.4 の「結果を確認」の表 |

**書き込み（W1・W2。保留あり）**

| 応答 | UI | 保留 |
|---|---|---|
| 201 | 確定保存（§7.12）→ S2 / S5 | §7.12 の条件で消す |
| 409 `already_exists` | R1 / R2 で結果を確認（UI 仕様 §3.4） | 残す |
| 401 `auth_expired` | 1 回だけ再署名して再送。再び失敗なら通信エラーと同じ | 残す |
| 403 `turnstile_failed` | Turnstile をリセットし、UI 仕様 §4.8 の Turnstile の文言 | 残す |
| 503・5xx・通信エラー・応答なし | 「送信結果を確認できませんでした」（UI 仕様 §3.4） | 残す |
| 400・401 `auth_invalid`・401 `auth_required`・413・415 | 送信エラー（UI 仕様 §4.8「その他のサーバーエラー」） | `outcomeUnknown === false` なら**消す**（この送信が登録されていないことが確定）。`true` なら**消さない**（下記） |
| W2 の 409 `form_version_mismatch` | UI 仕様 §4.4 | `false` なら消す。`true` なら消さない（下記） |
| W2 の 409 `response_limit_reached` | 送信エラー「回答数の上限」（UI 仕様 §4.8）。送信ボタンは無効にし、[同じ内容で再送信] は出さない | `false` なら消す。`true` なら消さない（下記の 3b） |
| W2 の 404（日程が存在しない） | E-A6 | **`outcomeUnknown` にかかわらず消す**（下記の例外。UI 仕様 §3.4 の「保留を消してよい場合 3」、D-4） |

**応答不明を経由した保留（`outcomeUnknown === true`）の扱い**: 上の「消す」の行は、*その送信* が登録されなかったことを示すだけで、それ以前の応答不明の送信が DB に登録済みかどうかは分からない。特に、パイプラインの手順 1〜8（API 仕様 §4.0）で失敗する 400・401・413・415・403 などは DB に到達していない。そのため `outcomeUnknown === true` の保留は、どの応答を受けても自動では消さず、次のとおり扱う。

1. 上の「消す」に当たる応答を受けたら、送信エラーを表示する前に、R1 / R2 で結果を確認する（UI 仕様 §3.4 の「結果を確認」）。W2 では R2 が 404 なら続けて R1 を取得し、日程が存在するかを確かめる。
2. 登録済みで、保留中の鍵で照合・検証・復号できた → 成功として §7.12 の確定保存へ。
3. 未登録（W1 は R1 が 404、W2 は R2 が 404 かつ R1 が 200）→ 保留を残したまま、UI 仕様 §3.4「応答不明を経由した再送のエラー」を表示する。
   - a. 通常: 送信エラーの文言、[同じ内容で再送信]、[破棄して最初から入力する]（確認ダイアログ付き）。
   - b. W2 の `response_limit_reached`: 回答数の上限の文言と [破棄して最初から入力する] だけを出し、**[同じ内容で再送信] は出さない**（送信ボタンは無効。再送しても上限で拒否されるため）。
   - c. W2 の `form_version_mismatch`: バナーの代わりに、同じ `responseSeed` のまま UI 仕様 §4.4 の引き継ぎを行い、新しい版で暗号化し直した `requestBody` で保留を上書きする（`outcomeUnknown` は `true` のまま）。
4. 確認の GET 自体が通信エラー・5xx → UI 仕様 §3.4 の「確認できない間の表示」（保留は残す）。

保留を消すのは、2 の確定保存（§7.12 の 1）、利用者の明示的な破棄（§7.12 の 3）、および次の例外だけである。

**例外（日程そのものが存在しない。D-4）**: W2 の応答が 404 `not_found`（日程なし）だったとき、または結果の確認で R1 が 404 だったときは、**`outcomeUnknown` にかかわらず保留を消し、E-A6 を表示する。** 日程を削除すると回答も外部キーの `ON DELETE CASCADE` で同時に消える（API 仕様 §6.5）ため、先の応答不明の送信が登録済みだったとしても、保留中の鍵で取り戻せるものはなく、再送しても 404 が続くだけだからである。W1 の結果確認で R1 が 404 の場合は「未登録」（上の 3）であり、この例外には当たらない（W1 の R1 は作成しようとしている日程そのものを指すため）。

**書き込み（W3〜W5。既存の鍵）**

| API | 応答 | UI |
|---|---|---|
| W3（回答の更新） | 200 | S5（「回答を更新しました」） |
| | 401 `auth_invalid` または 404 | R1 を取り直して分岐する（UI 仕様 §4.8 の E-A8）: R1 が通信エラー・5xx → 一時的な送信エラー（通信エラーの文言、入力は残し再試行できる）／R1 が 404 → E-A6／R1 が 200 → 暗号仕様 §7.5 で照合・検証・復号（失敗は E-A3 / E-A4 / E-A2）し、成功したら E-A8。E-A8 の [別の回答として新しく回答する] は、`sa:response:<id>`・`sa:answered:<id>` を消し、入力中の名前と回答を、取得した最新版のフォームへ候補の値で引き継いで（UI 仕様 §4.4 と同じ対応付け）S3 を開く。送信は新しい `responseSeed` による W2 になる |
| | 409 `form_version_mismatch` | 「その他のサーバーエラー」の文言を出し、再読み込みを促す（正常な運用では起きない。D-9） |
| | 401 `auth_expired` / 403 / 通信エラー・5xx | 再署名 / Turnstile の文言 / 通信エラーの文言（入力は残す。UI 仕様 §4.8） |
| W4（日程の編集保存） | 200 | 成功トースト |
| | 409 `schedule_locked` | UI 仕様 §4.6（S7 に切替） |
| | 409 `form_version_mismatch` | UI 仕様 §4.6（D-3、`S6-ManageEdit.dc.html`・`Dialogs.dc.html` D5）: 入力を破棄せず `<fieldset disabled>` で固定し、別画面競合の警告バナーと [最新の内容を読み込む]（確認ダイアログ後に M1 を再取得して S6 / S7 へ切替）を出す |
| | 404 | E-M4 |
| | 401 `auth_invalid` | E-M3 |
| | 通信エラー・5xx・応答なし | UI 仕様 §4.6（D-9、`S6-ManageEdit.dc.html`・`Dialogs.dc.html` D5）: 入力と通常の保存ボタンを `<fieldset disabled>` で固定し、応答確認不可の警告バナー（Turnstile・[同じ内容でもう一度保存]・[最新の内容を読み込む]）を出す。**再送時は作成済みの封筒をそのまま送る**（暗号仕様 §5.3）。保存済みならサーバーが 200 を返す（API 仕様 §6.3） |
| W5（日程の削除） | 200 | UI 仕様 §3.2 の関連キーを消して `/` へ |
| | 404 | 200 と同じ扱い（応答喪失後の再送で、すでに削除されている） |
| | 401 `auth_invalid` | E-M3 |
| | 403 / 通信エラー・5xx | ダイアログ内の Banner（UI 仕様 §5.10） |

### 7.12 W1・W2 の確定保存と保留の消去

暗号仕様 §12.3 のとおり。**201 を受けても、確定保存が終わるまで保留を消さない。**

**保留のデータ**: `sa:pending-create` は `{ masterSeed, formKey, scheduleId, requestBody, outcomeUnknown }`、`sa:pending-answer:<id>` は `{ responseSeed, responseId, requestBody, outcomeUnknown }`（UI 仕様 §3.2 の値に `outcomeUnknown: boolean` を加える）。回答の保留には、再読み込み後も候補の値で回答を引き継げるよう、回答時点で照合済みだった暗号化日程レコード `sourceSchedule` も保持する。復元時に署名を再確認し、平文はメモリにだけ展開する。`outcomeUnknown` は保存時に `false` とし、次のどちらかで `true` にして保存し直す。**一度 `true` にしたら `false` に戻さない。**

- 送信が通信エラー・応答なし・タイムアウト・5xx・503 で終わった（DB に到達したかどうか分からない）。
- ページの読み込み時に、`sessionStorage` に保留が残っていた（前のページが送信の結果を受け取らずに閉じられた可能性がある）。

保留を消してよいのは次のいずれかのときだけとする（UI 仕様 §3.4 の「保留を消してよい場合」を、確定保存の失敗と応答不明を含めて言い直したもの）。

1. 登録済み（201、または結果の確認で照合済み）で、かつ次のどちらかを満たす:
   - (a) 確定キーの `sessionStorage` への書き込みがすべて成功した。
   - (b) 書き込みに失敗したが、鍵はメモリの保管庫にあり、利用者が完了画面で鍵付き URL を保存したことを確認した（「このURLを保存しました」）。
2. `outcomeUnknown === false` の保留で、登録されていないことが確定する応答を受けた（§7.11 の「消す」の行）。`outcomeUnknown === true` の保留はこの条件で消さない（§7.11 の「応答不明を経由した保留」）。
3. 利用者が確認ダイアログを経て「破棄」を選んだ。
4. W2 で日程そのものが存在しないと分かった（W2 の 404、または結果確認の R1 が 404）。`outcomeUnknown` にかかわらず消し、E-A6 を表示する（§7.11 の例外、D-4）。

1 の (a)・(b) を満たすまでは、完了画面に鍵付き URL の `KeyUrlCard` と保存確認を出し、保留を残す。画面表示は UI 仕様 §3.4「登録後に確定保存できないとき」および `docs/designs/claude-design/project/Completion-D8.dc.html`（D-8）。

---

## 8. 受入条件チェックリスト

### 8.1 UI 仕様・デザインとの整合

- [ ] **読める人（UI 仕様 §1.2）**: 回答の `responseKey` は回答者のシードと主催者の X-Wing 鍵ラップでしか得られず、回答編集用 URL で読み書きできるのはその 1 件だけ（暗号仕様 §1.4）。別の回答者のシードで他人の回答を復号できない（Layer 1）。
- [ ] **鍵の扱い（UI 仕様 §5.2）**: X-Wing で共有秘密を確立し、HKDF で導出したラップ鍵で回答ごとの AES-256-GCM 鍵を包む（暗号仕様 §8.3）。UI 仕様 §5.2 の「技術的な詳細」と一致。
- [ ] **確認できる範囲（UI 仕様 §1.2）**: 鮮度・完全性・本人性の対策は加えていない（暗号仕様 §1.3）。
- [ ] **クライアント指定 ID（UI 仕様 §3.4）**: W1・W2 はクライアントが導出した ID と、その鍵によるリクエスト署名で登録し、同じ ID は 409 `already_exists`。R1・R2 は Turnstile なしで呼べる（Layer 2、E6・E7）。
- [ ] **原子的な競合判定と版（UI 仕様 §4.4・§4.6）**: §7.1〜§7.4。同時実行テストで片方だけが成功する（Layer 2）。E4・E5。
- [ ] **鍵の確定保存（UI 仕様 §3.2・§3.4）**: §7.6・§7.12。照合に失敗した候補鍵が保存されず、既存の鍵が残る（Layer 1、E11）。201 後の確定保存失敗で保留が残る（Layer 1、E9）。
- [ ] **Turnstile（UI 仕様 §5.11）**: W1〜W5 のサーバー検証（Layer 1・2、E16）。
- [ ] **確認できない回答の内訳（UI 仕様 §4.7）**: `identity` / `signature` / `decrypt` / `schema`（`format` を含む）を区別して数える（Layer 1、E13）。
- [ ] **回答者名（UI 仕様 §4.9）**: `packages/shared` の 1 つの関数を入力検証とスキーマ検証の両方で使う（Layer 1、`NameField` の Story）。
- [ ] **アイコン（UI 仕様 §2）**: `lucide-react` を採用（§7.10）。

### 8.2 引き継ぎ事項・レビュー指摘

- [ ] `formVersion` は整数で、AAD・署名・DB・API で同じ値を使う。
- [ ] 409 がコードで区別され、クライアントのフローがコードで分岐する（§7.11）。
- [ ] W2 の再送で `already_exists` が `form_version_mismatch` より先に返る。
- [ ] W4 は回答 0 件かつ期待した版のときだけ成功し、W2 は版一致・件数上限内のときだけ成功する（条件付きの書き込み文）。書き込みと判別 SELECT は同じ `db.batch` で実行する。W4 の同一封筒の判定は全体一致。DB の例外は 500 になる。
- [ ] 保留は `outcomeUnknown` を持ち、`true` の間はどの応答でも自動で消さない（§7.11・§7.12、E21）。ただし日程そのものが存在しない（W2 の 404、結果確認の R1 が 404）ときは `outcomeUnknown` にかかわらず消して E-A6 を表示する（D-4）。
- [ ] W2 の `response_limit_reached` では [同じ内容で再送信] を出さない。W3 の 401 / 404 は R1 を取り直して E-A8 / E-A6 / 一時エラーに分岐する（§7.11）。
- [ ] Turnstile の `hostname` を許可リストで照合する（API 仕様 §8）。
- [ ] W1〜W5・M1 のすべてでリクエスト署名を検証し、処理順が API 仕様 §4.0 と暗号仕様 §9.3 で同一。
- [ ] 検証失敗のステージがコード上で判別できる（`Verified<T>`）。
- [ ] 候補鍵は照合に成功してから保存する。`KeyUrlCard` はメモリの保管庫（または未登録の保留）から URL を組み立てる。
- [ ] 名前は NFC 正規化後のコードポイント数で数え、`maxlength` 属性を使わない。
- [ ] セル数の上限は 2,976、回答件数の上限は 200 で、全仕様書と定数が一致する。

### 8.3 テスト

- [ ] Layer 1: §4.2 の表のすべて（共通パッケージ、`apps/worker` 固有、`apps/web` 固有）。
- [ ] Layer 2: API 仕様 §10 のすべて。
- [ ] Layer 3: §4.4 の表のコンポーネントすべてに Story があり、`play` と a11y 検査が通る。
- [ ] Layer 4: §4.5 の E1〜E21 が通る。
- [ ] 各テストの名前に根拠の仕様書の節番号が入っている（§4.6）。

### 8.4 暗号・セキュリティ

- [ ] DB のどの列にも平文（タイトル・日付・時間帯・名前・回答）が入っていない（ステップ 4 の目視確認、Layer 2 で保存行に既知の平文文字列が含まれないこと、E1）。
- [ ] ハイブリッド署名は両方の検証に合格したときだけ valid（片側だけ正しい署名のテスト）。
- [ ] リクエスト署名はタイムスタンプ（±300 秒、境界を含む）・メソッド・正規パス・ボディハッシュ（Turnstile トークンを含む）を覆う。
- [ ] 秘密値が DOM 属性・`window`・`console`・`document.title`・Turnstile の入力に現れない（コードレビューと `KeyUrlCard` の Story で確認。`document.title` は固定文言）。
- [ ] 静的アセットに CSP などのヘッダーが付く（API 仕様 §2.3、E20）。
- [ ] `packages/crypto`・`packages/shared` に Node 固有 API がない（ESLint）。

### 8.5 全体

- [ ] ルートで `pnpm typecheck`・`pnpm lint`・`pnpm test`・`pnpm check:terms`・`pnpm test:e2e`・`pnpm build-storybook` が通る。
- [ ] 素の `pnpm dev` でローカル開発環境が起動し、Cloudflare の公式テストキーで W1〜W5 が通る。
- [ ] GitHub Actions の 4 ジョブ（`verify`・`storybook`・`e2e`・`security`）がグリーン。
- [ ] 初回デプロイ後の実環境計測（§11）を行い、結果を `docs/research/` に記録した。
- [ ] `README.md` が §9 の範囲を満たす。
- [ ] `docs/specs/` と実装が一致している（API・エラーコード・スキーマ・定数を変えたら同じ作業で仕様書を直す）。

---

## 9. `README.md` の作成範囲

ステップ 8 で作成する（ステップ 0 では見出しと開発コマンドだけを置く）。

1. **概要とコンセプト**: セミオネスト（honest-but-curious）なサーバーを前提とした E2EE の日程調整サービスであること。サーバーに保存されるデータはすべてブラウザ内で暗号化されること。
2. **信頼境界と保護の範囲**: 暗号仕様 §1.2・§1.3・§9.5 の要約（守るもの・検知するもの・守らないもの・確かめられないもの、W2 の日程ごとの参加トークン照合）。保護範囲を超える言い回しは使わない（禁止語チェックの対象）。
3. **暗号方式の要約**: X-Wing、ML-DSA-65 + Ed25519、AES-256-GCM、HKDF-SHA256、リクエスト署名。詳細は `docs/specs/crypto-spec.md` へのリンク。
4. **URL と鍵**: 管理用 URL・回答用 URL・回答編集用 URL の `#` 以降に鍵が入ること、なくすと復元できないこと。
5. **リポジトリ構成**: §2 の要約。
6. **開発環境**: Node・pnpm の版、`pnpm install`、`pnpm exec playwright install chromium`、`pnpm dev`（§5.2。公式テストキーの利用と既存の `.dev.vars` の更新方法）、`pnpm storybook`。
7. **テストと検証コマンド**: 4 層のテスト構成（§4.1）と、`pnpm typecheck`・`pnpm lint`・`pnpm test`・`pnpm test:unit`・`pnpm test:integration`・`pnpm test:ui`・`pnpm test:e2e`・`pnpm build-storybook`・`pnpm check:terms`。
8. **デプロイ**: D1 の作成、`TURNSTILE_SECRET_KEY` の登録（`wrangler secret put`）、`VITE_TURNSTILE_SITE_KEY` のビルド時設定、Workers Builds の設定（本番ブランチ `master`、ビルドコマンド `pnpm install --frozen-lockfile && pnpm build`、デプロイコマンドは「リモートのマイグレーション適用 → `wrangler deploy`」）、API トークンに D1 の編集権限が必要なこと。マイグレーションはローカルで生成・レビューしてコミットし、ビルド中に生成しないこと。Workers のプラン（§11 の計測結果）。
9. **ドキュメント**: `docs/specs/`（仕様書）と `docs/designs/claude-design/`（Claude Design キャンバス）の案内。

---

## 10. デザイン確定事項（UI 仕様・Claude Design キャンバスへの反映履歴）

`docs/specs/ui-spec.md` および `docs/designs/claude-design/` との整合確認事項（D-1〜D-9）はすべて確定し、反映済みである。

| # | 内容 | 確定した扱い | 反映先 |
|---|---|---|---|
| D-1 | `KeyUrlCard` の鍵の参照先 | メモリの鍵保管庫から組み立てる（§7.7） | 反映済み（UI 仕様 §5.3、`docs/designs/claude-design/README.md`） |
| D-2 | 「一部の回答を取得できない（通信エラー）」バナー | M1 は全回答（最大 200 件）を 1 回で返すため、この状態は起きない。取得失敗は E-M5。バナーは作らない | 反映済み（UI 仕様 §3.1・§4.7） |
| D-3 | W4 の 409 `form_version_mismatch`（別タブ・端末で先に保存された場合） | 入力内容を破棄せず `<fieldset disabled>` で固定し、別画面競合の警告バナーと [最新の内容を読み込む]（D5 確認ダイアログ後に M1 を再取得）を出す（§7.11） | 反映済み（UI 仕様 §4.6、`S6-ManageEdit.dc.html`・`Dialogs.dc.html` D5） |
| D-4 | W2 の 404（回答の送信中に日程が削除された） | `outcomeUnknown` にかかわらず保留を消し、E-A6 を表示する。結果確認で R1 が 404 の場合も同じ（§7.11 の例外、§7.12 の 4） | 反映済み（UI 仕様 §3.4「保留を消してよい場合 3」、`docs/designs/claude-design/README.md`） |
| D-5 | アイコン一覧への `link` 追加 | `link` を含めた 13 種を使う（§7.10） | 反映済み（UI 仕様 §2） |
| D-6 | 鍵の参照先と `#` の保持条件 | 実行時はメモリの保管庫を参照し、`#` を残すのは一時的な失敗と、照合成功後に `sessionStorage` に保存できなかったときだけ（§7.7） | 反映済み（UI 仕様 §3.2、`docs/designs/claude-design/README.md`） |
| D-7 | 未登録シードの URL を扱う `KeyUrlCard` | `KeyUrlCard` は `buildUrl: () => string` だけを受け取り、鍵の出どころを区別しない。伏せ字・コピー・表示・自動で隠す動作は共通で、保留時は「送信前」タグと注記を出す（§2.2） | 反映済み（UI 仕様 §5.3、`S1-States.dc.html`・`S3-States.dc.html`・`docs/designs/claude-design/README.md`） |
| D-8 | 201 後の確定保存の失敗 | 保留を消さず、完了画面に警告バナー・`KeyUrlCard`・「このURLを保存しました」を出し、確認後に保留を消す（§7.12、暗号仕様 §12.3） | 反映済み（UI 仕様 §3.4、`Completion-D8.dc.html`） |
| D-9 | HTTP 応答の UI 対応の未定義部分 | M1 の 401 `auth_invalid` は E-M3。W3 の 401 `auth_invalid`・404 は R1 を取り直して E-A8 / E-A6 / 一時エラー（§7.11）。W2 の `response_limit_reached` は上限到達の文言で送信を無効にし、`outcomeUnknown === true` でも [同じ内容で再送信] を出さず [破棄] だけにする。応答不明を経由した再送のエラーは UI 仕様 §3.4 のバナー。W4 の応答喪失後は `<fieldset disabled>` と警告バナー（Turnstile・[同じ内容でもう一度保存]・[最新の内容を読み込む]）を出す（W3 の 409 は正常運用では起きないため §7.11 の扱い） | 反映済み（UI 仕様 §3.4・§4.6・§4.8、`S3-States.dc.html`・`S6-ManageEdit.dc.html`・`Dialogs.dc.html` D5） |

---

## 11. リスクと対応

| リスク | 対応 |
|---|---|
| Workers の CPU 時間（無料プランは 1 リクエスト 10ms） | サーバーの署名検証は 1 リクエストあたりリクエスト署名 1 回だけ（ML-DSA-65 約 3ms + Ed25519 約 1.5ms、Node での計測）。封筒署名はサーバーで検証しない（API 仕様 §4.4）。ステップ 3 で `wrangler dev` 上の CPU 時間を確認する |
| Workers のメモリ（128 MB）と M1 の応答サイズ | 1 日程あたり 200 件の上限で、M1 の応答は最大約 2.9 MB（API 仕様 §7） |
| **実環境での計測（初回デプロイ後に必ず行う）** | Cloudflare Workers の実環境で、`wrangler tail` と Workers Observability の CPU 時間・壁時計時間・メモリを計測する。対象: (1) M1（回答 200 件、各回答が最大サイズ）、(2) W2・W3（最大ボディ 96 KiB 近く）、(3) 署名が不正なリクエスト（手順 7 で失敗するもの。ML-DSA の検証が最後まで走るよう、Ed25519 部分だけ正しい署名を使う）、(4) W1・W4・W5 の通常サイズ。結果を `docs/research/workers-measurement.md` に記録し、無料プランの上限を超える場合は README に有料プランを前提と書く。上限を超えて対策が必要な場合は、回答件数の上限やボディ上限の見直しを仕様書の変更として計画し直す |
| noble のメジャー更新で API や出力が変わる | ラッパー（`primitives/`）に閉じ込め、X-Wing の KAT（draft-10）と固定ベクトルのテストで検出する。版は完全一致で固定 |
| D1 が外部キーを強制しない設定になる | 外部キー違反が例外になることを確かめるテストを置く（API 仕様 §10）。W2・W4 の書き込み文は外部キーに頼らず単独で正しい |
| 無効な回答による編集ロック・回答スパム | Turnstile、回答件数の上限、クライアント側の除外で抑える。ロックの解消は日程の作り直し（暗号仕様 §9.5） |
| 管理画面で回答が多いと検証に時間がかかる | 1 件ずつ `await` を挟む。読込状態（UI 仕様 §4.1）を表示する。必要になったら Web Worker を検討する |
| E2E が不安定になる（タイミング依存） | Playwright の自動待機とロールによる要素特定を使い、固定の待ち時間を書かない。失敗時の trace を CI で保存する。競合シナリオ（E4・E5）は操作の順序を明示的に制御する（相手側の送信完了を待ってから送信する） |
| サーバーによる古い版の返却（鮮度） | 範囲外（暗号仕様 §1.3）。UI も約束しない |
| アドバイザリやパッケージ情報から Claude Code に指示が紛れ込む | Claude の認証情報は `remediate` で使い、同ジョブに渡す GitHub トークンの権限は読み取りに限定する。編集対象を依存マニフェストに限定し、`Write`、`WebFetch`、`WebSearch` を禁止する（§5.6）。pnpm の更新コマンドはスクリプトと pnpm フックを無効にしてロックファイルを更新する。認証情報とネットワークへのアクセスは Claude Code の実行環境に依存する。差分の検査とライセンス生成を行う別ジョブには Claude の認証情報を渡さない |
| 待機期間の例外によって未承認の版が導入される | `check` が全アドバイザリに照らして候補を選び、`stage` がレポートの SHA-256、厳密な例外指定、ロックファイルでの実使用、`snapshots` での起点からの到達性、ID と満了日のコメントを照合する。確定した未解消のアドバイザリが残る候補の公開は保留する（`blocked`）。`publish` は構造検査と CI に合格した変更だけを PR にし、受理済みの新規例外を本文に記載する（§5.6） |
| `GITHUB_TOKEN` で作った PR のイベントでは CI が起動しない | PR のブランチで CI を手動起動する。PR イベントを必須とする場合は専用トークンを設定する |
| レジストリへの監査問い合わせの一時失敗 | 待ち時間を延ばしながら最大 3 回再試行し、照会エラーとアドバイザリ検出を区別する |
