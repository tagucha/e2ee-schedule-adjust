# 日程調整（E2EE Schedule Adjust）

**セミオネスト（honest-but-curious）なサーバーを前提とした E2EE（エンドツーエンド暗号化）の日程調整サービス**です。

タイトル・候補日時・設定・回答者名・出欠（○/△/×）のすべてをブラウザ内で暗号化してから送信し、サーバーおよびデータベース（D1）には暗号文と公開情報のみを保存します。アカウント登録やログインは不要で、URL の `#` 以降（フラグメント）に鍵を含めることで閲覧・編集権限を管理します。

---

## 信頼境界と保護の範囲

本サービスは、サーバー運営者が定められた処理を実行しつつも保存データの中身を知ろうとする可能性がある前提（セミオネストモデル）に立っています。

| 区分 | 内容 |
|---|---|
| **守るもの（機密性）** | サーバー運営者や DB の閲覧者が、タイトル・候補日時・設定・回答者名・出欠を読めないこと（鍵は URL の `#` 以降にのみ置き、サーバーへ送信しません）。 |
| **検知するもの（真正性、主催者だけモード）** | サーバー上の日程データ・回答データの差し替えや公開鍵のすり替え・改ざん（Self-Certifying ID と耐量子ハイブリッド署名の検証により検知します。日程データに異常がある場合は表示を中止し、回答データの改ざん・破損は回答単位で除外するため、他の正常な回答は引き続き閲覧できます）。 |
| **サーバー側の認可（主催者だけモード）** | 日程の作成・管理一覧の取得・編集・削除は主催者のみ、回答の登録には参加トークンと回答者の署名、更新には登録済みの回答者の署名が必要です。 |
| **信頼境界（前提）** | Cloudflare プラットフォーム（Workers・Static Assets・D1）、配信されるフロントエンド JS、同一文書で読み込む Cloudflare Turnstile ウィジェット（`challenges.cloudflare.com`）は信頼境界の内側とします。 |
| **守らないもの（対象外）** | 配信されるフロントエンド JS や Turnstile JS 自体の改ざん、利用者の端末・ブラウザの侵害、URL（鍵）自体の漏洩。 |
| **確かめられないこと（対象外）** | 表示している日程が最新版であること（鮮度）、回答に欠落がないこと（完全性）、署名者が現実世界の誰であるか（本人性）。サーバーが古い版を返したり一部の回答を返さなかったりする挙動は検知できません。 |

新規回答には、各モードの参加者向け URL の鍵から導出する参加トークンが必要です。共有結果モードの結果取得にも参加トークンを使い、更新・削除には用途ごとに導出した別のトークンを使います。

### 結果の公開範囲

- **主催者だけ**（初期設定）。管理用URLの保有者が全回答を集計できます。参加者は回答用URLから回答し、自分の回答編集用URLで回答を確認・更新できます。このモードは耐量子ハイブリッド署名を使います。
- **URLを知る全員**。共有用URLの保有者が日程と全回答を閲覧し、新規回答を送信できます。作成後の日程は編集できません。更新は回答ごとの回答編集用URL、削除は作成時の削除用URLで行います。AES-256-GCM と HKDF-SHA256 を使い、日程 ID と暗号文の対応を確認します。回答者の本人性、URLを知る人とサーバーが組んだ回答の書き換えは確認の対象外です。

### URL と鍵の扱い

鍵は URL の `#` 以降に含まれ、サーバーへは送信されません。**同じタブを開いている間は画面から再コピーできますが、タブを閉じて URL を失った場合はサーバー側から復旧（再発行・復元）できません。**

| URL | パス・フラグメント | できること |
|---|---|---|
| **管理用 URL** | `/:scheduleId/edit#<masterSeed>` | 管理用 URL の保有者が、日程の編集（回答 0 件時）・削除、全回答の閲覧と集計を行えます。 |
| **回答用 URL** | `/:scheduleId/answer#<formKey>` | 回答用 URL の保有者が、タイトル・候補日時の閲覧と新規回答の送信を行えます。 |
| **回答編集用 URL** | `/:scheduleId/answer#<formKey>.<responseSeed>` | 回答編集用 URL の保有者が、その回答 1 件のみを再閲覧・更新できます（他の回答は読めません）。 |
| **共有用URL** | `/:scheduleId/shared#<shareKey>` | 日程・全回答の閲覧、集計、新規回答。 |
| **回答編集用URL（共有結果）** | `/:scheduleId/shared#<shareKey>.<editSeed>` | 共有用URLの権限に加えて、その回答 1 件の更新。 |
| **削除用URL** | `/:scheduleId/shared-admin#<adminSeed>` | 共有用URLの権限に加えて、日程とすべての回答の削除。 |

---

## 主な機能

- **3 つの日程モード**: 日付×時間帯 / 曜日×時間帯 / 終日（カレンダー形式）
- **柔軟な候補設定**: 個別セルの無効マス指定、グリッドの行・列の軸入替
- **回答機能**: セル単位の ○/△/× 入力、行・列・全体への一括回答、回答編集用 URL による回答の修正
- **集計・閲覧（管理画面）**: 5 段階のヒートマップ集計、回答者フィルター、セルごとの回答者内訳の詳細表示、検証に失敗した回答の自動除外と内訳表示
- **編集ロックと競合制御**: 回答が 1 件以上登録されると日程の編集をロック（原子的な競合制御）、日程更新中に回答した場合は候補の対応付けによる回答引き継ぎ
- **アカウントレス鍵管理**: URL フラグメントによる鍵受け渡し、タブ内の `sessionStorage` 保持、送信中の通信断に備えた保留状態と結果確認

---

## 暗号・アーキテクチャ構成

### 主催者だけモードの暗号方式（プロトコル: `e2ee-schedule-adjust/v2`）

ブラウザと Workers の両方で同じ Pure TypeScript 実装（`packages/crypto`、Node.js 非依存）を使用し、暗号プリミティブは Web Crypto API および `@noble/post-quantum`・`@noble/curves`・`@noble/hashes`・`@scure/base` に委ねています。

- **ハイブリッド KEM**: X-Wing（ML-KEM-768 + X25519 + SHA3-256 Combiner）— X-Wing で確立した共有秘密から導出した鍵で、回答ごとの AES-256-GCM 鍵（`responseKey`）をラップ
- **ハイブリッド署名**: ML-DSA-65 + Ed25519 Composite — フォーム封筒・回答封筒・HTTP リクエストのすべてに適用し、双方の検証が通った場合のみ有効と判定
- **対称暗号・鍵導出**: AES-256-GCM（96-bit IV・128-bit タグ・AAD 付き）、HKDF-SHA256
- **Self-Certifying ID**: 主催者・回答者の公開鍵群の SHA-256 ハッシュ（Base64url 43 文字）を `scheduleId` / `responseId` とし、公開鍵のすり替えを検知
- **リクエスト署名**: 書き込み API（W1〜W5）および管理取得 API（M1）で、タイムスタンプ（±300 秒）・メソッド・正規パス・ボディハッシュに対するハイブリッド署名をサーバー側で検証

### 技術スタック・リポジトリ構成

- **フロントエンド**: React 19 + Vite + TypeScript + Tailwind CSS v4（`apps/web`）
- **バックエンド / DB**: Cloudflare Workers（Hono）+ Cloudflare D1（Drizzle ORM）+ Cloudflare Turnstile（`apps/worker`）

```text
/
├─ apps/
│  ├─ web/                  React + Vite クライアント UI・Storybook
│  └─ worker/               Cloudflare Workers API・D1 スキーマ・マイグレーション
├─ packages/
│  ├─ shared/               ドメイン型・平文/API スキーマ（zod）・グリッド計算・定数
│  └─ crypto/               鍵導出・Self-Certifying ID・封筒暗号化/検証・リクエスト署名
├─ e2e/                     Playwright によるフルスタック E2E テスト
├─ scripts/                 禁止語チェック（check-terms.mjs）などの補助スクリプト
└─ docs/                    仕様書（specs/）・デザインキャンバス（designs/claude-design/）・調査記録（research/）
```

### 仕様書・ドキュメント

- [暗号仕様書](docs/specs/crypto-spec.md) — 脅威モデル、暗号プリミティブ、鍵導出、封筒形式、リクエスト署名、検証手順
- [API・DB 仕様書](docs/specs/api-and-db-spec.md) — エンドポイント、処理パイプライン、エラーコード、D1 スキーマ、原子的な競合制御、Turnstile、セキュリティヘッダー
- [実装計画書](docs/specs/implementation-plan.md) — リポジトリ構成、依存パッケージ、4 層テスト戦略、UI 状態対応、運用リスク
- [UI 仕様書](docs/specs/ui-spec.md) — 画面構成と状態遷移、鍵と保留、エラー状態、コンポーネントの挙動、文言の指針、アクセシビリティ
- [Claude Design キャンバス](docs/designs/claude-design/README.md) — ビジュアルデザイン（デザイントークン、レイアウト、各画面・ダイアログ・モバイルのアートボード一式）

---

## ローカル開発

### 前提条件

- **Node.js**: 24.x（`.nvmrc` を参照）
- **pnpm**: `package.json` の `packageManager` に記載のバージョン（`pnpm@12.23.0`、Corepack 利用可）

### セットアップと起動

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

`pnpm dev` は `predev` として以下を自動実行した後、2 つのプロセスを並行起動します。

1. `apps/worker/.dev.vars` が未作成の場合、`apps/worker/.dev.vars.example` からコピー
2. `apps/web` の静的アセットをビルド（`pnpm build`）
3. ローカル D1 に未適用のマイグレーションを適用（`pnpm --filter @sa/worker db:migrate:local`）
4. `wrangler dev`（`127.0.0.1:8787`）、Vite 開発サーバー（`http://localhost:5173`、`/api` を `8787` へプロキシ）を同時起動

ブラウザで `http://localhost:5173` を開いて開発します。コンポーネント単体の確認には Storybook を起動できます。

```sh
pnpm storybook
```

### 別端末（スマホ等）から確認する

1. `pnpm dev` を起動します。
2. `cloudflared` をインストールした開発端末で、別のターミナルから `cloudflared tunnel --url http://localhost:5173` を実行します。
3. 表示された `https://*.trycloudflare.com` の URL を別端末で開きます。

トンネルの起動中は、URL を知っている誰もが開発サーバーにアクセスできます。確認が終わったらすぐに `cloudflared` を停止してください。`.dev.vars` に実際のシークレットを設定した状態でトンネルを起動しないでください。トンネルでは Cloudflare の公式テストキーを使います。本番の Cloudflare Turnstile、`mkcert`、Vite の `--host` を使った別端末確認はサポート対象外です。

### ローカル開発と E2E の Turnstile

ローカル開発と E2E は Cloudflare の公式テストキーでウィジェットと Siteverify に接続します。`apps/worker/.dev.vars` がすでにある場合は、`apps/worker/.dev.vars.example` を参照して `TURNSTILE_SECRET_KEY` と `TURNSTILE_ALLOWED_HOSTNAMES` を更新してください。E2E は `--env-file .dev.vars.example` で実行します。 [Cloudflare のテストキー仕様](https://developers.cloudflare.com/turnstile/troubleshooting/testing/)

---

## テスト・品質チェック

テストは責務と実行環境に応じた **4 層構成** で運用しています。Layer 3・Layer 4 では Chromium を使用するため、初回のみ `pnpm exec playwright install chromium` を実行してください。

| 層 | コマンド | 対象と実行環境 |
|---|---|---|
| **Layer 1** 純粋ユニット | `pnpm test:unit` | `packages/*`・`apps/worker` / `apps/web` の純粋ロジック（Vitest / Node） |
| **Layer 2** API 統合 | `pnpm test:integration` | `apps/worker` の HTTP パイプライン・D1・原子性・静的アセットヘッダー（Vitest + `@cloudflare/vitest-plugin`） |
| **Layer 3** UI・a11y | `pnpm test:ui` | `apps/web` コンポーネントの状態・インタラクション・axe-core 検査（Storybook + Vitest ブラウザモード） |
| **Layer 4** フルスタック E2E | `pnpm test:e2e` | ブラウザ ↔ `wrangler dev` ↔ ローカル D1 ↔ Cloudflare Turnstile（公式テストキー）の画面遷移・異常系（Playwright） |

### 主な検証コマンド

```sh
# 静的チェック・禁止語チェック
pnpm typecheck          # 全ワークスペースの型チェック
pnpm lint               # ESLint（Node API 禁止・UI 文字列の copy/ 集約などを含む）
pnpm check:licenses     # サードパーティのライセンス一覧の照合
pnpm check:terms        # scripts/forbidden-terms.json に基づく表記揺れ・保護範囲チェック

# テスト・ビルド
pnpm test               # pnpm build + Layer 1〜3 を一括実行
pnpm test:unit          # Layer 1（純粋ユニットテスト）
pnpm test:integration   # Layer 2（Worker + D1 API 統合テスト）
pnpm test:ui            # Layer 3（Storybook UI + a11y テスト）
pnpm build-storybook    # Storybook の静的ビルド確認
pnpm test:e2e           # pnpm build + Layer 4（Playwright E2E）を実行
```

---

## CI と依存関係の自動メンテナンス

CI は通常のテスト、Storybook のビルド、E2E、依存関係の監査を実行します。日次メンテナンスは毎日 09:00 JST に依存関係を調べ、候補が全 CI を通過すると依存更新 PR を作成または更新します。メジャー更新や人の判断が必要な項目は Issue に記録します。手動で再確認するには、Actions の **Daily dependency maintenance** から既定ブランチを選び **Run workflow** を実行します。

リポジトリの **Settings → Secrets and variables → Actions** で次のシークレットを設定できます。

| シークレット | 用途 |
|---|---|
| `ANTHROPIC_API_KEY` | Claude の自動修正に使用する API キー。従量課金での運用向けです |
| `CLAUDE_CODE_OAUTH_TOKEN` | `claude setup-token` で発行する代替トークン。自動修正には API キーかこのトークンのいずれかが必要です |
| `DISCORD_WEBHOOK_URL` | Discord の通知先。未設定の場合は通知を省略します |
| `DEPS_PR_TOKEN` | 任意。ブランチ保護が `pull_request` イベントでのチェックを求める場合に、公開ブランチへの push と PR の作成・更新に使える GitHub App トークンまたは PAT を設定します |

**Settings → Actions → General → Workflow permissions** で既定権限を読み取りにし、**Allow GitHub Actions to create and approve pull requests** を有効にします。既定ブランチの保護ルールで `verify`、`storybook`、`e2e`、`security` を必須にします。

自動修正は読み取り専用の GitHub トークンを使います。Claude 向けの認証には上表のシークレットを使うため、Claude GitHub App の導入や `id-token: write` の付与は不要です。既定の `GITHUB_TOKEN` で作成した PR では、公開ジョブが PR ブランチの CI を明示的に起動します。

---

## Cloudflare Workers + D1 へのデプロイ・運用注意事項

### 1. D1 データベースの作成とマイグレーション

v2 では初期マイグレーション `0000` を再生成しています。v2 に切り替える際は、旧版のデータが消えることを確認したうえで、新規 D1 を使用するか既存 D1 を初期化してください。

1. Cloudflare 上で D1 データベースを作成し、`apps/worker/wrangler.jsonc` の `d1_databases[].database_id` を本番の ID に設定します。
2. マイグレーション SQL はローカルで `pnpm --filter @sa/worker db:generate` により生成・レビューしてリポジトリにコミットします（ビルド中に自動生成しません）。
3. 本番 D1 へマイグレーションを適用します。

```sh
pnpm --filter @sa/worker exec wrangler d1 migrations apply DB --remote
```

### 2. 必須環境変数・シークレット

| 変数名 | 設定場所 | 説明 |
|---|---|---|
| `TURNSTILE_SECRET_KEY` | Worker シークレット（`wrangler secret put TURNSTILE_SECRET_KEY`） | Cloudflare Turnstile のシークレットキー。 |
| `VITE_TURNSTILE_SITE_KEY` | フロントエンドのビルド時環境変数 | Cloudflare Turnstile のサイトキー（`apps/web` のビルド時に埋め込み）。 |
| `TURNSTILE_ALLOWED_HOSTNAMES` | Worker `vars`（`apps/worker/wrangler.jsonc`） | **必須設定**。許可する本番ホスト名をカンマ区切りで列挙します（ワイルドカード不可。`workers.dev` を使う場合も `my-app.<account>.workers.dev` のようにサブドメインを含む完全なホスト名を指定します）。 |

> **重要**: `apps/worker/wrangler.jsonc` では **`TURNSTILE_ALLOWED_HOSTNAMES` のデフォルト値が空（`""`）** になっています。また、Cloudflare ダッシュボード上で設定した `vars` は `wrangler deploy` 時に `wrangler.jsonc` の値で上書きされます。空のままデプロイするとサーバー側の Turnstile ホスト名照合がすべて失敗し、書き込み API（W1〜W5）が 403 `turnstile_failed` を返すため、**本番デプロイ前に必ず `apps/worker/wrangler.jsonc` に本番ホスト名を設定してください。**

### 3. Cloudflare Workers Builds（Git 連携）

- **本番ブランチ**: `master`
- **ビルドコマンド**: `pnpm install --frozen-lockfile && pnpm build`
- **デプロイコマンド**: リモート D1 のマイグレーション適用後にデプロイを実行
  ```sh
  pnpm --filter @sa/worker exec wrangler d1 migrations apply DB --remote && pnpm --filter @sa/worker exec wrangler deploy
  ```
- **API トークン権限**: デプロイ時にリモート D1 マイグレーションを実行するため、Cloudflare API トークンには **D1 の編集権限** が必要です。

### 4. HTTPS と WAF

静的アセットには HSTS（1 年、サブドメインを含む）を付けます。Cloudflare のゾーンで Always Use HTTPS を有効にし、HTTP を HTTPS にリダイレクトしてください。

Cloudflare Free のレート制限は 1 ルールで、メソッドによる条件分岐は使えません。`/api/*` の全メソッドを IP ごとに数え、たとえば 10 秒間に 60 リクエストを超えたら 10 秒間ブロックします。WAF カスタムルールで GET・POST・PUT・PATCH・DELETE 以外の `/api/*` リクエストをブロックします。 [Cloudflare のレート制限仕様](https://developers.cloudflare.com/waf/rate-limiting-rules/)

### 5. Workers の実行リソースに関する注意

リクエスト署名の検証（ML-DSA-65 + Ed25519）および最大 200 件の回答返却（M1）では一定の CPU 時間・メモリを消費します。ローカル環境での計測結果は [docs/research/workers-measurement.md](docs/research/workers-measurement.md) に記録しています。初回本番デプロイ後は `wrangler tail` および Workers Observability で実環境の CPU 時間・メモリ使用量を計測し、無料プランの上限を超える場合は有料プラン（Workers Paid）を利用してください。

## ライセンス

本プロジェクトは MIT ライセンスです。 [LICENSE](LICENSE)

配布する依存パッケージのライセンスと告知は、依存更新時に `pnpm licenses:generate` で再生成します。CI では `pnpm check:licenses` で差分を確認します。 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)
