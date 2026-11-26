# 以 Electron 製作 TigerDuck 桌面版

TigerDuck 桌面版以 Electron 製作，不使用 Tauri。Tauri 借用作業系統內建的網頁元件：Windows 上是以 Chromium 為基礎的 WebView2，Linux 上卻是 WebKitGTK，同一套畫面要在兩種引擎上分別測試與修正。Electron 自帶 Chromium，Windows 與 Linux 跑在同一個引擎上，只需測試一次；它也內建桌面版需要的 `safeStorage`（見 ADR 0002）與 AppImage 自動更新。代價是安裝檔大（約 100 MB 以上，Tauri 約 10 MB）且較耗記憶體。

## Consequences

- 學校連線在 Electron 的主程序中直接送出 HTTP 請求，不受瀏覽器跨網站限制，這是桌面版不需要 TigerDuck 學校連線擴充功能的原因。
