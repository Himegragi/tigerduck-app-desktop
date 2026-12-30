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

## 操作結果

- 移除課表只刪除匯入的本機副本。沿用 [#251](../251/README.md) 的官方標題，標題帶入暱稱，沒有明寫「僅限這台電腦」。
- 移除筆友會讓雙方都無法再查看彼此的共享課表。取消不送出請求。後端確認後，畫面切回自己的課表。移除失敗會顯示提示，關閉提示後可從選單再試一次。同名副本仍在。另一位學生同步後，原本開啟的課程明細也會關閉。
- 在 TigerSync 關閉「同步課程資訊」時，沿用 [#218](../../222/218/README.md) 的說明。暫停分享仍保留配對。新增筆友及管理分享權限仍在手機操作，配對碼沿用 [#217](../../222/217/README.md) 的提示。

## 比對依據

在 Windows x64 執行 Electron 測試版（`574b1f9e68f1a2a0bf3ba6dac35e4326c9b94ed4`），使用模擬學校、筆友、TigerSync 和測試用課表分享碼。畫面取自實際操作，兩種語言都使用[官方翻譯 526fc579](https://github.com/tigerduck-app/app-translation/tree/526fc57990187dd0534c391243b5ab39eb88ad86)。課表右上角的同步狀態涵蓋其他服務，這次模擬僅涵蓋驗收所需項目。裝置識別碼由測試設定檔產生。本次比對 Mac 原始碼，未使用 Mac 實機、正式帳號或正式服務。

- [Mac 4.2.17 工具列](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacClassTableToolbar.swift#L97-L125)依[課表類型](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Sharing/ClassTableSwitcher.swift#L117-L150)區分移除課表及移除筆友。[確認框](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Features/ClassTable/Components/ClassTablePersonDialogs.swift#L23-L46)顯示暱稱、雙方受到的影響、取消及移除按鈕。
- [配對異動](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Stores/PenPalChanges.swift#L36-L55)和[網路請求](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/PenPals/PenPalClient.swift#L51-L53)使用配對識別碼。[後端 v4](https://github.com/tigerduck-app/tigerduck-backend/blob/bcf2f042ce55c0ac57e331cb55e2d12a684d4b2a/docs/api-v4.md#L135)確認後，清除名單的版本標記並重新讀取。
