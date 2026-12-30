# #266 原始碼連結與授權清單演練

[建置說明](../../../build-from-source.md)的「候選版本核對」要求的紀錄。

## 2026-12-31，Windows 11 x64

這是一次**演練**，對象是本機建置的未簽章套件，不是發行候選版。

| 項目 | 值 |
| --- | --- |
| 提交 | `123c49678fd7dbadb66db94403a2a86499a6cf58`（建置時工作區乾淨） |
| 平台 | Windows 11 x64（組建 26300），Node.js 24.18.0，npm 12.1.0 |
| 指令 | `npm run package:win -- nsis:x64 --config.publish.url=http://127.0.0.1:9/` |
| 檢查對象 | 打包出的 `win-unpacked`。沒有執行安裝檔。 |

更新來源指向本機的連接埠 9。App 啟動時的更新檢查以 `ERR_UNSAFE_PORT` 失敗，沒有連到公開更新來源。

### 原始碼連結

App 的「設定 → 關於 → 查看原始碼 → tigerduck-app-desktop」開啟 `https://github.com/Himegragi/tigerduck-app-desktop`。**這個連結只指向儲存庫，沒有指定提交。** 指定提交的 `/tree/<SHA>` 連結在發行說明裡，由發行草稿流程產生。

以下用未登入的 HTTP 要求檢查。

| 網址 | 結果 |
| --- | --- |
| 儲存庫首頁 | `200` |
| `/tree/123c4967…`（本次建置的提交） | `404`。這個提交在建置時只存在本機，還沒推送到 GitHub。 |
| `/tree/e2801144228fb9a3a70cfdaf9d5f7151c156a705`（本次修改的起點，已推送） | `200` |
| `app-translation` 固定提交 `526fc57990187dd0534c391243b5ab39eb88ad86` | `200` |
| `name-abbr` 固定提交 `fe57526a402f0e5f57693bef3c5352cd53447c4e` | `200` |

### 授權清單與實際打包內容

| 核對 | 結果 |
| --- | --- |
| `resources/LICENSE`、`resources/NOTICE` 與原始碼逐位元組相同 | 通過 |
| 執行檔旁有 `LICENSES.chromium.html` | 通過（5,705,935 位元組） |
| 「開源授權」視窗的名稱與授權，和套件內 `dist/main/licenses.json` 一致 | 通過（131 筆） |
| 清單中的 npm 套件版本與 `package-lock.json` 一致 | 通過 |
| Electron：清單、`package-lock.json`、執行中的 App | 通過，都是 `45.5.0` |
| `app-translation`、`name-abbr` 的清單提交與此提交的子模組指標一致 | 通過 |
| `app.asar` 內的套件（126 個名稱與版本）都在清單上 | 通過，沒有漏列 |
| 清單上的套件都在 `app.asar` 內 | **有出入**：`@types/react 19.3.3`、`csstype 3.2.4` 列在清單上，套件內沒有它們的任何檔案 |

最後一列是多列，不是漏列。兩者只提供型別宣告。清單由 `package-lock.json` 的非開發依賴產生，打包工具沒有把它們放進套件。要不要讓清單排除它們，尚待決定。

### 還沒做的事

- Windows ARM64 與 Linux x64 沒有演練。
- 發行說明裡的 `/tree/<SHA>` 連結要等提交推送、草稿產生後才能開。候選版要重做一次。
- 組織網址的公開存取要等移交後確認（[#271](https://github.com/Himegragi/tigerduck-app-desktop/issues/271)）。
- 沒有另外在全新資料夾複製原始碼並從頭建置（「候選版本核對」第 2 步）。候選版要做。
