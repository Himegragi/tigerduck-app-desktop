# #261 課程大綱重讀

比對 Mac 上的 TigerDuck App 4.2.17（`792ed2c80d52b644b22dc8e9cf93227036018a3e`）與桌面版 `8f6912e008c63c9ba0b7cfde1e4c61fc65fda9e1`。請求以相同學期、課號和語言為準。Mac 的數字是釘選原始碼推導的應用程式層查詢數，實際 HTTP 傳輸仍取決於系統 URL 快取與連線，尚缺 Mac 實機封包紀錄。

| 情境 | 桌面版 | Mac 4.2.17 |
| --- | --- | --- |
| 線上首次開啟課程面板 | 發出一次大綱請求，有內容才顯示入口 | 發出一次大綱查詢，有內容才顯示入口 |
| 保持面板開啟，進入大綱、返回、再進入 | 沿用面板已載入的資料，增加 0 次請求 | 沿用面板已載入的資料，增加 0 次查詢 |
| 關閉面板後再開，已有成功結果 | 增加 1 次請求，等結果回來才顯示入口 | 讀取當前程序的快取，增加 0 次查詢 |
| 已讀取成功，離線後關閉面板再開 | 嘗試 1 次請求，失敗後入口消失 | 當前程序有快取即可看到大綱，增加 0 次查詢 |
| 冷啟動後離線首次開啟 | 嘗試 1 次請求，失敗時沒有入口 | 空快取時嘗試 1 次查詢，失敗時沒有入口 |

Mac 在開啟課程面板時掛載 `CourseDetailSheet`，關閉時撤下（`Platform/Mac/MacCourseDetailOverlay.swift:8–37`）。共用面板的工作依學期、課號讀取大綱，成功且有內容才顯示按鈕，點擊則把已載入的大綱帶進路由（`Features/ClassTable/Components/CourseDetailSheet.swift:64–67`、`:86–90`、`:122–147`）。`Stores/CourseLookup.swift:7–9` 將查詢交給 `School/NTUST/CourseLookupService.swift:58–80`。後者依學期、課號及語言，以無期限的 `SharedAnswers` 保留成功結果，包括空結果。記憶體快取會共用進行中的查詢，請求拋錯則不寫入（`Support/Concurrency/SharedAnswers.swift:6–20`，以上路徑相對於 `swift/TigerDuck/`）。

桌面版在面板的 effect 查詢（`src/renderer/features/timetable/CourseDetailPanel.tsx:250–268`），只在取得結果時顯示大綱入口（`:385`、`:431–433`）。主程序用目前語言呼叫學校查詢（`src/main/ipc.ts:1511–1517`），每次都交給同一個 HTTP 請求路徑（`src/main/timetable/course-selection.ts:47–62`）。既有 `tests/course-syllabus.spec.ts` 涵蓋成功、返回課程面板、空大綱。重開請求數與離線顯示另用同一個模擬學校端點計數。

Mac 的快取比對適用於正常往前的系統時間。時鐘調回快取時間之前，通用的更新策略會重新查詢（`Persistence/FreshnessPolicy.swift:11–15`）。

獨立的 Linux Electron 執行使用 `bfe5a151c03440b19104e7fce3d7ec3822e4f4c3` 和模擬學校端點。第一次開啟 Physics 課程面板時，在同一面板進入大綱兩次，端點只收到 1 次請求。線上重開面板，合計 2 次且大綱仍可查看。切斷大綱端點後重開，合計 3 次且入口消失。重現程式與原始輸出見驗收證據 `observation261/course-syllabus-261.spec.ts` 和 `observation261/results.log`。

## 學生影響與建議

學生在同一個工作階段重開課程面板，會等學校再次回應。若剛看過的大綱遇上斷線，入口也會消失。負責人已決定納入第一版修正。建議依學期、課號及語言保存程序內快取，驗收涵蓋離線重開和連線失敗後重試。
