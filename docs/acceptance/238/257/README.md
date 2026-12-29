# Windows 與 Linux 共用 desktop 翻譯分組

提請桌面版 owner 審查下列分組、產出範例與遷移清單。通過後先與 app-translation 維護者討論。首發可使用現行相容方式。

## 來源與產出

在每個 `source/<locale>.json` 加入排序一致的 `desktop`，供 Windows 與 Linux 共用。可跨平台沿用相同意思的字串放在 `shared`，例如取消、關閉、公告登入提示和移除課表。桌面操作方式、作業系統能力或版面所需的提示放在 `desktop`。沿用 `backend` 存放只有伺服器顯示的文字。

以英文為例，下表的格式與既有值取自 app-translation 固定版 `9c3731a5087a51d62ff83887e0a8ebfb70e986bf`。桌面欄是提案產物。Android 的跳脫細節由既有 XML 產生器處理。

| 消費端 | 合併來源及產出 | 範例 |
| --- | --- | --- |
| Apple | shared + apple → `en.lproj/Localizable.strings`，既有 InfoPlist 對應另輸出 | `"action_cancel" = "Cancel";`、`"calendar_semester_start" = "Start of %1$@";` |
| Android | shared + android → `values/strings.xml` | `<string name="action_cancel">Cancel</string>`、`<string name="calendar_semester_start">Start of %1$s</string>` |
| 後端 | shared + backend → `generated/backend/en.json` | `{"action_cancel":"Cancel","notification_reauth_required_title":"Background sync paused"}` |
| Windows / Linux | shared + desktop → 桌面建置的每語系訊息物件 | `{"action_cancel":"Cancel","desktop_show_in_folder":"Show in folder"}` |

將新分組教給來源檢查及產生器，保留預設產生後端的命令和既有三端的輸出格式、路徑與別名。用同一版來源比對加入 desktop 前後的三端產物。純新增 desktop 字串時應逐檔相同。新增 shared 字串時應只增加預期的共同鍵。現有 Android/Apple 平台分支各自輸出，保留既有格式契約。新 desktop 專用鍵使用獨立名稱，避免與任何現有鍵碰撞。拒絕來源 JSON 的重複屬性、shared 與平台分組的鍵碰撞，以及同一輸出中的覆寫。

以 `en` 的每組鍵集合驗證全部 51 個來源語系。別名只指向已驗證的來源，不另存翻譯。桌面目前採 Apple 別名（例如 `zh-TW → zh-Hant`、`zh-HK → yue-HK`），實測輸出 63 個不同語系識別碼。先沿用這些映射，後續若新增桌面別名須驗證目標存在且不覆寫另一來源。驗證完整來源陣列、每鍵的位置參數種類與數量、語系文字及指定原文（如 TigerSync）。參數可隨文法換序。以明列理由的例外表容許合理的英文同值，輸出有值仍須回查來源，避免英文回退掩蓋缺漏。

## 四個 Apple 相容鍵

| 現行鍵 | 預計遷移 |
| --- | --- |
| `calendar_semester_start`、`calendar_semester_end` | 先沿用 Apple 的 `%1$@`（Android 分支是 `%1$s`）。保留兩端契約。待維護者同意可攜式來源格式與各端轉換後再評估共用。 |
| `live_activity_status_assignment_short` | 桌面用於作業衝突項目，語意是「作業」。以共同功能用詞評估 shared 鍵，保留 Apple 既有鍵供現有呼叫者使用。先核對官方有無合用的 shared 短標籤。 |
| `settings_sync_toggle_label` | 以「啟用 TigerSync」的登入選項評估 shared，在既有 Apple 呼叫者都已驗證前維持相容引用。 |

Mac 功能基準 `792ed2c80d52b644b22dc8e9cf93227036018a3e` 的來源對照（路徑相對於 `swift/TigerDuck/`）包括 `School/Calendar/AcademicCalendarEvents.swift:26`、`:32` 的學期格式、`Models/Domain/HomeSection.swift:20` 的作業短標籤及 `Platform/Mac/MacLoginView.swift:106` 的登入選項。

## 暫存字串遷移

盤點來源是 `scripts/pending-desktop-translations.json` 及 `scripts/localizations.mjs` 的暫存清單。來源欄為目前每鍵直接提供字串的語系數（含英文），分母為 51。首發前仍需由相關票核對相容固定版的實際覆蓋。

| 現行鍵 | 來源 | 建議歸屬及理由 |
| --- | ---: | --- |
| `action_turn_off` | 3 | shared 官方同鍵。 |
| `bulletin_sign_in_required_message` | 51 | shared 官方同鍵。 |
| `sync_off_pen_pals_title` | 3 | shared 官方同鍵，保留 `%1$@` 傳入開關名稱。 |
| `desktop_sync_off_pen_pals_message` | 3 | desktop。說明課表分享會暫停、配對會保留，使學生能決定是否繼續。Mac 的提示呼叫見 `Features/Settings/Components/SyncOffQuestion.swift:19`。 |
| `desktop_show_in_folder` | 3 | desktop。下載後在 Windows、Linux 的檔案管理員找到檔案。 |
| `desktop_forum_reply_hint` | 2 | desktop。指引學生右鍵開啟 Moodle 回覆；`%1$s` 代入選單項目名稱。 |
| `desktop_pen_pal_pair_on_phone` | 2 | desktop。辨識筆友配對碼後引導學生使用手機，避免當成課表分享碼。 |
| `desktop_school_password_not_saved` | 3 | desktop。無法安全儲存學校密碼時預告登入過期後須重輸。 |
| `desktop_sign_out_failed` | 51 | 優先檢查 shared 是否已有等義且同樣可重試的提示。若沒有，提議 shared 並保留桌面暫存直到可採用。 |
| `information_system_no_results` | 2 | desktop。目前由桌面描繪空結果狀態。 |
| `information_system_no_results_hint` | 2 | desktop。補足重試搜尋的下一步。 |
| `information_system_no_results_query` | 2 | desktop。用 `%1$s` 顯示剛才輸入的查詢。 |

最後三句對應 Mac 由 SwiftUI 提供的搜尋空結果樣式（參見同版 `Features/Settings/SettingsView.swift:180` 的 `ContentUnavailableView.search`）。桌面需要自行提供標題與可操作提示。先請 owner 確認是否三句都需要，再納入來源。選定使用的暫存值須譯齊 51 語系，並依來源確認有效值。這份清單的九個剩餘鍵合計 70 個直接提供的值。

#251 獨立負責翻譯固定版更新與目錄調整。候選 `526fc57990187dd0534c391243b5ab39eb88ad86` 的英文、繁中來源已有前三個官方 shared 鍵及 `class_table_remove`、`class_table_remove_confirm`（`%1$@` 接暱稱）。採用經驗證的版本時移除前三組暫存。匯入的課表選單及確認標題分別由 `class_table_delete_user`、`class_table_delete_user_confirm` 改用上述移除課表鍵，確認按鈕亦檢查用語，其他刪除情境保留原義。完成標記退役時核對 `assignment_mark_complete`、`assignment_mark_complete_undo`、`desktop_assignment_mark_complete`、`sync_conflict_status_completed` 的呼叫均已移除，再從桌面需求清單移除。兩項均依 #251 的驗收處理。

## 採用順序與審查

1. Owner 審查初次討論的範圍，確認需要的 desktop 提示及 shared 候選。現階段維持 shared、四個 Apple 指定鍵與必要暫存的相容方式。
2. 核准後依固定版的 `app-translation/CONTRIBUTING.md`，先與 @SamWang8891、@xinshoutw 在 TigerDuck Discord 的 #devs-chat 討論。將討論連結、回覆與約定範圍記在 #257。取得共識才準備上游 PR，shared 的新增或變更需兩位核心開發者批准。
3. 屆時執行上游來源鍵、未翻譯檢查及產生器單元測試，重產後端產物，另驗證桌面產物、別名、變數替換與 Windows、Linux 檔案操作及搜尋提示。先有新鍵並遷移用戶端，待舊鍵無呼叫者再討論移除。由後續票追蹤採用已合併且通過相容性驗證的固定版，並清掉已由官方供應的暫存。

討論連結及維護者回覆待 owner 核准後補錄。
