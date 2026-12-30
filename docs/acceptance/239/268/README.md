# TigerDuck 桌面版圖示驗收

## 素材來源

專案負責人已在 [#268 核准桌面版專屬原創圖示](https://github.com/Himegragi/tigerduck-app-desktop/issues/268#issuecomment-8196651749)，當時審閱的提交為 `8213d551b989b31ad595de084c42ef6bd04611f6`。圖示使用交接提供的[生成式圖稿](../../../../packaging/icon-source.png)，未使用官方圖稿。原圖 SHA-256 為 `46999c2285bbd282fdbee707d33923a0178f1e90587c5f9b9295d11cfe0e69be`。後端貢獻同意與本稿的使用依據各自獨立。圖稿隨桌面版第一版依 GNU AGPL-3.0 發行。

Mac 4.2.17 基準 `792ed2c80d52b644b22dc8e9cf93227036018a3e` 的 `swift/TigerDuck.xcodeproj/project.pbxproj:1357` 與 `:2065` 設定 Apple 套件使用資產目錄的圖示。Windows 與 Linux 同樣透過套件提供應用程式圖示，依 #268 採用專屬圖稿。

原圖為帶透明色版的 1254×1254 PNG。使用 Pillow 12.3.0 的 Lanczos 取樣輸出 Linux 的 16、32、48、64、128、256、512 px PNG。Windows ICO 以 256 px PNG 轉出 16、24、32、48、64、128、256 px 圖層。Linux 的視窗使用 256 px PNG。

## Windows 11 x64 安裝實測

2026-12-30 在 Windows 11 Pro N（組建 26300，x64）實測提交 `5b26f0cec4102ea1b7568b44172387a00ad6a6fd` 的 TigerDuck 1.0.0。安裝後，桌面與開始功能表的捷徑都顯示核准的圖示，未見 Electron 預設圖示。這次補驗結果待專案負責人確認。

| 本次實測檔案 | SHA-256 |
| --- | --- |
| 未簽章的 `TigerDuck-Setup-1.0.0-x64.exe` | `c34b793429c5099030b0210849c71c9be0cfefae8ccf48b50dca07f64f00f4da` |
| 安裝後與 `win-unpacked` 內的 `TigerDuck.exe` | `ff5bda4d507a376f91e9c9da32def2e31cf1bf3f85dd77d6bdad724bb385c8a7` |
| 與核准時相同的 [`packaging/icon.ico`](../../../../packaging/icon.ico) | `a824663ab9a254107e5c22e3150da57e0ba9ddcbd372104cdd52caac9c4ff6f8` |

### 安裝後的捷徑

下表是 Windows Shell 從兩個實際安裝的 `TigerDuck.lnk` 取得的原尺寸圖示，保留左下角的捷徑箭頭。擷取範圍僅限圖示，未拍攝完整桌面或開始功能表。

| 捷徑位置 | 24 px | 48 px |
| --- | --- | --- |
| 桌面 | ![桌面捷徑 24 px](after/DesktopDirectory-24.png) | ![桌面捷徑 48 px](after/DesktopDirectory-48.png) |
| 開始功能表 | ![開始功能表捷徑 24 px](after/Programs-24.png) | ![開始功能表捷徑 48 px](after/Programs-48.png) |

兩個捷徑都指向已安裝的 `TigerDuck.exe`，沒有啟動參數，沿用執行檔圖示。兩處同尺寸的 PNG 完全相同。含箭頭的捷徑圖示與執行檔的 Shell 圖示相比，24 px 各有 100 個像素不同，48 px 各有 400 個像素不同。

另比對已安裝執行檔與核准 ICO 的圖示資源。16、24、32、48、64、128、256 px 七種尺寸各有 0 個像素不同，兩邊都完全透明的像素不計。

### 啟動與移除

NSIS 安裝成功。執行檔架構與版本、`LICENSE` 和 `NOTICE` 檔案雜湊、Chromium 授權聲明及 `tigerduck:` 通訊協定註冊均通過檢查。已安裝的程式開啟標題為「TigerDuck」的視窗，關閉後以代碼 0 結束。解除安裝後，執行檔已移除，未偵測到殘留的捷徑、執行程序、通訊協定或解除安裝登錄項目。

下圖由 Playwright 另行啟動同一套件的 `win-unpacked/TigerDuck.exe`，使用獨立的使用者資料目錄擷取登入頁。其 SHA-256 與已安裝的執行檔相同。未輸入帳號或密碼。

![Windows x64 套件首次啟動的登入頁](after/packaged-view.png)

### 重現方式

1. 在未安裝 TigerDuck 的 Windows 11 x64 環境取出本次實測提交，初始化子模組並執行 `npm ci`。以 `npm run package:win -- nsis:x64` 建置，記錄安裝包及執行檔的 SHA-256。
2. 使用 [`tests/windows-installer.ps1`](../../../../tests/windows-installer.ps1) 的副本執行 `-Architecture x64`。本次只在 `CloseMainWindow()` 前加入下列觀測步驟，讓測試在移除安裝前取得圖示。
   - 用 `WScript.Shell.CreateShortcut` 讀取目前使用者的 `DesktopDirectory` 和 `Programs` 下的 `TigerDuck.lnk`，核對目標、參數及圖示位置。以 `SHGetFileInfo` 分別取得捷徑與執行檔的大小圖示，依實際尺寸儲存捷徑 PNG。
   - 核對已安裝與解包後的執行檔雜湊。用 `PrivateExtractIcons` 從已安裝的執行檔及 ICO 各取出索引 0 的七種尺寸，逐像素比對色彩與透明度。
3. 讓測試關閉視窗並解除安裝，再檢查殘留項目。另以 Playwright 啟動解包後的執行檔，指定全新的 `--user-data-dir`，等第一個視窗的文字和字型載入後擷取畫面。

本次未驗收 Windows 原生 ARM64 的安裝、捷徑與啟動，也未驗收更新或程式簽章。

## 先前的套件驗收

以下保留核准圖示時的紀錄。先前的 Windows x64 安裝包與本次實測的版本號相同，SHA-256 不同。

### Linux x64

使用 WSL 的 Linux Node.js 24.18.0 建置 AppImage。基準提交 `8f6912e008c63c9ba0b7cfde1e4c61fc65fda9e1` 的 AppImage 在新增的套件測試中於 16 px 比對失敗。候選 AppImage 的 16 px、512 px 和 `.DirIcon` 比對通過，啟動器的 `StartupWMClass` 與檔名一致。

在私有 Xvfb 工作階段，將套件內的啟動器和 hicolor 圖示放入隔離的 XDG 資料目錄。使用 `gtk-launch` 啟動實際 AppImage。視窗的 `WM_CLASS` 為 `tigerduck-desktopapp`，`_NET_WM_ICON` 尺寸為 256×256。透明色版與原 PNG 一致，半透明像素的 RGB 色版相差至多 1。

[Linux x64 擷取畫面](after/linux-x64.png)包含啟動畫面、套件圖示與執行中的視窗圖示。以隔離的 D-Bus 工作階段執行 `tests/linux-appimage.sh`，有、無 GNOME Keyring 的啟動測試皆通過。驗證套件 SHA-256 為 `1ed33e7de74eb54b6c69a8661815fc5d2fded172a5cebb4945332a151702e38f`。

### Windows x64 與 ARM64 圖示資源

在 Windows x64 主機以 Node.js 24.18.0 建置兩個 NSIS 安裝包。兩個安裝程式與兩個應用程式的主要圖示資源均含 16、24、32、48、64、128、256 px，所有圖層的 RGBA 像素都與 `packaging/icon.ico` 一致。

[Windows 套件圖示擷取](after/windows-icons.png)顯示每個實際執行檔的 16 與 256 px 圖層。當時僅檢查套件資源，未安裝下列兩個安裝包。

| 安裝包 | SHA-256 |
| --- | --- |
| `TigerDuck-Setup-1.0.0-x64.exe` | `ec763bca3e355f96aad739d822f7c1884dfaf5a231a5e4e4e755f683981736e0` |
| `TigerDuck-Setup-1.0.0-arm64.exe` | `b97a73ab90b318fa3b3149c9e7dd3aa1b033c1d1ae04aeda6c81dc577846cd3e` |
