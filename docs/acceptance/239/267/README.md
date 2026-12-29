# 桌面版說明與問題回報入口（#267）

請對照[繁體中文說明](../../../../README.md)與[英文說明](../../../../README.en.md)，確認讀者可以在下載前辨識維護者、支援架構、未簽章風險與實測範圍，登入前能了解資料的保存與清除方式。

| 語言 | 版本與問題回報 | 展開原始碼清單 |
| --- | --- | --- |
| 繁體中文 | ![關於與回報入口](after/zh-TW-about.png) | ![桌面版原始碼與目前 App 標記](after/zh-TW-source.png) |
| English | ![About and feedback](after/en-US-about.png) | ![Desktop source and Current app badge](after/en-US-source.png) |

在 Windows 的 Electron 視窗中跳過登入，按 `Ctrl+,`，開啟「關於」並展開「查看原始碼」。[Electron 測試](../../../../tests/about-settings.spec.ts)會比對應用程式版本，並記錄交給系統瀏覽器的網址。移交前，回報應開啟[桌面版 Issues](https://github.com/Himegragi/tigerduck-app-desktop/issues)，「目前 App」應開啟[桌面版原始碼](https://github.com/Himegragi/tigerduck-app-desktop)。兩份說明的末節列出移交後應切換的網址。

依 [Mac 4.2.17 的「關於」](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacAboutSettingsView.swift#L16-L44)保留連結順序及預設收起的清單，沿用[目前 App 標記](https://github.com/tigerduck-app/tigerduck-app/blob/792ed2c80d52b644b22dc8e9cf93227036018a3e/swift/TigerDuck/Platform/Mac/MacAboutSettingsView.swift#L104-L125)。依 #239、#267，桌面版用自己的版本號與問題回報入口，組織下方新增桌面版，保留其餘官方專案。
