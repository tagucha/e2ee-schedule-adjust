# Claude Design キャンバス（UI ビジュアルデザイン）

本プロダクトの UI ビジュアルデザインを、Claude Design（Design キャンバス）で作成した。このフォルダーには、キャンバスのデータ一式を置いている。仕様（ルール・API・暗号・HTTP 応答と画面の対応）は `docs/specs/` を正とする。

- キャンバス（レビュー用。非公開なので、共有するには所有者がページの Share メニューから共有する）: https://claude.ai/artifact/SJ2oLSZYFNU8Joi19ZuFRj
- キャンバスデータ: `project/canvas.json`（アートボードの配置・タイトル・注記）と `project/*.dc.html`（アートボードごとの Design Component ソース）
- 再公開するとき: Artifact の publish で `url` に上記キャンバス、`root` にこのフォルダーを指定し、変更したファイルだけを送る
- 「操作可」のアートボードは Play で操作できる。Tweaks があるものは、プロパティパネルの Tweaks で表示を切り替える

## トーン

- 骨格は legacy の帳面（生成り紙・墨の罫線・等幅フォント・角丸なし）。状態色は 4 色（成功・警告・エラー・検証済み）だけを、彩度を落として使う。
- 画面上の説明は 1 行にとどめる。詳しい説明は `<details>`（「詳しく」「技術的な詳細」）に畳む。

## アートボード

| ファイル | 内容 | 操作可 |
|---|---|---|
| `Main.dc.html` | デザイントークン（基本色・○△×・ヒートマップ 5 段階・状態色・フォーカスリング・文字）、Button、SecurityBadge、Toast、KeyUrlCard、Banner、TurnstileField、CryptoProgress | |
| `S1-Create.dc.html` | S1 作成。3 モード、日付追加で翌日に自動繰上げ、時間帯追加で次の開始時刻に自動繰上げ（終了は自動計算・読み取り専用）、刻み 15分/30分/1時間/任意（任意は分数入力）、［月を追加］で月カレンダーを追加、31 日上限で追加をブロック、軸入替、無効マス（キーは「日付または曜日・開始時刻・終了時刻」の組。添字では対応付けない）。任意刻みは 1〜1440 の整数だけを受け付け、それ以外は「1〜1440 の整数で入力してください。」を出して［追加］を無効にする | ○ |
| `S1-States.dc.html` | S1 の送信中・送信エラー・送信結果不明・保留の復元・保留を保存できないとき（W1） | |
| `S2-Created.dc.html` | S2 作成完了（管理用 URL は伏せ字。表示／隠す、コピー済み表示） | ○ |
| `S3-Answer.dc.html` | S3 回答。Tweaks: `mode`（日付×時間帯／終日カレンダー）・`swap`（軸入替で一括変更が列末の行に移る）。［一括変更］→ D1 の 3 択で即時適用（候補外マスは除く） | ○ |
| `S3-States.dc.html` | W2 の状態: A 409 フォーム版不一致の引き継ぎ（新しい候補は警告色の内枠）／B 鍵を一時保存できない（送信前に回答編集用 URL を保存＋確認チェック）／C 結果の確認（確認できない・検証失敗・未登録で再送）／D 回答数の上限（`outcomeUnknown` で 2 通り）と応答不明を経由した再送エラー | |
| `S4-AnswerEdit.dc.html` | S4 回答編集（compact カード、回答を更新） | |
| `S5-Answered.dc.html` | S5 回答完了。Tweaks: `updated`（W3 で更新に成功したときは見出しを「回答を更新しました」にする） | |
| `Completion-D8.dc.html` | D-8: S2・S5 で登録後に確定保存できないとき。警告バナー＋非 compact カード＋「このURLを保存しました」。チェックするまで［新しい日程調整をつくる］［回答に戻る］は無効（［管理ページを開く］は有効）。チェック後は success バナーに替わり、チェックは取り消せない | ○ |
| `S6-ManageEdit.dc.html` | S6 管理・編集（回答 0 件）と状態バリエーション（別画面で先に保存 / 応答なし / 回答到着の 409 / 保存トースト） | |
| `S7-ManageResults.dc.html` | S7 集計。レイアウト: 2 列（左に結果、右に回答者パネル。狭い幅では縦に積む）。URL カード 2 枚は横並び、編集不可の注記と［日程調整を削除］は 1 行のフッター。結果の見出し行に「n人を集計」と 5 段階の凡例を横に並べる。セルは記号と人数を横並びにした「○ 3　△ 1」の 1 行（等幅数字、セル高 44px）。終日カレンダーは日付を左上の小さなラベルにし、その下に「○ 3　△ 1」を横に並べる。終日カレンダーの各日セルは最小 88px（7 列で 616px）にし、月ごとの表を横スクロール領域（`role="region"`、`tabindex="0"`、月見出しで命名）に入れる。最大 200 回答（例: ○110 △90 で約 75px）でも横並びがはみ出さず、320px・390px 幅でもタップ幅 44px 以上を保つ（狭い画面では表を横スクロール）。スクロール領域に `scroll-padding-inline: 8px`、日付ボタンに `scroll-margin-inline: 8px` を指定し、ボタンの `focus` で `scrollIntoView({ block: "nearest", inline: "nearest" })` を呼んで、Tab / Shift+Tab でフォーカスした日付ボタン全体を常に領域内に表示する。人数は読み上げ用の aria-label にも入れる。Tweaks: `mode`（日付×時間帯／曜日×時間帯／終日）・`swap`（縦横入替）。除外バナー（集計と回答者一覧から除外）、回答者スイッチ（行全体が 44px のラベル。オフの人は取り消し線、フォーカスリングは行に描く）、全員オフで「集計対象の回答者がいません。」、見出し列は固定（`scroll-padding-inline-start` で Tab 移動時に隠れない）、セル詳細ダイアログ | ○ |
| `Dialogs.dc.html` | D1 一括回答 / D2 セル詳細 / D3 削除確認 / D4 保護のしくみ / D5 最新の内容を読み込む（D-3・D-9 の確認） / D6 保留の破棄の確認 | |
| `StorageWarnings.dc.html` | S4・S6・S7 で `sessionStorage` を使えないとき（警告＋直下に非 compact の KeyUrlCard）、compact カードでコピーできないとき（① 失敗→「表示」にフォーカス ② 表示して全選択→手動コピー） | |
| `Errors.dc.html` | 読込中、E-A1、E-A2、E-A3/A4（回答側）、E-M3（管理側）、E-A5a、E-A5b、E-A8、E-A7/E-M5、E-A6/E-M4、E-M1（KeyRestoreForm）、E-M2（KeyRestoreForm＋［このタブで前に開いた鍵で開く］、照合中） | |
| `Mobile-S2.dc.html` / `Mobile-S3.dc.html` | 390px 幅。Turnstile は置ける幅が 358px なので通常サイズ（300×65） | |
| `Mobile-320.dc.html` | 320px 幅。置ける幅が 288px なので Turnstile は compact（150×140）。URL カードはボタン 2 列・URL 折り返し | |

## 状態と遷移の補足（キャンバスに描いた面の前提）

- **409 の回答引き継ぎ**は W2（初回回答＝S3）で起きる。回答の更新（W3＝S4）では起きない。`outcomeUnknown === true` の保留で起きた場合は、`responseSeed` を変えずに新しい版で暗号化し直し、保留の `requestBody` を上書きする（`outcomeUnknown` は `true` のまま）。
- **D-4**: W2 の 404、または結果確認で R1 が 404 のときは、`outcomeUnknown` にかかわらず保留を消して E-A6 を出す（実装計画 §7.11 の例外・§7.12 の 4）。
- **E-A7** は日程の取得の通信エラーで、E-M5 と同じ面（［再読み込み］）を使う。一時的な失敗なので URL の「#」は残す。
- **E-A8**: W3 が 401 `auth_invalid` / 404 を返し、取り直した R1 が 200 で検証にも成功したとき。［別の回答として新しく回答する］は入力中の名前と回答を引き継いで S3 を開く。R1 が 404 なら E-A6、一時エラーなら通常の送信エラー。
- **D-9（W2 の回答数上限 `response_limit_reached`）**: どちらの場合も送信ボタンを無効にし、［同じ内容で再送信］と Turnstile は出さない。
  - `outcomeUnknown === false`: 未登録が確定しているので保留を自動で消し、送信エラー（上限の文言）だけを出す。破棄の操作は出さない。
  - `outcomeUnknown === true`: 先に R2 / R1 で結果を照合する。登録済みなら成功として扱う。未登録（R2 が 404、R1 が 200）と確定したときだけ、上限の文言と［破棄して最初から入力する］（D6 の確認付き）を出す。保留は利用者が破棄するまで残す。
- 確定的な照合失敗の画面（E-A2・E-M2 など）は、同じ用途・ID の有効な鍵が保管庫にあるときだけ［このタブで前に開いた鍵で開く］を出す。
- **D4（保護のしくみ）**: 署名確認の行は回答画面（照合と署名検証に成功した状態）だけで出す。作成・管理画面では出さない。信頼境界（サーバーと配信基盤。Cloudflare・Turnstile を含む）は「技術的な詳細」に 1 行で書く。

## 実装の契約（docs/specs/ 実装計画 §10 との対応）

- **D-1・D-6（鍵の参照先）**: KeyUrlCard の URL は、メモリの鍵保管庫（検証済みの鍵）から組み立てる。`sessionStorage` は再読み込みのための保存先で、ページを読み込むときだけ読む。「#」を残すのは、一時的な失敗と、照合に成功したが `sessionStorage` に保存できなかったときだけ。
- **D-7（未登録シードの URL）**: KeyUrlCard は `buildUrl: () => string` だけを受け取り、鍵の出どころ（保管庫か送信前の保留か）を区別しない。伏せ字・コピー・表示・自動で隠す動作は同じにする。保留から組み立てる場合だけ「送信前」タグと「送信が完了すると使えるようになります。」を出す（S1-States の E、S3-States の B）。
- **D-8**: `Completion-D8.dc.html` のとおり。チェックを入れたら保留を消す。S2 の［管理ページを開く］はチェック前でも有効にする。遷移先は鍵付きの `/:scheduleId/edit#<masterSeed>`（メモリの鍵保管庫から組み立てる）なので、`sessionStorage` に保存できていなくても鍵は失われない。

## モダン Web の実装メモ（modern-web-guidance 準拠）

- **ダイアログ（D1〜D3・D5・D6）**: ネイティブの `<dialog>` を `showModal()`（または `command="show-modal"` ＋ `commandfor`。Invoker Commands 未対応のブラウザでは `'commandForElement' in HTMLButtonElement.prototype` で判定して polyfill を読み込む）で開く。`role="dialog"`・`aria-modal`・独自のフォーカストラップ・Esc ハンドラーは付けない。見出しは `<h1>` とし、`aria-labelledby` で関連付ける。
  - 背面のスクロールは `dialog:modal { overscroll-behavior: contain }` と `dialog::backdrop { overflow: hidden; overscroll-behavior: contain }` で止める。`html` や `body` に `overflow: hidden` / `position: fixed` は使わない。
  - D2 は `closedby="any"`（未対応の Safari では Esc とキャンセルボタンで閉じる）。D3・D5・D6 は安全側の［キャンセル］に `autofocus` を付ける。D3 は削除中、Esc と［キャンセル］を無効にする（`cancel` イベントで止める）。
  - フォーカスは閉じたときにブラウザが開いたボタンへ戻すので、戻す処理は書かない。
  - `display` は `dialog[open]` に限定して指定する。
- **D4（保護のしくみ）**: `<dialog popover="auto">` ＋［閉じる］ボタン（非モーダル）。開いたら見出し（`tabindex="-1"`）にフォーカスを移す。Esc と［閉じる］のときはバッジにフォーカスを戻し、Tab で外へ出たときや外側をクリックしたときは閉じるだけにする。Popover API は Baseline 2025 なので、`Object.hasOwn(HTMLElement.prototype, "popover")` で判定し、未対応のときだけ `@oddbird/popover-polyfill` を読み込む。スタイルは `[popover]:is(:popover-open, .\:popover-open)` で書く。
- **回答者フィルター**: `<input type="checkbox" switch>` を `<label>`（行全体、高さ 44px 以上）で包む。`switch` 属性に対応していないブラウザでは `input-switch-polyfill` を条件付きで読み込む。見た目は legacy と同じ四角いスイッチ。
- **フォーカス**: 一般の操作要素は `outline: 2px solid ink; outline-offset: 2px; box-shadow: 0 0 0 2px paper`。セル・カレンダー日付・一括変更・モード選択の可視ラベル（`label:has(input:focus-visible)`）は `outline: 3px solid ink; outline-offset: -3px; box-shadow: inset 0 0 0 5px paper`。`forced-colors: active` のときは `outline-color: Highlight`。
- **固定列とフォーカス**: グリッドの見出し列を `position: sticky` で固定する場合、横スクロールで固定列の裏に入ったセルへ Tab で移ったときに隠れないよう、スクロール領域に `scroll-padding-inline-start`（固定列の幅）を指定する。セルのフォーカスリングは内側（`outline-offset: -3px`）に描くので、隣のセルや固定列に切られない。固定列には不透明な背景色を付け、`z-index` はセルより上、ダイアログより下にする。
- **タップ領域**: SecurityBadge は見た目 1.75rem のまま、`::before` で上下に広げて 44px にする。スイッチは行全体のラベルで 44px にする。

## 文言について

キャンバスの文言はデザイナーによる簡潔化案である。AGENTS.md の作業フロー 0 に従い、ライターが最終の文言を作成し、`docs/specs/` と `apps/web/src/copy/` に反映する。SecurityBadge は `scripts/forbidden-terms.json` の ui-promise に合わせて「ブラウザ内で暗号化」（作成・管理画面）と「暗号化・署名確認済み」（回答画面）を使う。

## legacy から引き継いだ機能

日付入力と［追加］（翌日に繰上げ）、時間帯の開始・終了（自動計算）・刻み（15分／30分／1時間／任意）、候補チップを押して削除、曜日チェック、終日モードの複数月カレンダー（「表示月を追加」「選択中: n / 31日」）、終日モードの回答・集計カレンダー、回答の凡例、行末（軸入替時は列末）の［一括変更］→ 3 択、回答者フィルターのスイッチ、セル詳細ダイアログ、ページ下部の墨色の［日程調整を削除］。

## SP 実機確認に基づく調整（640px 以下）

- **ヘッダーの SecurityBadge**: 640px 以下ではテキストを出さず、鍵（または盾）アイコンだけの 44×44px ボタンにする（`aria-label`「ブラウザ内で暗号化。保護のしくみの詳細」など）。見出し・「日本時間」・アイコンを 1 行に収める（`Mobile-320`・`Mobile-S2`・`Mobile-S3`）。PC 幅ではアイコン＋テキストのまま。タップ領域は `::before` の絶対配置ではなく、上下 8px の透明な枠（`border-width: 8px 0; background-clip: padding-box`）で 44px にする。
- **集計カレンダーの日付セル**: 日付ラベルの `position: absolute` をやめ、ボタンを縦の flex にして通常のフローで「上段: 日付」「下段: ○ X △ Y（横並び）」と並べる。要素は重ならない（`S7-ManageResults`）。
- **モーダル**: 固定の高さや負のマージンを使わない。`<dialog>` は flex-column の 3 段（見出し `.dh`／本文 `.db`／操作 `.da`）。本文だけが `overflow: auto`（`min-height: 0`、`overscroll-behavior: contain`）でスクロールし、操作ボタンは常に下段に並ぶので本文と重ならない。幅は `min(100%, 36rem)`、高さの上限は `calc(100dvh - 2rem)`。640px 以下では画面下端に寄せたボトムシート（幅 100%、上辺の罫線だけ、ボタンは等幅で横並び、`env(safe-area-inset-bottom)` を考慮）にする（`Dialogs` 下段の SP 例、S3 の D1・S7 のセル詳細も同じ構造）。実装では `dialog:modal { margin: auto }`、640px 以下で `margin: auto 0 0; width: 100%; max-width: 100%` とする。
- 共通: 名前欄の補足など、負のマージンで位置を詰めていた箇所は、同じ要素グループの中に入れて `gap` で間隔を取る。

## 終日モードの候補日カレンダー（S1）

- **月の削除**: 各月の見出しの右に［×］（44×44px、`aria-label`「2026年12月を削除」）を置き、初期表示の当月を含めてどの月も削除できる。削除した月で選んでいた候補日も外す。0 か月になったら「表示する月がありません。上の欄から月を追加してください。」を出し、「表示月を追加」欄からいつでも追加できる。
- **選択中の日の表示**: 墨の塗りつぶしをやめ、紙色の背景のまま、セルの罫線から 5px 内側に 2px の墨の四角を描いて二重の四角にする（`box-shadow: inset 0 0 0 5px paper, inset 0 0 0 7px ink`）。日付の数字は太字で中央に置く。選択状態は `aria-pressed` でも伝える。フォーカス時も内側の四角を残す。

