export const protection = "内容はブラウザ内で暗号化して送信するため、サーバーにも読めません。"
export const responseAccess = "回答を閲覧できるのは、回答者とフォームの管理用URLを知る人だけです。"
export const verification = "日程の署名と公開鍵を照合し、作成者の鍵で署名された形式に合うデータだけを表示します。"
export const technicalHeading = "技術的な詳細"
export const technicalEntries = [
  ["鍵共有", "X-Wing（ML-KEM-768 + X25519）"],
  ["暗号化", "AES-256-GCM"],
  ["署名", "ML-DSA-65 + Ed25519"],
  ["照合", "日程ID と公開鍵の一致"],
  ["対象外", "最新版であること、回答の欠け、署名者が誰か"],
  ["前提", "サーバーや配信基盤（Cloudflare・Turnstile を含む）が、配信するページ自体を改ざんしないことを前提としています。"],
] as const
