## 在 Linux 上安裝 TigerDuck 桌面版

支援 x64 處理器的 Linux 桌面環境。從 TigerDuck 官方的 [GitHub Releases 發行頁面](https://github.com/Himegragi/tigerduck-app-desktop/releases)下載 **Assets** 中的 `TigerDuck-<版本>-linux-x86_64.AppImage`。

1. 在下載資料夾開啟終端機，將檔案設為可執行後開啟。請把 `<版本>` 換成下載的版本：

   ```sh
   chmod +x TigerDuck-<版本>-linux-x86_64.AppImage
   ./TigerDuck-<版本>-linux-x86_64.AppImage
   ```

2. 若系統無法透過 FUSE 掛載 AppImage，請在第二個指令後加上 `--appimage-extract-and-run`。
