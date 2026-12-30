# #262 學校已登入，TigerDuck 暫時連不上

本次將提示中的「成績」改成「歷年成績」，英文以「your school results in Scores」對應 Scores 入口。兩種語言在斷線時都顯示學校仍已登入，以及 TigerSync 會自動重試。恢復後提示消失。新版畫面待專案負責人確認。

| 語言 | TigerDuck 第二次登入失敗 | 恢復連線並再同步一次 |
| --- | --- | --- |
| 繁體中文 | [連線失敗](after/zh-TW-outage.png) | [連線恢復](after/zh-TW-recovered.png) |
| English | [Connection failed](after/en-US-outage.png) | [Connection restored](after/en-US-recovered.png) |

本次四張畫面取自 WSL Linux x64 上的 Electron 45.5.0 測試版，以 `2d7c89a65644a7e7e7a25d39fb4606b9d06ebf76` 套用兩份修補後重建，程式與測試內容對應提交 `6c0834c10564e01594b0834bf330cc7845811963`。學校、Moodle 和 TigerDuck 都使用本機模擬服務及虛構資料。重拍時將 `TIGERDUCK_OUTAGE_EVIDENCE` 設成暫存目錄，在 WSL 執行 `bash scripts/verify-linux.sh npm test -- --workers=1 --no-deps --project=desktop --forbid-only tests/backend-outage.spec.ts`。調整前的畫面來自 Windows，字型與問候語可能隨平台與擷取時間而異。

學生在第一次故障時忽略「Graph traversal」。五分鐘後再試仍失敗，作業留在「忽略」清單。再過五分鐘，登入成功，模擬服務收到一次忽略修改。下一次同步有查詢版本，沒有重送修改。畫面保留學校登入狀態，連線提示隨同步恢復而消失。

### 調整前的畫面

以下保留 f8f96830303920cbbe3e3e11799ad5ec0c30dda8 的版本，可對照舊提示與恢復後的首頁。

| 語言 | TigerDuck 第二次登入失敗 | 恢復連線並再同步一次 |
| --- | --- | --- |
| 繁體中文 | [連線失敗](https://github.com/Himegragi/tigerduck-app-desktop/blob/f8f96830303920cbbe3e3e11799ad5ec0c30dda8/docs/acceptance/239/262/after/zh-TW-outage.png) | [連線恢復](https://github.com/Himegragi/tigerduck-app-desktop/blob/f8f96830303920cbbe3e3e11799ad5ec0c30dda8/docs/acceptance/239/262/after/zh-TW-recovered.png) |
| English | [Connection failed](https://github.com/Himegragi/tigerduck-app-desktop/blob/f8f96830303920cbbe3e3e11799ad5ec0c30dda8/docs/acceptance/239/262/after/en-US-outage.png) | [Connection restored](https://github.com/Himegragi/tigerduck-app-desktop/blob/f8f96830303920cbbe3e3e11799ad5ec0c30dda8/docs/acceptance/239/262/after/en-US-recovered.png) |

原始英文畫面使用 `b902918b3b2cc09ecb19fb703297d1eba37a1ccf`。原始繁中畫面使用 `0e6a4b7d35f57d2f202083233efb1eb7be70237c`，採用 #251 的「忽略」標籤。

## 判讀依據

- [Mac 登入畫面](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacLoginView.swift#L181-L190) 依 [學校登入結果](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Account/SchoolAccountSignIn.swift#L30-L57) 進入 App。[後端重試](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Account/BackendSignIn.swift#L14-L23) 間隔五分鐘。[同步流程](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/Sync/FullSyncRunner.swift#L118-L121) 在沒有登入時跳過，恢復後再送待處理的修改。此處只比對 Apple 4.2.17 原始碼。
- #239、#262 要求顯示服務狀態。官方翻譯的「登入失敗」容易讓學生重輸正確的學校密碼，且未說明仍可使用的功能。暫存鍵 `desktop_backend_unavailable` 涵蓋 51 個來源語系。官方收錄同用途文字後移除暫存。
- 依 ADR 0002，沒有安全保險箱時仍可登入，學校密碼不保存。依 [#233 決議](https://github.com/Himegragi/tigerduck-app-desktop/issues/233#issuecomment-8059377463) 和 #239，確認遠端撤銷後清除密碼、個人資料及未同步的修改，回到登入頁。主動登出仍會為同一位學生保留課表顯示偏好。

正式後端、手機遠端登出及 Linux 實機驗收仍須另外進行。
