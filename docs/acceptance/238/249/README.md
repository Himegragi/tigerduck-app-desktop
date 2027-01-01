# #249 · 課表同步 / Class table sync

請檢視「課表」是否足以讓學生知道課程顏色與自訂課程名稱也會同步，以及衝突時哪份資料會留下。請由產品負責人判斷。

Can students tell that Class table includes course colours and custom names, and which version each conflict action keeps? This decision is open for owner review.

| 畫面 / Screen | 繁中 · 舊版 | 繁中 · 新版 | English · Before | English · After |
| --- | --- | --- | --- | --- |
| 同步內容 / Synced content | [設定](before/zh-Hant-settings.png) | [設定](after/zh-Hant-settings.png) | [Settings](before/en-US-settings.png) | [Settings](after/en-US-settings.png) |
| 暫停分享 / Pause sharing | [筆友提示](before/zh-Hant-pause.png) | [筆友提示](after/zh-Hant-pause.png) | [Pen pal alert](before/en-US-pause.png) | [Pen pal alert](after/en-US-pause.png) |
| 恢復同步 / Resume sync | [衝突](before/zh-Hant-conflict.png) | [衝突](after/zh-Hant-conflict.png) | [Conflict](before/en-US-conflict.png) | [Conflict](after/en-US-conflict.png) |
| 使用伺服器 / Use server | [課表](before/zh-Hant-table.png) | [課表](after/zh-Hant-table.png) | [Class table](before/en-US-table.png) | [Class table](after/en-US-table.png) |

## 檢視重點

- 「同步課程資訊」下的「同步內容」改為區段標題。「課表」同時控制課程、顏色和自訂名稱。只有開啟「課表」才會顯示「作業」。暫停課表同步時仍會記住作業開關的選擇（#250）。
- 舊圖關閉總開關，新圖只關閉「課表」。兩者都會先詢問最後一台分享裝置。取消會保留分享，確認只會暫停分享，重新開啟後仍是筆友。
- 舊版單獨停用的項目在首次恢復同步前也會檢查差異。對話框列出有差異的類別，沒有逐門預覽。「使用本機」保留藍色的 Software Design，「使用伺服器」會換成橘色的 Algorithms。選擇一次適用於所有列出的類別。

## Review notes

- Under Sync course information, Synced content becomes a section heading. Class table controls the roster, colours and custom names. Assignments appears only while Class table is on. Pausing Class table keeps the saved assignment choice (#250).
- The old example turns off the master switch. The new one turns off Class table alone. Both prompt on the last sharing device. Cancel keeps sharing active. Confirming pauses sharing and keeps the pairing for when sync resumes.
- Previously disabled fields also get a comparison before syncing resumes. The alert lists differing categories without a per-course preview. Use local keeps the blue Software Design course. Use server selects the orange Algorithms course shown in the last row. The decision applies to all listed differences.

## Reference

Windows Electron with synthetic school and TigerSync services. The original desktop revision is `8f6912e008c63c9ba0b7cfde1e4c61fc65fda9e1`. The two “pausing the class table” cases in `tests/pen-pal-sync-off.spec.ts` verified registration and reproduced the same final tables. The six settings, pause and conflict images were recaptured at `0e6a4b7d35f57d2f202083233efb1eb7be70237c` with the #251 catalog. The footer now refers to ignored assignments. The Mac reference is 4.2.17 at `792ed2c80d52b644b22dc8e9cf93227036018a3e`, under `swift/TigerDuck/`.

- `Platform/Mac/MacTigerSyncSettingsView.swift:25-36,69-83`, `Features/Settings/Components/SyncContentToggles.swift:12-18`, `Stores/Sync/SyncSwitches.swift:5-11` — section, class table switch and conflict actions.
- `Backend/Push/PushDeviceRequests+Preferences.swift:64-79` and `Backend/Sync/SyncPolicy.swift:18-25,40-50` — course preference fields and pending checks. The desktop keeps the single confirmed preferences request from #218 and includes the two derived fields in that request.
- `Features/Settings/Components/SyncOffQuestion.swift:38-41,58-77,86-89` — last sharing device, cancellation and sign-in checks. The approved #218 desktop wording makes the retained pairing explicit.
- `Backend/Sync/ReenableDifferences.swift:90-117` — the Mac colour comparison skips an empty server colour. Under #249 a local custom colour with no cloud value is also a difference, so the student can choose whether to keep it.
