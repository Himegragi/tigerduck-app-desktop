# 討論列表與已讀時機（#259）

## 待專案負責人確認

這是 Windows 上的 TigerDuck 桌面版，使用模擬 Moodle 資料。本次未在 Mac 實機測試，也沒有 Mac 截圖。依專案負責人選擇，先用桌面版實際畫面對照 Mac 的 [4.2.17 原始碼](https://github.com/tigerduck-app/tigerduck-app/tree/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck)。請確認下列畫面是否資訊齊全，閱讀順序和版面是否合適。

## 桌面版實際畫面

同一組模擬資料在兩個語言設定下的討論列表。課名、作者和貼文沿用 Moodle 提供的文字。

| 繁體中文 | 英文 |
| --- | --- |
| ![繁體中文討論列表](after/zh.png) | ![英文討論列表](after/en.png) |

[搜尋 B123 無結果的畫面](after/empty.png)

## 同一筆資料要比對的地方

請使用 [Electron 案例](../../../../tests/moodle-forums.spec.ts)「forum cards put pinned discussions first」的 `discussions` 陣列。保留模擬回應的順序和時間戳記，確認 Mac 和桌面版都按下列順序顯示。

| 討論串 | 臺北日期 | 檢查項目 |
| --- | --- | --- |
| Lab instructions（11） | 2024/01/02 | 較舊但置頂，顯示未讀點、迴紋針、兩行內文、Renée Lin 和 7 則回覆。發文日為 1 月 1 日。 |
| Office hours（12） | 2024/01/05 | 未置頂中最近更新，顯示陳老師和 1 則回覆，沒有附件圖示。 |
| Study groups（13） | 2024/01/04 | 沒有作者、附件和回覆，不留空白頁尾。 |

搜尋 `renee` 或在兩行以外的 `courtyard` 都應只留下第一筆。搜尋學號前綴 `B123` 應找不到討論串。進入第一筆後返回，原查詢和焦點應保留。這組資料只用於檢查列表與搜尋。

## 保留的差異與限制

- 依 ADR 0004 保留桌面版原有的回覆提示，說明如何用右鍵在 Moodle 開啟討論。用桌面版既有的搜尋無結果文字取代 SwiftUI 的系統搜尋空畫面。圖示採用 Lucide，字型、焦點框和按鍵沿用桌面版。
- Mac 使用系統的在地化搜尋。桌面版和教材搜尋一樣，依目前語言轉換大小寫並移除組合附加符號。未逐語系驗證兩個平台的搜尋結果。
- 舊快取沒有最後修改時間時，改用發文時間。兩者都沒有時不顯示日期。Mac 的伺服器資料模型要求這兩個時間。
- 桌面版在 Moodle 接受標讀後才清除列表的未讀提示。Mac 先在本機清除，再傳送要求。若 Moodle 拒絕標讀，桌面版保留未讀提示，等下次開啟再送。請一併確認這項差異。

## Mac 4.2.17 的依據

以下路徑從 `swift/TigerDuck/` 起算。

- `Platform/Mac/MacCourseDetailOverlay.swift:17–24` 使用共用課程面板。`Features/CourseMoodle/MoodleForumsView.swift:67–81` 在一般討論區開啟卡片頁尾。
- `School/Moodle/MoodleForumService.swift:118–140` 區分發文和最後修改時間。`Stores/Moodle/MoodleCourseForums.swift:56–68` 與 `MoodleCourseValues.swift:16–21` 先排置頂，再按修改時間及編號由新到舊。`Support/Extensions/Date+Formatting.swift:17–25,41–49,62` 以臺北時間顯示今天的時分、今年的月日或往年的年月日。
- `Features/CourseMoodle/MoodleDiscussionCard.swift:17–85,87–147` 的首行有未讀點、置頂圖示、標題、附件圖示及日期。標題和預覽各至多兩行。頁尾有作者及大於零的回覆數。`MoodleScreenParts.swift:74–98` 以名字的第一個字作為頭像。
- `Features/CourseMoodle/MoodleDiscussionsView.swift:3–10,30–66,106–114` 搜尋標題、預覽和顯示姓名，並提供「在 Moodle 開啟」選單。
- `Features/CourseMoodle/MoodleDiscussionView.swift:46–69` 與 `Stores/Moodle/MoodleCourseForums.swift:97–117,126–144` 在每次開啟後，等文章讀取成功且討論串仍在畫面上才標讀。讀取失敗可重試，重新整理只更新文章。離開再進入才重新標讀。
