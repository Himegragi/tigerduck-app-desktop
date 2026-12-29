# TigerDuck 桌面版圖示驗收

## 素材來源

專案負責人在 #268 的實作交接中指定採用桌面版專屬原創圖示。此候選稿使用交接提供的[生成式圖稿](../../../../packaging/icon-source.png)，未使用官方圖稿。原圖 SHA-256 為 `46999c2285bbd282fdbee707d33923a0178f1e90587c5f9b9295d11cfe0e69be`。後端貢獻同意與本稿的使用依據各自獨立。圖稿隨桌面版第一版依 GNU AGPL-3.0 發行。第一版識別仍須經負責人核准。

Mac 4.2.17 基準 `792ed2c80d52b644b22dc8e9cf93227036018a3e` 的 `swift/TigerDuck.xcodeproj/project.pbxproj:1357` 與 `:2065` 設定 Apple 套件使用資產目錄的圖示。Windows 與 Linux 同樣透過套件提供應用程式圖示，依 #268 採用專屬圖稿。

原圖為帶透明色版的 1254×1254 PNG。使用 Pillow 12.3.0 的 Lanczos 取樣輸出 Linux 的 16、32、48、64、128、256、512 px PNG。Windows ICO 以 256 px PNG 轉出 16、24、32、48、64、128、256 px 圖層。Linux 的視窗使用 256 px PNG。

## Linux x64

使用 WSL 的 Linux Node.js 24.18.0 建置 AppImage。基準提交 `8f6912e008c63c9ba0b7cfde1e4c61fc65fda9e1` 的 AppImage 在新增的套件測試中於 16 px 比對失敗。候選 AppImage 的 16 px、512 px 和 `.DirIcon` 比對通過，啟動器的 `StartupWMClass` 與檔名一致。

在私有 Xvfb 工作階段，將套件內的啟動器和 hicolor 圖示放入隔離的 XDG 資料目錄。使用 `gtk-launch` 啟動實際 AppImage。視窗的 `WM_CLASS` 為 `tigerduck-desktopapp`，`_NET_WM_ICON` 尺寸為 256×256。透明色版與原 PNG 一致，半透明像素的 RGB 色版相差至多 1。

[Linux x64 擷取畫面](after/linux-x64.png)包含啟動畫面、套件圖示與執行中的視窗圖示。以隔離的 D-Bus 工作階段執行 `tests/linux-appimage.sh`，有、無 GNOME Keyring 的啟動測試皆通過。驗證套件 SHA-256 為 `1ed33e7de74eb54b6c69a8661815fc5d2fded172a5cebb4945332a151702e38f`。

## Windows x64 與 ARM64

在 Windows x64 主機以 Node.js 24.18.0 建置兩個 NSIS 安裝包。兩個安裝程式與兩個應用程式的主要圖示資源均含 16、24、32、48、64、128、256 px，所有圖層的 RGBA 像素都與 `packaging/icon.ico` 一致。

[Windows 套件圖示擷取](after/windows-icons.png)顯示每個實際執行檔的 16 與 256 px 圖層。此驗收未在原生 Windows 環境安裝套件，安裝後開始功能表及桌面捷徑的畫面、ARM64 實機啟動仍待驗收。

| 安裝包 | SHA-256 |
| --- | --- |
| `TigerDuck-Setup-1.0.0-x64.exe` | `ec763bca3e355f96aad739d822f7c1884dfaf5a231a5e4e4e755f683981736e0` |
| `TigerDuck-Setup-1.0.0-arm64.exe` | `b97a73ab90b318fa3b3149c9e7dd3aa1b033c1d1ae04aeda6c81dc577846cd3e` |
