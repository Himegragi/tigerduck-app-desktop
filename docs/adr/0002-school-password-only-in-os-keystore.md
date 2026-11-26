# 學校密碼只交給作業系統保管，沒有系統保險箱就不保存

TigerDuck 桌面版和其他 TigerDuck App 一樣，自己登入學校，並保存學校密碼，以便登入過期時自動重新登入。學校密碼不送往 TigerDuck 後端，與網頁版「學校密碼不經過 TigerDuck 後端」的邊界一致。

密碼只用 Electron 的 `safeStorage` 加密後保存，由作業系統提供加密：Windows 使用 DPAPI（與 Credential Manager 相同的底層機制，綁定登入的 Windows 帳號），Linux 使用桌面環境提供的密碼保險箱，例如 GNOME Keyring 或 KWallet。Linux 上找不到保險箱時，`safeStorage` 會退回 `basic_text`，這幾乎等於沒有加密；此時視同沒有保險箱，不保存密碼，學校登入過期時由學生重新輸入。

## Considered Options

- **自行加密後寫入一般檔案**：不採用。解密用的金鑰只能放在同一台電腦上，等於把鑰匙和保險箱放在一起；能讀到這個檔案的程式，通常也讀得到金鑰。
- **接受 `basic_text`**：不採用，理由同上。
- **沒有保險箱就拒絕執行**：不採用。少了自動重新登入只是不方便，不應因此讓學生完全無法使用。
