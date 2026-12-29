# #251 匯入的課表與官方翻譯更新

請擁有者檢視下方雙語對照。選單和確認框都明示移除的是課表，確認框帶入暱稱，但官方文字沒有寫出「僅限這台電腦」。這樣是否足以說明只會移除匯入的本機副本？其餘共用文字的變化是否可接受？

## 操作與對照基準

在 Windows x64 的 Electron 測試版使用模擬學校、Moodle 和 TigerSync。畫面中的學生、課程、筆友和裝置資料均為測試資料。模擬後端接受裝置註冊，TigerSync 連結畫面可見註冊成功。更新提示另由模擬後端回覆版本已停用。

- 更新前的桌面版為 `a2171cbe92a6aa2c951175430891f04d8fc7ec10`，翻譯為 `9c3731a5087a51d62ff83887e0a8ebfb70e986bf`。
- 最初更新後的桌面版為 `cbae2b615e33ca2f5f73b602121c81263ad64ddd`，採用[官方翻譯 526fc579](https://github.com/tigerduck-app/app-translation/tree/526fc57990187dd0534c391243b5ab39eb88ad86)。
- 合併 #249、#250 後，以 `0e6a4b7d35f57d2f202083233efb1eb7be70237c` 重拍兩種語言的 TigerSync 設定、連結、暫停分享和作業同步衝突共八張。模擬後端確認裝置註冊成功。課名與顏色隨「課表」同步，開啟「課表」後才顯示「作業」。其餘畫面沿用原對照。
- 在 Alex 的匯入副本選擇移除，取消後仍顯示 Alex。再次選擇並確認後只移除 Alex。自動化測試另以兩位筆友驗證配對識別碼都保留，筆友服務只收到讀取請求。
- [Mac 4.2.17 工具列](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacClassTableToolbar.swift#L97-L125)依[課表類型](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Sharing/ClassTableSwitcher.swift#L117-L134)分開處理移除副本與結束配對。[確認框](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Components/ClassTablePersonDialogs.swift#L20-L41)使用 `class_table_remove_confirm`、暱稱、`action_remove` 與 `action_cancel`。[確認移除副本後](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/ShownPersonModel.swift#L65-L79)依副本識別碼移除。這次只更新用詞，結束配對另案處理。
- [公告登入提示](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacBulletinsView.swift#L119-L124)沿用 Mac 的鍵。[Mac 關閉同步](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/Settings/Components/SyncOffQuestion.swift#L119-L130)以 `sync_off_title` 代入開關名稱。桌面版沿用已收錄的 `sync_off_pen_pals_title`，繁中與英文的標題及參數相同。保留 [#218 的暫停分享說明](../../222/218/README.md)，讓學生知道配對仍在。[Mac 筆友配對提示](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Sharing/ClassTableImportModel.swift#L298-L304)提及 Mac，桌面版沿用 [#217 的手機配對提示](../../222/217/README.md)。

## 相容性

- 更新前後檢查 `src` 和 `scripts`，四個舊鍵 `assignment_mark_complete`、`assignment_mark_complete_undo`、`desktop_assignment_mark_complete`、`sync_conflict_status_completed` 都沒有使用者。
- 移除暫存的 `action_turn_off`、`bulletin_sign_in_required_message`、`sync_off_pen_pals_title`。保留 #253、#254 補齊的九個鍵和 #262 的連線提示，共十個暫存鍵、510 筆明確譯文。
- 正式版與測試版產生相同的 63 個語系，含 51 個來源與 13 個別名對應，其中 `no` 對應自己。逐一比對 整合後 550 個不同鍵的 28,050 筆格式參數。唯一變動為匯入副本確認框的 `%1$s` 改成 `%1$@`，仍只代入一次暱稱。兩種語言的實際結果見下表。
- Windows 與 Linux 共用課表和歷年成績的快捷鍵處理。逐一檢查 51 個來源語系的三個提示，共 153 筆，皆可由 ⌘R 轉為 Ctrl+R。下方歷年成績畫面取自 Windows。

## 畫面對照

| 畫面 | 繁中 | English | 核對重點 |
| --- | --- | --- | --- |
| 匯入的課表選單 | [更新前](before/zh-Hant-menu.png) · [更新後](after/zh-Hant-menu.png) | [Before](before/en-menu.png) · [After](after/en-menu.png) | 刪除使用者 → 移除課表 · Delete user → Remove class table |
| 移除確認 | [更新前](before/zh-Hant-confirm.png) · [更新後](after/zh-Hant-confirm.png) | [Before](before/en-confirm.png) · [After](after/en-confirm.png) | 暱稱 Alex 代入標題。確認按鈕改用「移除」和 Remove。 |
| 筆友配對碼 | [更新前](before/zh-Hant-phone.png) · [更新後](after/zh-Hant-phone.png) | [Before](before/en-phone.png) · [After](after/en-phone.png) | 保留 #217 核准的手機配對提示。 |
| 暫停分享 | [更新前](before/zh-Hant-pause.png) · [更新後](after/zh-Hant-pause.png) | [Before](before/en-pause.png) · [After](after/en-pause.png) | 關閉操作與標題改用官方翻譯。保留 #218 核准的說明。 |
| 未登入時的公告 | [更新前](before/zh-Hant-bulletins.png) · [更新後](after/zh-Hant-bulletins.png) | [Before](before/en-bulletins.png) · [After](after/en-bulletins.png) | 提示改用官方翻譯，繁中與英文文字不變。 |
| TigerSync | [更新前](before/zh-Hant-sync.png) · [更新後](after/zh-Hant-sync.png) | [Before](before/en-sync.png) · [After](after/en-sync.png) | 同步說明改為忽略的作業。 |
| TigerSync 連結 | [更新前](before/zh-Hant-links.png) · [更新後](after/zh-Hant-links.png) | [Before](before/en-links.png) · [After](after/en-links.png) | 英文改為 Privacy policy 和 Delete account。 |
| 恢復同步時的選擇 | [更新前](before/zh-Hant-conflict.png) · [更新後](after/zh-Hant-conflict.png) | [Before](before/en-conflict.png) · [After](after/en-conflict.png) | 英文改為 Sync conflict、Use local 和 Use server。 |
| 首頁作業 | [更新前](before/zh-Hant-assignments.png) · [更新後](after/zh-Hant-assignments.png) | [Before](before/en-assignments.png) · [After](after/en-assignments.png) | 已忽略 → 忽略 |
| 歷年成績 | [更新前](before/zh-Hant-scores.png) · [更新後](after/zh-Hant-scores.png) | [Before](before/en-scores.png) · [After](after/en-scores.png) | 英文標題改為 Academic record。繁中調整 Ctrl+R 兩側空格。 |
| 課程顯示名稱 | [更新前](before/zh-Hant-rename.png) · [更新後](after/zh-Hant-rename.png) | [Before](before/en-rename.png) · [After](after/en-rename.png) | 回復預設 → 回復預設值 · Revert to default → Reset to default |
| 課程顏色 | [更新前](before/zh-Hant-color.png) · [更新後](after/zh-Hant-color.png) | [Before](before/en-color.png) · [After](after/en-color.png) | 重設 → 重置 |
| 加入課程的篩選條件 | [更新前](before/zh-Hant-catalog.png) · [更新後](after/zh-Hant-catalog.png) | [Before](before/en-catalog.png) · [After](after/en-catalog.png) | 恢復預設 → 重置 |
| 課程作業 | [更新前](before/zh-Hant-due.png) · [更新後](after/zh-Hant-due.png) | [Before](before/en-due.png) · [After](after/en-due.png) | 繁中截止時間改用全形冒號。 |
| 課程大綱 | [更新前](before/zh-Hant-syllabus.png) · [更新後](after/zh-Hant-syllabus.png) | [Before](before/en-syllabus.png) · [After](after/en-syllabus.png) | 英文改為 Textbooks and references。 |
| 公告篩選 | [更新前](before/zh-Hant-filters.png) · [更新後](after/zh-Hant-filters.png) | [Before](before/en-filters.png) · [After](after/en-filters.png) | 繁中清除選取的數量改用全形括號。 |
| 無內文的公告 | [更新前](before/zh-Hant-empty.png) · [更新後](after/zh-Hant-empty.png) | [Before](before/en-empty.png) · [After](after/en-empty.png) | 繁中改用全形括號。 |
| 校務系統 | [更新前](before/zh-Hant-directory.png) · [更新後](after/zh-Hant-directory.png) | [Before](before/en-directory.png) · [After](after/en-directory.png) | 英文分類改為 Personal information、Campus life、Financial support。 |
| 後端位址 | [更新前](before/zh-Hant-endpoint.png) · [更新後](after/zh-Hant-endpoint.png) | [Before](before/en-endpoint.png) · [After](after/en-endpoint.png) | 網址範例從 /v3 改為 /v4。繁中調整回復按鈕與 HTTPS 說明。 |
| 需要更新 | [更新前](before/zh-Hant-update.png) · [更新後](after/zh-Hant-update.png) | [Before](before/en-update.png) · [After](after/en-update.png) | 英文標題改為 Update required。 |
