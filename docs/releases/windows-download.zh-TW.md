## 在 Windows 上安裝 TigerDuck 桌面版

支援 Windows 10 與 Windows 11。第一版尚未在 Windows 10 上實測。

開啟 **設定 → 系統 → 關於**，在「系統類型」查看處理器架構，再從這個發行頁面的 **Assets** 下載對應的安裝檔。

| 系統類型 | 安裝檔 |
| --- | --- |
| x64 處理器 | `TigerDuck-Setup-<版本>-x64.exe` |
| ARM64 處理器 | `TigerDuck-Setup-<版本>-arm64.exe` |

1. 開啟下載的安裝檔。第一版未加上數位簽章，Microsoft Defender SmartScreen 可能會顯示「Windows 已保護您的電腦」。
2. 確認檔案來自 TigerDuck 官方的 [GitHub Releases 發行頁面](https://github.com/Himegragi/tigerduck-app-desktop/releases)後，按 **其他資訊 → 仍要執行**，然後完成安裝。若系統管理員的政策或 Windows 11 的智慧型應用程式控制阻擋安裝，請聯絡裝置管理員。 [Microsoft SmartScreen 說明](https://learn.microsoft.com/windows/apps/package-and-deploy/smartscreen-reputation)
3. 從「開始」功能表開啟 **TigerDuck**。若要移除，請在 Windows 的應用程式設定中找到 **TigerDuck** 並選擇「解除安裝」。

## 從舊版升級後的隱藏課程

舊版可能在只同步作業時更新課表快取的時間，並保留上次讀到的隱藏清單。因此，即使另一台裝置已重新加入課程，桌面版也無法從舊快取判定本機是否在此之後又隱藏了它。升級後，這類課程會繼續隱藏。你可以手動重新加入課程。若 TigerSync 已確認隱藏操作，之後從其他裝置重新加入的課程就會再次顯示。
