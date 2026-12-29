# #262 學校已登入，TigerDuck 暫時連不上

請對照同一位學生在兩個時點的首頁。學生能否看出學校登入已成功、哪些功能仍可用，以及 TigerSync 會自動重試？此項待專案負責人確認。

| 語言 | TigerDuck 第二次登入失敗 | 恢復連線並再同步一次 |
| --- | --- | --- |
| 繁體中文 | [連線失敗](after/zh-TW-outage.png) | [連線恢復](after/zh-TW-recovered.png) |
| English | [Connection failed](after/en-US-outage.png) | [Connection restored](after/en-US-recovered.png) |

畫面取自 Windows x64 上的 Electron 45.5.0 測試版，英文畫面的程式與測試版本為 `b902918b3b2cc09ecb19fb703297d1eba37a1ccf`。繁中畫面以 `0e6a4b7d35f57d2f202083233efb1eb7be70237c` 重拍，採用 #251 的「忽略」標籤，連線提示維持原文。學校、Moodle 和 TigerDuck 都使用本機模擬服務及虛構資料。重拍時將 `TIGERDUCK_OUTAGE_EVIDENCE` 設成暫存目錄，執行 `npm run build:test` 和 `npx playwright test tests/backend-outage.spec.ts --project=desktop --no-deps --workers=1`。

學生在第一次故障時忽略「Graph traversal」。五分鐘後再試仍失敗，作業留在「忽略」清單。再過五分鐘，登入成功，模擬服務收到一次忽略修改。下一次同步有查詢版本，沒有重送修改。畫面保留學校登入狀態，連線提示隨同步恢復而消失。

## 判讀依據

- [Mac 登入畫面](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacLoginView.swift#L181-L190) 依 [學校登入結果](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Account/SchoolAccountSignIn.swift#L30-L57) 進入 App。[後端重試](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Account/BackendSignIn.swift#L14-L23) 間隔五分鐘。[同步流程](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/Sync/FullSyncRunner.swift#L118-L121) 在沒有登入時跳過，恢復後再送待處理的修改。此處只比對 Apple 4.2.17 原始碼。
- #239、#262 要求顯示服務狀態。官方翻譯的「登入失敗」容易讓學生重輸正確的學校密碼，且未說明仍可使用的功能。暫存鍵 `desktop_backend_unavailable` 涵蓋 51 個來源語系。官方收錄同用途文字後移除暫存。
- 依 ADR 0002，沒有安全保險箱時仍可登入，學校密碼不保存。依 [#233 決議](https://github.com/Himegragi/tigerduck-app-desktop/issues/233#issuecomment-8059377463) 和 #239，確認遠端撤銷後清除密碼、個人資料及未同步的修改，回到登入頁。主動登出仍會為同一位學生保留課表顯示偏好。

正式後端、手機遠端登出及 Linux 實機驗收仍須另外進行。
