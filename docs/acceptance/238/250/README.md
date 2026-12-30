# #250 恢復作業同步時選擇使用伺服器

以 Electron、模擬學校和 TigerSync 驗收。先從伺服器同步 Networks 的整門課忽略，再暫停作業同步。伺服器封存 Algorithms 的一份作業，並從課表快照移除原學期。重新開啟「作業」後，衝突視窗出現時，首頁仍保留原本的忽略狀態。

選擇「使用伺服器」會清除各學期原有的本機整門課忽略設定，再套用快照中有覆蓋範圍的伺服器設定。Networks 作業回到未完成清單，Algorithms 作業依伺服器記錄保持忽略。測試檢查套用當次、下一輪同步及重開應用程式後的作業清單與模擬服務收到的 PATCH 請求。

Mac 4.2.17 在選擇使用伺服器時先丟棄待送操作，再清空各學期整門課忽略的本機副本。一般合併以伺服器所列學期為範圍。此處依固定版本原始碼比對，Mac 實機尚待驗收。[ReenableAnswer.swift:22–46](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/Sync/ReenableAnswer.swift#L22-L46) [ReenableAnswer.swift:144–160](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/Sync/ReenableAnswer.swift#L144-L160) [CourseIgnoresReconciler.swift:47–56](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Backend/Sync/Reconcilers/CourseIgnoresReconciler.swift#L47-L56)

舊後端缺少整門課忽略欄位時，保留本機變更並延後聯合比較。資料補齊後，即使版本號相同也會重新比較。一般同步與尚未選擇時，保留伺服器課表未涵蓋學期的本機忽略。使用伺服器後所做的新修改依原編輯時間保留。

在基準 `5b26f0cec4102ea1b7568b44172387a00ad6a6fd` 上執行相同的回歸測試，衝突視窗關閉後，Networks 作業仍然隱藏。套用修正後，測試通過。下圖是 Windows x64 上重開應用程式並再同步一次的結果。[重開後的首頁](after/en-assignments-after-relaunch.png)
