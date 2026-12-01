# 日程調整

Node.js 24 と `package.json` に記載した pnpm を使用します。

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm dev
```

開発画面は `http://localhost:5173` です。`pnpm dev` は静的アセットのビルドとローカル D1 のマイグレーションを行い、Vite・Worker・Turnstile モックを起動します。

ローカル環境で実際の Turnstile を使う場合は、`apps/worker/.dev.vars` に秘密鍵・siteverify URL・許可するホスト名を設定し、`apps/web/.env.development.local` にスクリプト URL と公開サイトキーを設定します。ブラウザからの Turnstile 呼び出しは画面の実装後に確認できます。

`pnpm test` はビルドと Layer 1〜3 を実行します。`pnpm test:e2e` で Playwright、`pnpm storybook` で Storybook を起動できます。
