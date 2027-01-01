# 發布後的下載與更新驗證

這份步驟用在 `v1.0.0` 公開發布之後（[#274](https://github.com/Himegragi/tigerduck-app-desktop/issues/274)）。先檢查公開下載，再驗證更新，最後確認舊測試版的使用者有路可走。

更新的驗證方法是建一個版本號故意寫成 `0.9.0` 的內部測試包，讓它從正式來源更新到 `1.0.0`。三個目標各做一次。

**目前狀態：還沒有執行。** 下方結果表都是空的。

## 檢查公開下載

用沒有登入 GitHub 的瀏覽器（無痕視窗）做。對照發行流程留下的 `draft.json`。

| 編號 | 做什麼 | 應該看到什麼 | 結果 | 日期與備註 |
| --- | --- | --- | --- | --- |
| P1 | 開啟 `https://github.com/tigerduck-app/tigerduck-app-desktop/releases/latest`。 | 轉到 `v1.0.0`，不用登入。 | 未測 |  |
| P2 | 下載兩個 Windows 安裝檔、AppImage、兩個 `.blockmap` 和三個 `.yml`，共八個檔案。 | 都能下載。大小和 SHA-256 與 `draft.json` 相同。Windows 用 `Get-FileHash`，Linux 用 `sha256sum`。 | 未測 |  |
| P3 | 打開三個 `.yml`。 | `version` 是 `1.0.0`，檔名對得上下載的套件。 | 未測 |  |
| P4 | 從發行說明開啟原始碼與授權連結。 | 開得到。原始碼的提交與標籤 `v1.0.0` 相同，是審查過的那一個。 | 未測 |  |

## 建置測試包

三個目標各在對應的主機上建置（主機需求見[建置說明](../build-from-source.md)）。用乾淨的 checkout，停在已發布的提交。這樣套件內嵌的更新來源，就是正式發行版用的那一個。

```sh
git checkout --detach v1.0.0
git submodule update --init --recursive
npm ci
```

版本號只在打包指令上覆寫，不修改 `package.json`，也不提交任何東西。

| 目標 | 指令 | 產物 |
| --- | --- | --- |
| Windows x64 | `npm run package:win -- nsis:x64 --config.extraMetadata.version=0.9.0` | `artifacts/windows/TigerDuck-Setup-0.9.0-x64.exe` |
| Windows ARM64 | `npm run package:win -- nsis:arm64 --config.extraMetadata.version=0.9.0` | `artifacts/windows/TigerDuck-Setup-0.9.0-arm64.exe` |
| Linux x64 | `npm run package:linux -- --config.extraMetadata.version=0.9.0` | `artifacts/linux/TigerDuck-0.9.0-linux-x86_64.AppImage` |

建好後，打開套件內的 `resources/app-update.yml`，確認 `url` 是正式來源 `https://github.com/tigerduck-app/tigerduck-app-desktop/releases/latest/download/`。

| 目標 | 檔案位置 |
| --- | --- |
| Windows x64 | `artifacts/windows/win-unpacked/resources/app-update.yml` |
| Windows ARM64 | `artifacts/windows/win-arm64-unpacked/resources/app-update.yml` |
| Linux x64 | `artifacts/linux/linux-unpacked/resources/app-update.yml` |

## 這個包不能發布

**不要把它或它旁邊的 `.yml`、`.blockmap` 上傳到任何 GitHub Release。** 測完就刪掉。

發行草稿流程不會收到它：

- **Prepare a desktop release draft** 自己從審查過的提交重新打包，只下載同一次執行的產物。本機建的檔案沒有進入流程的路。
- 打包工作的 `release-draft.mjs record` 依 `package.json` 的版本號找檔案。版本號對不上就停止。
- 建立草稿前的 `release-draft.mjs prepare` 拒絕任何多出來的檔案，也拒絕版本號不符的更新清單。
- `scripts/release-draft.test.mjs` 的 `the lower-version internal test package never reaches a draft` 檢查「測試包混進候選產物時，不會對 GitHub 寫入任何東西」。

以上只擋流程。有發行權限的人仍可手動上傳檔案，這一點靠操作時注意。

## 在乾淨的機器上測試

使用沒有安裝過 TigerDuck 的機器。測試包和正式版是同一個 App，裝在同一個位置。不需要登入帳號，登入畫面按「暫時跳過」即可。

### Windows

1. 執行 `TigerDuck-Setup-0.9.0-<架構>.exe` 安裝。
2. 安裝完若自動開啟，立刻關掉。App 一開啟就會檢查更新。如果它已經下載完，關掉時就會更新，第 4 步會直接看到 `1.0.0`。遇到時先解除安裝，刪掉 `%LOCALAPPDATA%\tigerduck-app-desktop-updater`（裡面有已下載的更新，留著就不會重新下載），再從第 1 步重來。
3. 開 PowerShell，用下面的指令啟動。更新元件的訊息會寫進兩個紀錄檔。

   ```powershell
   $exe = (New-Object -ComObject WScript.Shell).CreateShortcut("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\TigerDuck.lnk").TargetPath
   Start-Process $exe -RedirectStandardOutput update.out.log -RedirectStandardError update.err.log
   ```

4. 開「設定 → 關於」，確認版本是 `0.9.0`。
5. 等到 `update.out.log` 出現 `TigerDuck update 1.0.0 ready to install on quit`。用 `Get-Content update.out.log -Wait` 查看。錯誤訊息寫在 `update.err.log`。
6. 關閉 TigerDuck 的所有視窗。等安裝程式在背景跑完，大約一到兩分鐘。
7. 再開啟 TigerDuck，「關於」應顯示 `1.0.0`。
8. 到「設定 → 應用程式」解除安裝。

### Linux

1. 把 AppImage 放在自己能寫入的資料夾。
2. 執行：

   ```sh
   chmod +x TigerDuck-0.9.0-linux-x86_64.AppImage
   ./TigerDuck-0.9.0-linux-x86_64.AppImage 2>&1 | tee update.log
   ```

   無法用 FUSE 掛載時，在執行檔後面加 `--appimage-extract-and-run`。
3. 「關於」確認是 `0.9.0`。等 `TigerDuck update 1.0.0 ready to install on quit` 出現。
4. 關閉所有視窗，等指令結束。
5. 再執行同一個檔案。更新是原地替換，**檔名仍寫 `0.9.0`，內容應是 `1.0.0`**。以「關於」顯示的版本為準。
6. 刪除 AppImage。

紀錄檔可能含電腦使用者名稱與路徑。附到 Issue 前先遮蔽。

## 結果

「結果」填 **通過**、**未通過** 或 **未測**。失敗時保留紀錄檔，開 Issue 追蹤。重驗另起一列，不蓋掉原本那一列。

| 目標 | 起始版本 | 結束版本 | 正式發行提交 | 作業系統與版本 | 日期 | 結果 | 備註與 Issue 連結 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Windows x64 | 0.9.0 |  |  |  |  | 未測 |  |
| Windows ARM64 | 0.9.0 |  |  |  |  | 未測 |  |
| Linux x64 | 0.9.0 |  |  |  |  | 未測 |  |

## 舊測試版的使用者

`v1.0.0-test.1` 不能用來代替上面的更新測試。**它的「關於」本來就顯示 `1.0.0`，所以不能用版本號判斷有沒有裝成正式版。** 要看套件內的更新來源。

- Windows：在「開始」功能表的 TigerDuck 捷徑按右鍵，選「開啟檔案位置」，再對捷徑做一次，找到執行檔。打開旁邊的 `resources\app-update.yml`。
- Linux：在空資料夾執行 `<AppImage 的完整路徑> --appimage-extract resources/app-update.yml`，打開 `squashfs-root/resources/app-update.yml`。

| 編號 | 做什麼 | 應該看到什麼 | 結果 | 日期與備註 |
| --- | --- | --- | --- | --- |
| T1 | 在裝有 `v1.0.0-test.1` 的電腦，照 `v1.0.0` 發行頁面的說明與安裝指引手動重裝。 | 不需要頁面以外的步驟。重裝前的 `url` 含 `Himegragi/tigerduck-desktopapp-releases`，重裝後是 `https://github.com/tigerduck-app/tigerduck-app-desktop/releases/latest/download/`。 | 未測 |  |
| T2 | 找找看有沒有移交前建置、`url` 含 `Himegragi/tigerduck-app-desktop/` 的測試包（`test.1` 不算）。有的話，照上面的方式啟動並看紀錄。沒有就填「不適用」。 | 舊網址會重新導向，沒有錯誤訊息。版本低於 `1.0.0` 的包會更新到 `1.0.0`。版本已是 `1.0.0` 的包，紀錄出現 `Update for version 1.0.0 is not available`。 | 未測 |  |

完成後把結果連回 [#41](https://github.com/Himegragi/tigerduck-app-desktop/issues/41)、[#42](https://github.com/Himegragi/tigerduck-app-desktop/issues/42)、[#43](https://github.com/Himegragi/tigerduck-app-desktop/issues/43)。
