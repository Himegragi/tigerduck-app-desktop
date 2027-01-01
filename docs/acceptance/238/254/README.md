# #254 搜尋、討論與下載檔案

請檢視繁中與英文的提示是否自然，並確認學生能否依指引在 Windows 與 Linux 上找到下一步。用詞與平台差異待產品負責人確認。

| 情境 | 繁體中文 | English |
| --- | --- | --- |
| 校園資訊沒有服務，搜尋欄空白 | [標題與提示](after/zh-TW-empty.png) | [Empty category](after/en-US-empty.png) |
| 搜尋 `C++ & SQL`，標題保留完整查詢詞 | [搜尋結果](after/zh-TW-query.png) | [No results for a query](after/en-US-query.png) |
| 在討論串上按右鍵，比對提示與選單名稱 | [在 Moodle 開啟](after/zh-TW-discussion.png) | [Open in Moodle](after/en-US-discussion.png) |
| 下載討論附件後，在附件上按右鍵 | [在資料夾中顯示](after/zh-TW-folder.png) | [Show in folder](after/en-US-folder.png) |

## 暫存理由與平台差異

比對基準為 Mac 4.2.17（`792ed2c80d52b644b22dc8e9cf93227036018a3e`），下列路徑省略 `swift/TigerDuck/`。本次查閱原始碼，未以 Mac 實機對照。

| 暫存鍵 | 用途與官方用詞比對 |
| --- | --- |
| `information_system_no_results` | Mac 從 `Platform/Mac/MacRootView.swift:186` 進入校務系統，沒有資料列時由 SwiftUI 提供搜尋空畫面（`Features/InformationSystem/InformationSystemView.swift:151–155`）。Electron 需自行顯示標題，否則學生無從分辨空白畫面和搜尋完成。共用的 `information_system_search_empty` 說「未搜尋到任何服務」，`desktop_bulletins_no_matches` 說「找不到符合的結果」。保留與 Mac 對齊的短標題「沒有結果」。 |
| `information_system_no_results_hint` | 補上同一個 SwiftUI 畫面的拼字和重新搜尋提示，讓學生知道如何調整查詢。官方搜尋欄的提示只說「搜尋服務」。 |
| `information_system_no_results_query` | 搜尋有輸入時以 `%1$s` 帶出原文，讓學生核對剛才查了什麼。上述共用空狀態都沒有查詢詞參數。 |
| `desktop_forum_reply_hint` | Mac 從討論右鍵選單開啟對應的 Moodle 網頁（`Features/CourseMoodle/MoodleDiscussionsView.swift:56–61`）。桌面版在列表補充如何回覆，避免學生在唯讀內文中找不到回覆入口。`%1$s` 直接帶入選單使用的官方 `desktop_action_open_in_moodle`。 |
| `desktop_show_in_folder` | Mac 的檔案選單提供分享和在 Moodle 開啟（`Features/CourseMoodle/MoodleFileRow.swift:293–302`）。Windows 與 Linux 沿用桌面版下載後顯示檔案位置的操作。標成「分享」會讓學生誤以為此選項會送出檔案。 |

Windows 與 Linux 共用同一組文案及右鍵操作。兩者都把已下載的路徑交給 Electron 的 `shell.showItemInFolder`（`src/main/ipc.ts:1111–1117`）。Windows 由檔案總管處理，Linux 由桌面環境的檔案管理員處理。測試在 Windows 攔截系統呼叫，確認 Moodle 討論網址和要顯示的檔案路徑。截圖只涵蓋應用程式內的選單，未驗證 Linux 實機或各檔案管理員的選取效果。

## 驗證範圍

整合 #251 後，以 `app-translation` 的 `526fc57990187dd0534c391243b5ab39eb88ad86` 核對 `shared` 和 `apple`。五個鍵都需暫存，待採用收錄相同用途與參數的官方版本時移除。51 個來源語系共 255 筆，補齊 244 筆。英式英文沿用相同英文。另核對 13 筆地區別名設定，其中 `no` 指向自己，共產出 63 個不同語系代碼。

在 `57636d8b90d08022bd68cf273536dc59bd0ab4ad` 以已註冊裝置重拍英文空白搜尋及查詢結果，顯示新版分類名稱。繁中及英文下載附件選單也已重拍，排除模擬服務造成的失敗圖示。其餘四張沿用原圖。

`tests/desktop-guidance.spec.ts` 直接核對來源、建置產物和參數。兩個含參數的鍵各需一個 `%1$s`，其餘三個不帶參數。Electron 以模擬學校、Moodle 與後端測試繁中、英文、德文，並檢查 `<測試> "$&" %1$s` 會原樣顯示。以 `TIGERDUCK_GUIDANCE_EVIDENCE` 指定空的輸出資料夾後，執行 `npm test -- tests/desktop-guidance.spec.ts --project=desktop --no-deps --workers=1` 可重拍畫面。所有帳號與課程皆為測試資料。
