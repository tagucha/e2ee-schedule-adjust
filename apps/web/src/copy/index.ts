export const appTitle = "日程調整"

export const copy = {
  create: "日程調整をつくる", createSubmit: "作成する", created: "日程調整を作成しました",
  edit: "日程を編集", manage: "日程を管理", results: "集計結果", noAnswers: "回答はまだありません。",
  answer: "回答する", editAnswer: "回答を編集", answered: "回答を送信しました", updated: "回答を更新しました",
  answerSubmit: "回答を送信", updateSubmit: "回答を更新", backAnswer: "回答に戻る",
  save: "変更を保存", saved: "変更を保存しました", remove: "日程を削除", removeConfirm: "日程とすべての回答を削除します。削除すると元に戻せません。",
  cancel: "キャンセル", close: "閉じる", reload: "再読み込み", retryCheck: "確認し直す", oldKey: "このタブで前に開いた鍵で開く",
  newAnswer: "別の回答として新しく回答する", newSchedule: "新しい日程調整をつくる",
  timezone: "日本時間", nameRequired: "名前を入力してください", noDisplay: "表示できる回答がありません。",
  candidateAvailability: "候補の有効／無効", toggleCandidate: "押して切替",
  title: "タイトル", name: "名前", mode: "調整のしかた", date: "日付と時間帯", weekday: "曜日と時間帯", allday: "日付だけ",
  dates: "候補日", weekdays: "候補の曜日", times: "候補の時間帯", add: "追加", delete: "取り除く",
  start: "開始", end: "終了", axes: "縦と横を入れ替える", disabled: "無効", enabled: "有効", slots: "候補日時",
  dateAxis: "日付", weekdayAxis: "曜日", timesAxis: "時間帯", horizontal: "（横）", vertical: "（縦）",
  unavailableCell: "—", maybeLegend: "調整可能 / できれば避けたい",
  invalid: "タイトルと候補日時を確認してください。", bulk: "一括変更", apply: "適用", respondents: "回答者フィルター",
  allCandidates: "すべての候補", bulkTarget: "変更する候補",
  all: "全員表示", none: "全員非表示", resultDetail: "回答の内訳", noFilter: "集計対象の回答者がいません。",
  heatHigh: "多くの人が参加可", heatLow: "参加できる人が少ない", detail: "技術的な詳細",
  verified: "暗号化・署名確認済み", securityHeading: "この日程の保護のしくみ", encrypted: "ブラウザ内で暗号化",
  answerNote: "名前を入力し、候補ごとの都合を選んでください。",
  completedNote: "管理用URLを保存し、回答用URLを共有してください。",
  exclusionDetail: "詳しく",
  privateTag: "あなた専用", shareTag: "参加者に共有",
  more: "説明", copy: "コピー", copied: "コピーしました", reveal: "表示", hide: "隠す", masked: "伏せ字で表示中",
  copyFailed: "自動でコピーできませんでした。「表示」を押すとURLを選択できます。",
  copyVisibleFailed: "自動でコピーできませんでした。選択されているURLをコピーしてください。",
  draft: "送信前", draftNote: "送信が完了すると使えるようになります。", url: "管理用URL", restore: "開く", restoreChecking: "確認しています…",
  storage: "鍵を一時保存できません。再読み込みする前に、下のURLを保存してください。",
  backup: "送信前に、このURLを保存してください。このブラウザでは鍵を一時保存できないため、送信中に通信が切れると、送信できたかどうか確かめられなくなります。",
  backupFirst: "URLを保存してから送信してください", backupChecked: "このURLを保存しました",
  loading: "日程を読み込んでいます…", creating: "鍵を作成しています（1/3）", sealing: "暗号化して署名しています（2/3）", sending: "送信しています（3/3）",
  answering: "暗号化して送信しています…", saving: "暗号化して保存しています…", deleting: "削除しています…",
  slow: "時間がかかっています。そのままお待ちください。",
  unknown: "送信結果を確認できませんでした", unchecked: "送信結果をまだ確認できません。通信状態を確認して、もう一度確認してください。",
  unverified: "登録内容を確認できませんでした。時間をおいてもう一度確認してください。",
  pendingCreate: "前回の作成は完了していません。同じ内容で送信し直せます。",
  pendingAnswer: "前回の回答は送信できていません。同じ内容で送信し直せます。",
  checkResult: "結果を確認", resend: "同じ内容で再送信", discard: "破棄して最初から入力する",
  discardConfirm: "送信できていた場合、鍵がなくなるため二度と開けなくなります。破棄しますか？",
  verification: "送信前の確認", verificationLoading: "確認を準備しています…", verificationWaiting: "送信前の確認を完了してください",
  verificationUnavailable: "送信前の確認を利用できません。管理者に連絡してください。",
  verificationExpired: "確認の有効期限が切れました。", verificationFailed: "確認を完了できませんでした。通信状態を確認してください。",
  verifyAgain: "もう一度確認する", rejected: "送信前の確認の有効期限が切れました。もう一度確認してから送信してください。",
  network: "送信できませんでした。通信状態を確認して、もう一度お試しください。入力した内容は残っています。",
  sendError: "送信できませんでした。入力した内容を確認して、もう一度お試しください。",
  cryptoError: "このブラウザで暗号化できませんでした。ページを再読み込みするか、別のブラウザでお試しください。",
  changed: "回答している間に、主催者が日程を変更しました。回答はまだ送信されていません。内容を確認してからもう一度送信してください。",
  candidateNew: "新しい候補", limit: "この日程は回答数が上限（200件）に達しているため、回答を受け付けられません。主催者に連絡してください。",
  lockedHeading: "日程の編集", locked: "回答があるため編集できません。", becameLocked: "保存している間に回答が届いたため、日程を変更できませんでした。",
  canEdit: "回答が届くまで編集できます",
  externalEdit: "別のタブ・端末で先に保存されたため、変更を保存できませんでした。",
  reloadLatest: "最新の内容を読み込む", reloadConfirm: "この画面で入力中の変更は消えます。最新の内容を読み込みますか？",
  latest: "読み込む", resendSave: "同じ内容でもう一度保存",
  backupAfter: "登録は完了しました。ページを閉じる前に、このURLを保存してください。",
  backupProceed: "URLを保存してから進んでください", backupDone: "保存を確認しました。",
  bookmark: "ブックマークには鍵が含まれません。このURLを保存してください。",
  saveAdminStep: "管理用URLを保存する", shareAnswerStep: "回答用URLを参加者に送る",
  answerCompletionNote: "あとで回答を直すときは、次のURLを開いてください。",
  createNote: "日程はブラウザ内で暗号化して送信します。",
  managementPage: "管理ページ", answerCount: "回答", lockedMode: "変更できません",
  editLink: "管理ページを開く",
  lostSave: "保存の応答が届きませんでした。同じ内容で再送信できます。",
  lostUpdate: "回答の状態を確認できませんでした。通信状態を確認して、もう一度お試しください。",
  outdatedUpdate: "日程の情報が変わったため、回答を更新できませんでした。ページを再読み込みしてください。",
}
export const restoreErrors = {
  url: "URLの形式ではありません。保存した管理用URLをそのまま貼り付けてください。",
  origin: "このサービスの管理用URLではありません。",
  path: "この日程の管理用URLではありません。回答用URLでは管理ページを開けません。",
  missing: "「#」以降が含まれていません。URLが途中で切れていないか確認してください。",
  key: "URLの鍵の形式が正しくありません。",
}
export const weekdays = ["日", "月", "火", "水", "木", "金", "土"]
export const fullWeekdays = ["日曜日", "月曜日", "火曜日", "水曜日", "木曜日", "金曜日", "土曜日"]
export const dateLabel = (month: number, day: number, weekday: number) => `${month}月${day}日（${weekdays[weekday]}）`
export const monthLabel = (year: number, month: number) => `${year}年${month}月`
export const calendar = {
  removeMonth: (label: string) => `${label}を削除`,
  noMonths: "表示する月がありません。上の欄から月を追加してください。",
  month: "表示月", addMonth: "表示月を追加", invalidMonth: "年月を確認してください。", duplicateMonth: "この月は表示済みです。",
  addDate: "日付を追加", invalidDate: "日付を確認してください。", duplicateDate: "この日付は追加済みです。",
  addTime: "時間帯を追加", step: "刻み", step15: "15分", step30: "30分", step60: "1時間", customStep: "任意", minutes: "分",
  invalidStep: "1〜1440 の整数で入力してください。", invalidTime: "終了時刻は24:00までにしてください。", duplicateTime: "この時間帯は追加済みです。",
}
export const selectedDates = (count: number, max: number) => `選択中: ${count} / ${max}日`
export const tallyLabel = (count: number) => `${count}人を集計`
export const answersCopy = {
  yes: { mark: "○", label: "参加可" }, maybe: { mark: "△", label: "調整可能" }, no: { mark: "×", label: "不可" },
}
export const countsLabel = (yes: number, maybe: number, no: number) => `参加可 ${yes}人、調整可能 ${maybe}人、不可 ${no}人`
export const countsMarks = (yes: number, maybe: number) => `○ ${yes} △ ${maybe}`
export const countLabel = (count: number) => `${count}件`
export const nameLimit = (count: number) => `名前は10文字以内で入力してください（現在 ${count} 文字）。`
export const excluded = (count: number) => `確認できなかった回答が ${count} 件あります`
export const exclusionLabels = { format: "形式", identity: "回答者の確認", signature: "署名", decrypt: "暗号の解除", schema: "形式" }

export const securityLabel = (label: string) => `${label}。保護のしくみの詳細`
export const maskedUrlLabel = (label: string) => `${label}（${copy.masked}）`

export const urlCopy = {
  admin: { label: "管理用URL", body: "結果確認・編集・削除に使う、あなた専用のURLです。", note: "このURLの「#」以降が、日程を開く鍵です。なくすと誰にも復元できません。" },
  answer: { label: "回答用URL", body: "URLを知っている人は誰でも、日程を見て回答できます。", note: "URLは最後まで省略せずに送ってください。「#」以降が欠けると開けません。" },
  response: { label: "回答編集用URL", body: "この回答の確認と編集に使う、あなた専用のURLです。", note: "なくすと、この回答をあとから直せなくなります。" },
}

export const managementSubtitle = (count: number) => `${copy.managementPage} ・ ${copy.answerCount} ${countLabel(count)}`
export const respondentCount = (active: number, total: number) => `${active} / ${total}人`
export const lockedModeLabel = (mode: string) => `${copy.mode}　${mode}（${copy.lockedMode}）`
