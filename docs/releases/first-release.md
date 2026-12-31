# TigerDuck 桌面版第一版的發行準備

這份計畫記錄第一版的發行條件。實際進度由 [#11](https://github.com/Himegragi/tigerduck-app-desktop/issues/11) 和相關工作單追蹤。CI 與合併前的要求見[驗證規範](../agents/local-verification.md#full-verification-in-ci)。

| 階段 | 驗收重點 |
| --- | --- |
| 開發與整合 | 整理 CI、對齊 Mac 版、準備授權與文件。同步向上游貢獻後端修改並提議翻譯分組。 |
| 開發完成 | 完成正式後端與跨裝置驗收，取得圖示使用同意或採用專屬圖示，完成測試與程式碼審查。 |
| 首次正式打包前 | 將現有儲存庫移交至 `tigerduck-app/tigerduck-app-desktop`，維持公開。切換下載與更新網址，重新驗證 CI 與 Greptile。 |
| 發行候選版 | 同一提交通過必要檢查、Greptile 5/5 及各平台驗收。自動建立發行草稿，由專案負責人確認後發布。 |
| 發布後 | 驗證未登入 GitHub 也能下載，並從較低版本透過正式來源實際更新。 |
| 正式對外推廣前 | 完成 Windows 程式簽章與更新簽章驗證。 |

## Mac 版比對基準

依 [ADR 0004](../adr/0004-match-the-mac-app.md)，第一版比對 [Apple 4.2.17 的 Mac 程式碼](https://github.com/tigerduck-app/tigerduck-app/tree/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac)。後續新增的功能排到下一版，重大錯誤及相容性問題另行評估。

## 第一版必須完成

- 依 [ADR 0005](../adr/0005-completed-marks-to-ignored.md) 轉換舊作業個人標記。保留忽略單份作業、取消忽略及忽略整門課的操作。
- 在「同步課程資訊」下以「同步內容」作為區段標題。[課程顏色與自訂課程名稱隨「課表」一起同步](https://github.com/tigerduck-app/tigerduck-app/commit/da7c80c5931e6caa1a88eb254a995ba3cd82d4e2)，移除兩個獨立開關。這取代 [#66](https://github.com/Himegragi/tigerduck-app-desktop/issues/66) 中課名可獨立同步的決定。升級時若學生曾單獨關閉其中一項，第一次恢復該項同步前先比對本機與雲端，有差異時讓學生選擇保留哪一方。
- 「課表」開啟時才顯示「作業」開關。關閉「課表」會暫停作業同步，重開時保留原先的「作業」選擇。關閉「作業」會同時停用單份作業標記與整門課忽略設定的同步。
- 新增筆友仍在手機操作。依 [Mac 課表選單](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacClassTableToolbar.swift#L97-L125)，桌面版可在明確確認後「移除筆友」，結束雙方配對。這是 [#216](https://github.com/Himegragi/tigerduck-app-desktop/issues/216) 限制配對管理的例外。「移除課表」只刪除匯入的本機副本。暫停分享仍保留配對。
- 依 [#236](https://github.com/Himegragi/tigerduck-app-desktop/issues/236) 優先驗證教材中的純文字網址並移除 Moodle 憑證參數，補齊討論列表資訊與已讀行為，對齊作業清單的更新時機及已存資料的顯示。

## 正式後端與跨裝置驗收

Windows 和 Linux 在同一個穩定版發行。等待 [#38 後端支援被動裝置](https://github.com/Himegragi/tigerduck-app-desktop/issues/38) 和 [#39 桌面版註冊](https://github.com/Himegragi/tigerduck-app-desktop/issues/39) 期間，仍可依合併規範整合程式碼並提供測試版。正式發行前，兩個平台都要通過以下驗收。

- 在 Windows 和 Linux 分別實測學校登入與正式 TigerDuck 後端登入。確認手機「我的裝置」能辨識電腦，重開桌面版不會建立重複裝置，從桌面版登出後該裝置會移除。另以後端測試確認被動裝置不接收提醒、公告或即時動態推播。
- 從手機遠端登出電腦，確認桌面版下次連線並確認撤銷後清除已儲存的密碼和本機個人資料，回到登入畫面。沿用 [#233 的撤銷決定](https://github.com/Himegragi/tigerduck-app-desktop/issues/233#issuecomment-8059377463)。
- 兩個桌面平台至少各與 iOS 實測課表、課名、顏色及作業忽略狀態的雙向同步，另驗證筆友共享課表更新和移除筆友。Android 也納入驗收計畫。真實帳號測試獨立於一般 PR 的 CI 執行。

### 後端暫時無法使用

學校登入成功後仍可進入桌面版，繼續向學校讀取課表、Moodle 作業與成績。提示學生 TigerDuck 後端連線失敗，避免誤判為學校密碼錯誤。暫停依賴後端的功能，保留待同步修改，連線恢復後再同步。暫時斷線不觸發遠端登出的清除流程。

### 後端貢獻與部署

專案負責人已向官方確認，可由桌面版團隊貢獻後端修改。依[上游貢獻指南](https://github.com/tigerduck-app/tigerduck-backend/blob/dev/README.md#貢獻)，分兩個 PR 送往 `tigerduck-app/tigerduck-backend` 的 `dev` 分支。各自附上測試結果，說明既有手機使用者會看到哪些改變，並連回桌面版對應工作。上游負責審查、合併與部署，部署後由桌面版團隊完成正式環境驗收。

1. **被動裝置（#38，穩定版發行前完成）**　讓登入及裝置註冊接受 Linux，附上可重跑的 Alembic 資料庫遷移。測試 Windows 和 Linux 不帶推播權杖的註冊、排除推播，以及移除裝置後撤銷登入。
2. **首頁問候語（可延後）**　讓 `/v4/app-home` 接受 `windows` 與 `linux`，測試兩個平台適用的問候語規則。桌面版持續回報實際平台，沿用 [#205](https://github.com/Himegragi/tigerduck-app-desktop/issues/205) 的七天快取與內建問候語。上游支援後驗證日期、時段和節日規則。

## 翻譯與用詞

- 桌面版以通過相容性驗證的最新官方翻譯為準。Mac 功能比對基準仍固定在 Apple 4.2.17。自動偵測翻譯庫更新，以獨立 PR 更新固定版本，通過 CI 與審查後才合併。若新版不相容，先保留上一個通過驗證的版本。
- 向官方維護者提議新增 Windows 與 Linux 共用的 `desktop` 分組，共通文字仍放在 `shared`。分組與產生器的變更需要上游同意。等待期間沿用 `shared`、指定的 `apple` 文字與必要的暫存翻譯，第一版發行不以新增分組為前提。
- 優先重用官方翻譯。缺少必要的桌面版文字時，依 [app-translation 的貢獻流程](https://github.com/tigerduck-app/app-translation/blob/main/CONTRIBUTING.md) 先與維護者討論，再送翻譯 PR。等待收錄期間可以在桌面版暫存，逐項記錄理由。採用已收錄該字串的翻譯版本時同步移除暫存。
- 支援官方全部 51 個來源語系與適用的地區別名。暫存字串也要譯齊，以繁體中文和英文為主要畫面驗收語言。CI 檢查缺漏、重複字串、格式參數及未翻譯的英文，保留 TigerSync 等指定原文。
- 介面、文件與 GitHub Issues 使用[詞彙表](../../GLOSSARY.md)的用語，並區分筆友的共享課表與透過課表分享碼匯入的副本。

### 翻譯庫更新紀錄

桌面版現已固定在 `526fc579`。以下是更新前的盤點，列出的處理項目已完成（[#251](https://github.com/Himegragi/tigerduck-app-desktop/issues/251)、[#253](https://github.com/Himegragi/tigerduck-app-desktop/issues/253)、[#254](https://github.com/Himegragi/tigerduck-app-desktop/issues/254)），現況見[更新紀錄](../acceptance/238/251/README.md)。

桌面版 `fe709505` 當時固定在 `9c3731a5`。首次更新候選為 [`526fc579`](https://github.com/tigerduck-app/app-translation/tree/526fc57990187dd0534c391243b5ab39eb88ad86)。就桌面版當時引用的 560 個鍵而言，它與 [Apple 4.2.17 採用的翻譯](https://github.com/tigerduck-app/app-translation/tree/674e328ac8749d63c7a5c1d1b4068d4a1e2fc696) 在 51 個來源語系的文字和缺漏均相同。當時列出兩版都需先處理下列項目，再驗證建置及畫面。

- 隨作業標記遷移移除四個舊文字鍵。匯入副本的選單與確認對話框改用「移除課表」相關文字，取代兩個舊鍵。
- 移除官方已收錄的三個暫存鍵 `action_turn_off`、`bulletin_sign_in_required_message` 和 `sync_off_pen_pals_title`，避免重複檢查失敗。
- 其餘九句若全部保留，51 個來源語系共 459 筆，當時只有 70 筆有對應語系的文字。先查是否能重用官方用語，再補齊缺漏。驗收時檢查各語系原始資料，避免英文替代文字掩蓋缺漏。

## 查證結果

#236 的公告未讀數問題與課程大綱的重讀時機已查證，兩項都在第一版修正（[#278](https://github.com/Himegragi/tigerduck-app-desktop/issues/278)、[#276](https://github.com/Himegragi/tigerduck-app-desktop/issues/276)）。

## 授權、文件與圖示

- 桌面版採用 [GNU AGPL-3.0](https://opensource.org/license/agpl-3.0)。發行時附上授權全文、著作權資訊、該版本對應的原始碼與建置說明，列明共用資源的固定版本及第三方授權。
- 提供繁體中文與英文 README，說明支援平台、安裝、功能限制、開發環境、貢獻流程、桌面版與官方 TigerDuck 的關係，以及本機資料保存與隱私。依實際移交狀態標示維護者。
- 「關於」中的問題回報連至桌面版自己的 GitHub Issues。原始碼清單加入桌面版，保留現有官方專案連結。
- 桌面版採用專屬的原創圖示，已由專案負責人核准（[#268](https://github.com/Himegragi/tigerduck-app-desktop/issues/268)）。Windows 11 ARM64 實機的圖示仍待驗收。後端貢獻的共識未涵蓋圖示授權。

## 移交組織

第一版開發完成後、首次正式打包前，將現有的 `Himegragi/tigerduck-app-desktop` 移交至 GitHub 組織 `tigerduck-app`。保留儲存庫名稱 `tigerduck-app-desktop`，可見性維持 **Public**。學生無須登入 GitHub 即可下載正式版本、取得對應原始碼及自動更新。

### 移交驗收清單

移交步驟與核准條件以[移交指引](repository-transfer.zh-TW.md)為準。

- [ ] 移交前沿用現有儲存庫追蹤工作。移交後確認 `tigerduck-app/tigerduck-app-desktop` 公開可讀，核對工作單、指派、PR 與發行紀錄。
- [ ] 更新 Git 遠端、問題追蹤說明、README、下載頁、「關於」及測試所用連結。問題回報指向組織儲存庫的 `/issues`，下載頁指向 `/releases`。
- [ ] 核對組織內的 GitHub Actions、Greptile、分支保護與發行權限。切換網址後重新執行必要檢查，確認 Greptile 的 5/5 對應最新提交。
- [ ] 正式打包時，確認 Windows x64、Windows ARM64 與 Linux x64 套件內的更新來源均為 `https://github.com/tigerduck-app/tigerduck-app-desktop/releases/latest/download/`。
- [ ] 發布後，依[發布與驗收順序](#發布與驗收順序)實測公開下載及更新。若有測試包使用原儲存庫網址，另驗證重新導向。避免在原位置建立同名儲存庫，以保留[GitHub 的重新導向](https://docs.github.com/en/repositories/creating-and-managing-repositories/transferring-a-repository)。

## 打包與更新

依 [#41](https://github.com/Himegragi/tigerduck-app-desktop/issues/41)、[#42](https://github.com/Himegragi/tigerduck-app-desktop/issues/42) 與 [#43](https://github.com/Himegragi/tigerduck-app-desktop/issues/43)，桌面版獨立編號，首個穩定版為 `v1.0.0`。舊測試版 `v1.0.0-test.1` 內建的更新網址已失效，發行說明須提醒使用者手動重新安裝。

### 第一版平台驗收

| 平台 | 第一版要求 |
| --- | --- |
| Windows 11 x64 | 本機實測及 CI |
| Windows 11 ARM64 | 原生 ARM64 CI 驗證安裝、啟動、移除及更新 |
| Windows 10 | 第一版允許未實測，若未測須在下載頁及發行說明揭露 |
| Linux x64 | 原生 Linux 執行環境及 CI，含有、無密碼保險箱的情境 |
| Linux ARM64 | 第一版不支援 |

這份表格取代第一版先前的 Windows 實機免驗範圍。安裝器變更後須重新驗證受影響的平台。

內部測試版和首個公開穩定版的 Windows 安裝檔可暫不簽章。下載頁須揭露未簽章的限制及 SmartScreen 警告。正式對外推廣前，須完成 Windows 程式簽章，並驗證更新程式會檢查發行者簽章。

### 發布與驗收順序

1. 確認必要功能、後端及跨裝置驗收通過，儲存庫已完成移交。以組織儲存庫內同一個經審查的提交產生 Windows x64、Windows ARM64 與 Linux x64 套件，完成各平台的安裝與更新驗收，記錄提交版本和測試結果。
2. 自動建立 GitHub Release 草稿，附上三個套件、Windows 的兩份 blockmap、三份更新清單、版本說明、安裝指引及對應原始碼連結。由專案負責人檢查並確認後，才發布為最新穩定版。
3. 發布後以未登入 GitHub 的環境驗證套件與更新清單均可下載。在三個平台使用指向正式更新網址的內部低版本測試包，確認能下載、套用並啟動 `1.0.0`。舊的 `v1.0.0-test.1` 不適用這項驗收。

### 整合版驗證紀錄

以下只適用於 [PR #1](https://github.com/Himegragi/tigerduck-app-desktop/pull/1) 的 `fe709505`。發行候選提交仍須重新驗證。

- [Windows x64 與 ARM64](https://github.com/Himegragi/tigerduck-app-desktop/actions/runs/52546078646) 和 [Linux x64](https://github.com/Himegragi/tigerduck-app-desktop/actions/runs/52546078643) 的打包與本機更新測試通過。正式 GitHub 更新來源尚未驗收。
- [當次 PR 測試](https://github.com/Himegragi/tigerduck-app-desktop/actions/runs/52546078642) 的 Windows 工作在切回預設後端後未觀察到預期的已登入請求，Linux 工作已取消。另一次 [push 測試](https://github.com/Himegragi/tigerduck-app-desktop/actions/runs/52546069994) 的 Windows 工作通過。

後續 [`8f6912e0`](https://github.com/Himegragi/tigerduck-app-desktop/commit/8f6912e008c63c9ba0b7cfde1e4c61fc65fda9e1) 已調整測試時序，Linux 檢查時限也已延長。驗收時以最新候選提交的實際結果為準。

## 可以延後

保留 #236 的檔案圖示、附件排列、空檔大小文字和選單順序，以及 [#233](https://github.com/Himegragi/tigerduck-app-desktop/issues/233) 的右鍵選單捲動行為。捲動行為待 Mac 實機確認。
