export const protection = "日程と回答はこのブラウザで暗号化されます。鍵はURLの「#」以降に含まれ、サーバーには送信されません。"
export const responseAccess = "回答を読めるのは主催者と、その回答の編集用URLを持つ人です。"
export const keyExchange = "回答の鍵共有には耐量子暗号を併用しています。"
export const verification = "日程の署名と公開鍵を照合し、作成者の鍵で署名された形式に合うデータだけを表示します。"
export const technicalHeading = "技術的な詳細"
export const technicalEntries = [
  ["鍵共有", "X-Wing（ML-KEM-768 + X25519）"],
  ["暗号化", "AES-256-GCM"],
  ["署名", "ML-DSA-65 + Ed25519"],
  ["照合", "日程ID と公開鍵の一致"],
  ["対象外", "最新版であること、回答の欠け、署名者が誰か"],
  ["前提", "サーバーと配信基盤（Cloudflare・Turnstile を含む）が配信ページを書き換えないこと。URLを知る人は内容を読めます。"],
] as const
