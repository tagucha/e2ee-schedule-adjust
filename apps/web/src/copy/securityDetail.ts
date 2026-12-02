export const protection = "内容はブラウザ内で暗号化して送信するため、サーバーにも読めません。"
export const responseAccess = "回答を閲覧できるのは、回答者とフォームの管理用URLを知る人だけです。"
export const verification = "日程の署名と公開鍵を照合し、作成者の鍵で署名された形式に合うデータだけを表示します。"
export const sharedAccess = "この日程と回答は、共有用URLを知る全員が閲覧できます。"
export const sharedVerification = "作成後は日程を変更できず、URLの日程IDと一致する日程だけを表示します。"
export const technicalHeading = "技術的な詳細"
export const technicalEntries = [
  ["鍵共有", "X-Wing（ML-KEM-768 + X25519）"],
  ["暗号化", "AES-256-GCM"],
  ["署名", "ML-DSA-65 + Ed25519"],
  ["照合", "日程ID と公開鍵の一致"],
  ["対象外", "最新版であること、回答の欠け、署名者が誰か"],
  ["前提", "サーバーや配信基盤（Cloudflare・Turnstile を含む）が、配信するページ自体を改ざんしないことを前提としています。"],
] as const
export const sharedTechnicalEntries = [
  ["暗号化", "AES-256-GCM（HKDF-SHA256 で導出）"],
  ["照合", "日程ID と暗号文の SHA-256 ハッシュの一致"],
  ["回答の編集", "回答ごとの編集用トークン（サーバー側で照合）"],
  ["日程の削除", "作成時の削除用トークン（サーバー側で照合）"],
  ["対象外", "最新版であること、回答の欠け、回答者が誰か、URLを知る人とサーバーが組んだ回答の書き換え"],
  technicalEntries[5],
] as const
