# TigerDuck 桌面版

繁體中文 · [English](README.en.md)

在 Windows 或 Linux 上直接登入臺科大，查看學校課表、Moodle 作業、歷年成績與公告，無須安裝瀏覽器擴充功能。忽略作業只會將它從未完成清單隱藏，繳交結果請到 Moodle 確認。

目前由 [Himegragi 與桌面版貢獻者](https://github.com/Himegragi/tigerduck-app-desktop)維護，與臺科大沒有隸屬關係。桌面版沿用 [TigerDuck](https://tigerduck.app) 的官方後端與翻譯，儲存庫尚未移交 TigerDuck 組織。正式後端的桌面裝置支援與跨裝置同步仍待驗收。桌面版不發推播或提醒，請在手機上使用這些功能。

## 下載與安裝

**首個穩定版 v1.0.0 尚未發布。** 發布後，從[桌面版發行頁面](https://github.com/Himegragi/tigerduck-app-desktop/releases)的 **Assets** 下載符合電腦架構的檔案。

穩定版預計在啟動時檢查更新，在背景下載，正常結束時套用。**若使用 `v1.0.0-test.1`，請手動下載並重新安裝穩定版**，因為舊測試版內建的更新網址已失效。

### Windows 10 與 11

**Windows 10 尚未實測。** 先前測試版已在 Windows 11 x64 實機與原生 ARM64 CI 上驗證。Windows 安裝檔目前**未簽章**，SmartScreen 可能顯示「Windows 已保護您的電腦」，無法透過簽章確認發行者。

1. 在「設定 → 系統 → 關於」查看「系統類型」。x64 處理器選 `TigerDuck-Setup-1.0.0-x64.exe`，ARM64 處理器選 `TigerDuck-Setup-1.0.0-arm64.exe`。
2. 開啟安裝檔。若出現 SmartScreen 警告，請先確認檔案來自上方的桌面版發行頁面。確定信任來源才選「其他資訊 → 仍要執行」。若裝置政策禁止安裝，請聯絡管理員。
3. 安裝後從「開始」開啟 TigerDuck。要移除時，先登出，再到「設定 → 應用程式」找到 TigerDuck，選「解除安裝」。

### Linux x64

第一版僅提供 x64 AppImage，不支援 Linux ARM64。將檔案放在自己有寫入權限的資料夾，在該處開啟終端機執行

```sh
chmod +x TigerDuck-1.0.0-linux-x86_64.AppImage
./TigerDuck-1.0.0-linux-x86_64.AppImage
```

若 FUSE 無法掛載，請在第二行末尾加上 `--appimage-extract-and-run`。要移除時，先登出、結束程式，再刪除 AppImage。

## 登入前須知

- **學校密碼**只送到學校。為了在登入過期時重新登入，桌面版會透過 Windows DPAPI 或 Linux 的 GNOME Keyring、KWallet 等系統保險箱加密保存密碼。Linux 沒有可用的安全保險箱時仍能登入，但不保存密碼，登入過期時需重新輸入。
- **TigerDuck 登入**會將學號、Moodle 登入憑證和裝置資訊送到設定的後端。開啟 TigerSync 後，課表、課程顯示名稱、顏色和作業忽略設定會依同步選項傳送。詳見[隱私權政策](https://tigerduck.app/privacy-policy)。
- **本機快取**包括課表、作業及教材，存放在目前使用者的 TigerDuck 資料夾下的 `feature-cache/personal/`。關閉視窗後仍會保留。

### 在共用電腦上登出

請先確認同步完成，再選「設定 → 帳號 → 登出」。登出會清除保存的密碼與個人快取，包括匯入的課表和未同步的課程修改。從手機遠端登出時，桌面版要等到連線並確認撤銷後才會清除。

裝置偏好與課表顯示設定會保留。若後端尚未移除裝置，桌面版可能暫存經系統保險箱加密的登入憑證，供下次啟動時重試。詳見[本機資料保存說明](docs/agents/personal-caches.md)。要刪除雲端帳號，請另看[刪除帳號說明](https://tigerduck.app/delete-account)。

## 回報桌面版問題

按 `Ctrl+,` 開啟「設定 → 關於 → 回饋/問題回報」，或直接到[桌面版 Issues](https://github.com/Himegragi/tigerduck-app-desktop/issues)。請附上「關於」顯示的版本、作業系統、處理器架構、重現步驟、預期與實際結果。公開前請遮掉學號、姓名、憑證與其他個人資料，切勿貼上密碼。

## 開發與貢獻

使用 Git、Node.js 24 以上及 npm。在 Windows 或 Linux x64 桌面環境執行以下指令。若要重建特定版本，請在更新子模組前切換至發行頁面所列的提交。

```sh
git clone https://github.com/Himegragi/tigerduck-app-desktop.git
cd tigerduck-app-desktop
git submodule update --init --recursive
npm ci
npm run build
npm start
```

子模組會取得該提交指定的翻譯與課程簡稱。Windows 執行 `npm run package:win` 產生兩種安裝檔，Linux x64 執行 `npm run package:linux` 產生 AppImage。

請先搜尋或建立桌面版 Issue，在分支上修改並補上測試。依[程式碼規範](CODING_STANDARDS.md)與[本機驗證指南](docs/agents/local-verification.md)檢查後，提交連回該 Issue 的 Pull Request，附上測試環境與結果。

桌面版採用 [GNU AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html)。第三方元件各自適用其授權，詳見「設定 → 關於 → 開源授權」。

### 移交後的網址

移交完成後，維護者需將本頁與英文版的下載、回報、原始碼及複製指令，以及「關於」與測試中的桌面版連結切換至以下位置。

| 用途 | 移交後的目標 |
| --- | --- |
| 下載 | `https://github.com/tigerduck-app/tigerduck-app-desktop/releases` |
| 問題回報 | `https://github.com/tigerduck-app/tigerduck-app-desktop/issues` |
| 原始碼 | `https://github.com/tigerduck-app/tigerduck-app-desktop` |
