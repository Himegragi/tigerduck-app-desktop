# 在原始資料驗證桌面版翻譯

正式建置與 PR 的 **Check source translations** 使用相同的驗證器。驗證器先讀取 51 個來源語系，再產生地區別名。暫存文字使用對應語系的資料。挪威文的 `no → no` 是上游設定的自我別名，仍須有來源檔。

## 保留原文

`scripts/shared-english-translations.json` 記錄官方版本 `526fc57990187dd0534c391243b5ab39eb88ad86` 中與英文相同的既有文字。保留 TigerDuck、TigerSync、Moodle、校方科系代碼、技術縮寫、純格式字串及各語系原本使用的同形字詞，例如 Orange 或 OK。每筆例外鎖定鍵、文字和既有語系。部分句子中的漏譯與翻譯語意由譯者審查。

## 驗收入口

- `node scripts/check-translations.mjs` 是 PR 的來源驗證命令。
- `npm run test:verifier` 使用獨立副本注入缺語系、缺鍵、空白、重複鍵、重複暫存及官方文字、參數變動、英文原文與不合法別名。每個副本修正後再跑相同命令。資源候選測試驗證合併基準及暫存淘汰。
- `tests/build-localizations.spec.ts` 透過正式建置驗證拒絕重複翻譯，並檢查語系產出。
- `tests/localization.spec.ts` 驗證英文選擇、繁體中文地區別名、系統語系選擇與英文回退。

## Mac 4.2.17 比對

在 `792ed2c80d52b644b22dc8e9cf93227036018a3e`，`swift/TigerDuck/Platform/Mac/MacGeneralSettingsView.swift` 提供應用程式語言選擇與跟隨系統。`swift/TigerDuck/App/LanguageManager.swift` 使用 Bundle 的語系並以英文為預設。`swift/Packages/TigerDuckCore/Sources/TigerDuckCore/AppLanguage.swift` 使用選定的 lproj 與系統文字回退。桌面版在建置階段驗證原始資料，執行時仍提供系統語系回退。
