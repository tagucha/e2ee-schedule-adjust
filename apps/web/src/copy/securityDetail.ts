export const protection = "日程と回答はこのブラウザで暗号化されます。鍵はURLの「#」以降に含まれ、サーバーには送信されません。"
export const verification = "日程の署名と公開鍵を照合し、作成者の鍵で署名された形式に合うデータだけを表示します。"
export const technical = "日程と回答の暗号化には AES-256-GCM を使用します。署名は ML-DSA-65 と Ed25519 を組み合わせ、回答の復号鍵は X-Wing で保護します。サーバーと配信基盤（Cloudflare・Turnstile を含む）の信頼が前提です。"
