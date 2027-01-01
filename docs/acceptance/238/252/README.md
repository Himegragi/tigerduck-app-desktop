# #252 移除筆友

請並排檢視三種操作。當匯入的課表和筆友都叫 Penny 時，能否從標題和說明分辨哪一項只移除這台電腦上的副本、哪一項會結束雙方配對，以及哪一項會保留配對？

| 語言 | 移除課表 | 移除筆友 | 暫停分享 |
| --- | --- | --- | --- |
| 繁體中文 | [![移除課表「Penny」](after/zh-Hant-copy-dialog.png)](after/zh-Hant-copy.png) | [![移除筆友「Penny」](after/zh-Hant-end-dialog.png)](after/zh-Hant-end.png) | [![關閉同步時保留配對](after/zh-Hant-pause-dialog.png)](after/zh-Hant-pause.png) |
| English | [![Remove class table Penny](after/en-copy-dialog.png)](after/en-copy.png) | [![Remove pen pal Penny](after/en-end-dialog.png)](after/en-end.png) | [![Pause sharing and stay paired](after/en-pause-dialog.png)](after/en-pause.png) |

點選確認框可開啟完整畫面。下表另列出進入兩個移除操作的選單。

| 人物選單 | 繁體中文 | English |
| --- | --- | --- |
| 匯入的課表 | [移除課表](after/zh-Hant-copy-menu.png) | [Remove class table](after/en-copy-menu.png) |
| 筆友 | [移除筆友](after/zh-Hant-end-menu.png) | [Remove pen pal](after/en-end-menu.png) |

## 確認移除筆友後

修改前（`2d7c89a65644a7e7e7a25d39fb4606b9d06ebf76`），確認框會留在畫面上，直到後端回覆。依 2026-12-30 的決定，按下「移除」後立即關閉確認框。等待期間可切換到「更多」，再從那裡開啟課表。回到 Penny 的共享課表時，仍能重新命名，但無法再次送出「移除筆友」。

| 語言 | 等待時切換畫面 | 回到 Penny 的選單 | 後端拒絕移除 |
| --- | --- | --- | --- |
| 繁體中文 | [開啟「更多」](after/zh-Hant-navigate.png) | [「移除筆友」暫時停用](after/zh-Hant-pending.png) | [無法移除筆友](after/zh-Hant-refused.png) |
| English | [Open More](after/en-navigate.png) | [Remove pen pal is disabled](after/en-pending.png) | [Couldn't remove the pen pal](after/en-refused.png) |

這六張畫面取自 Linux x64 的 Electron 測試版（`42af87cc201150f5a6c9cd9c6b00327a5e540208`）。模擬服務先保留一筆移除請求，等選單重新開啟後才回覆失敗。畫面上方的密碼儲存提示來自測試環境。

## 等待移除 Penny 時切換到 Hana

依[負責人的決定](https://github.com/Himegragi/tigerduck-app-desktop/issues/252#issuecomment-8221972931)，等待回覆時，所有筆友的「移除筆友」都暫時停用。仍可重新命名或移除匯入的課表。請比較 Hana 選單中的「重新命名」和「移除筆友」。

| 語言 | 等待移除 Penny | 後端拒絕移除 Penny |
| --- | --- | --- |
| 繁體中文 | [Hana 的「移除筆友」暫時停用](after/zh-Hant-hana-pending.png) | [Hana 的「移除筆友」恢復可用](after/zh-Hant-hana-ready.png) |
| English | [Remove pen pal is disabled for Hana](after/en-hana-pending.png) | [Remove pen pal is available again for Hana](after/en-hana-ready.png) |

這四張畫面取自 Linux x64 的 Electron 測試版（`ee04e154d4b54f2abbe51afd226436c5de9cba9a`）。模擬服務回覆失敗後，Hana 的選單仍開著，回到 Penny 的課表才顯示失敗提示。若移除成功，其他筆友的移除操作也會恢復。

## 操作結果

- 移除課表只刪除匯入的本機副本。沿用 [#251](../251/README.md) 的官方標題，標題帶入暱稱，沒有明寫「僅限這台電腦」。
- 移除筆友會讓雙方都無法再查看彼此的共享課表。取消不送出請求。後端確認時，若仍在查看該筆友的課表，就切回自己的課表。若已切換畫面，則留在目前的畫面。同名副本仍在。另一位學生同步後，原本開啟的課程明細也會關閉。
- 移除失敗時會保留配對。若已切換畫面，回到該筆友的課表時才顯示提示。關閉提示後可從「更多操作」再試一次。
- 在 TigerSync 關閉「同步課程資訊」時，沿用 [#218](../../222/218/README.md) 的說明。暫停分享仍保留配對。新增筆友及管理分享權限仍在手機操作，配對碼沿用 [#217](../../222/217/README.md) 的提示。

## 比對依據

原有三種操作的確認框和人物選單取自 Windows x64 的 Electron 測試版（`574b1f9e68f1a2a0bf3ba6dac35e4326c9b94ed4`），使用模擬學校、筆友、TigerSync 和測試用課表分享碼。畫面取自實際操作，兩種語言都使用[官方翻譯 526fc579](https://github.com/tigerduck-app/app-translation/tree/526fc57990187dd0534c391243b5ab39eb88ad86)。課表右上角的同步狀態涵蓋其他服務，這次模擬僅涵蓋驗收所需項目。裝置識別碼由測試設定檔產生。本次比對 Mac 原始碼，未使用 Mac 實機、正式帳號或正式服務。

- [Mac 4.2.17 工具列](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacClassTableToolbar.swift#L97-L125)依[課表類型](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Sharing/ClassTableSwitcher.swift#L117-L150)區分移除課表及移除筆友。[確認框](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Components/ClassTablePersonDialogs.swift#L23-L46)顯示暱稱、雙方受到的影響、取消及移除按鈕。
- [確認移除](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/ShownPersonModel.swift#L70-L79)後，[背景請求](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Stores/PenPalChanges.swift#L117-L129)處理期間停用移除操作，失敗時另行提示。
- [配對異動](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Stores/PenPalChanges.swift#L36-L55)和[網路請求](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/PenPals/PenPalClient.swift#L51-L53)使用配對識別碼。[後端 v4](https://github.com/tigerduck-app/tigerduck-backend/blob/bcf2f042ce55c0ac57e331cb55e2d12a684d4b2a/docs/api-v4.md#L135)確認後，清除名單的版本標記並重新讀取。
