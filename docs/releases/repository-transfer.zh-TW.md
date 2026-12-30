# 儲存庫移交清單

把 `Himegragi/tigerduck-app-desktop` 移交成 `tigerduck-app/tigerduck-app-desktop` 時照著做。涵蓋 [#270](https://github.com/Himegragi/tigerduck-app-desktop/issues/270)（移交前驗收與移交）和 [#271](https://github.com/Himegragi/tigerduck-app-desktop/issues/271)（切換網址）。

**目前狀態：還沒有移交，下面的勾選框都還沒完成。** 移交要專案負責人當次明確核准。這份清單本身不是核准。

## 1. 移交前要齊備的事

- [ ] #237、#238、#239 的必要工作都已合併，或寫下延後的決定與連結。
- [ ] 真實跨裝置驗收有紀錄：[正式服務驗收清單](../acceptance/239/263/README.md)。「未測」的項目列在下面的未決問題。
- [ ] 下表的 #236 項目都有專案負責人的裁決。
- [ ] 裁定首版要修的項目已修好並重驗。
- [ ] 目前的預設分支有 `.github/workflows/release-draft.yml`。**Prepare a desktop release draft** 是手動觸發的流程，檔案要在預設分支上才按得到。用下面的指令檢查，應印出檔名；`404` 表示還沒合併。

  ```sh
  gh api --method GET repos/Himegragi/tigerduck-app-desktop/contents/.github/workflows/release-draft.yml --jq .name
  ```

- [ ] 執行移交的人是 `Himegragi/tigerduck-app-desktop` 的管理者，而且可以在 `tigerduck-app` 組織建立儲存庫。後者請組織擁有者確認。
- [ ] 接收組織沒有同名儲存庫。下面的指令移交前應回 `404`。私有儲存庫對沒有權限的人也回 `404`，所以請由組織擁有者執行或確認。

  ```sh
  gh api --method GET repos/tigerduck-app/tigerduck-app-desktop --jq .full_name
  ```

### 未決問題

| 問題 | 連結 | 誰決定 | 決定與日期 |
| --- | --- | --- | --- |
|  |  |  |  |

### #236 裁決

「追蹤工作」欄是目前開的工作單，不代表已裁決或已完成。

| #236 項目 | 追蹤工作 | 負責人裁決（照 Mac、保留差異、延後） | 日期與連結 |
| --- | --- | --- | --- |
| 討論列表卡片的內容 | #259 |  |  |
| 討論串每次重讀都標記已讀 | #259 |  |  |
| 公告未讀數可能多一則 | #261、#278 |  |  |
| 檔案類型圖示 | 未開單 |  |  |
| 作業附件用檔案列顯示 | 未開單 |  |  |
| 空檔案顯示「0 KB」 | 未開單 |  |  |
| 檔案列右鍵選單順序 | 未開單 |  |  |
| 作業清單每 60 秒更新的時機 | #260 |  |  |
| 教材純文字網址的 Moodle 憑證參數 | #258 |  |  |
| 每次打開課程大綱都重讀 | #261、#276 |  |  |
| 作業項目要等全部更新完才出現 | #260 |  |  |

## 2. 移交前後盤點

把下面的內容存成 `inventory.sh`，在 Bash 執行。它只用 `GET`，不修改任何東西。執行的人要登入 `gh`，而且是該儲存庫的管理者，否則部分項目查不到。

**輸出含帳號名稱。存到儲存庫外面，不要提交。**

```sh
# 用法：bash inventory.sh <owner/repo> <輸出資料夾>
REPO=$1
OUT=$2
mkdir -p "$OUT"
list() {
  name=$1; path=$2; filter=$3
  if gh api --method GET --paginate "repos/$REPO$path" --jq "$filter" > "$OUT/$name.txt" 2> "$OUT/$name.err"; then
    rm "$OUT/$name.err"
    LC_ALL=C sort -o "$OUT/$name.txt" "$OUT/$name.txt"
  else
    echo "查不到，原因見 $name.err" > "$OUT/$name.txt"
  fi
}
list repository "" '{visibility, default_branch, archived, has_issues, has_projects, has_wiki, has_discussions, has_pages, allow_merge_commit, allow_squash_merge, allow_rebase_merge, delete_branch_on_merge} | to_entries[] | "\(.key)=\(.value)"'
list issues "/issues?state=all&per_page=100" '.[] | [.number, (if .pull_request then "PR" else "issue" end), .state, ([.assignees[].login] | sort | join(",")), ([.labels[].name] | sort | join(",")), (.milestone.title // ""), .comments, (.sub_issues_summary.total // 0), (.issue_dependencies_summary.total_blocked_by // 0), .title] | @tsv'
list pull-requests "/pulls?state=all&per_page=100" '.[] | [.number, .state, .draft, .base.ref, .head.ref, .head.sha, (.merged_at // "")] | @tsv'
list branches "/git/matching-refs/heads" '.[] | [.ref, .object.sha] | @tsv'
list tags "/git/matching-refs/tags" '.[] | [.ref, .object.sha] | @tsv'
list releases "/releases?per_page=100" '.[] | [.tag_name, .draft, .prerelease, ([.assets[] | "\(.name):\(.size):\(.digest)"] | sort | join(","))] | @tsv'
list labels "/labels?per_page=100" '.[] | [.name, .color] | @tsv'
list milestones "/milestones?state=all&per_page=100" '.[] | [.number, .state, .title] | @tsv'
list collaborators "/collaborators?per_page=100" '.[] | [.login, .role_name] | @tsv'
list teams "/teams?per_page=100" '.[] | [.slug, .permission] | @tsv'
list protection-main "/branches/main/protection" 'del(.. | .url?, .contexts_url?) | tojson'
list protection-spec "/branches/spec%2F1-desktop-v1/protection" 'del(.. | .url?, .contexts_url?) | tojson'
list rulesets "/rulesets" '.[] | [.name, .target, .enforcement] | @tsv'
list webhooks "/hooks" '.[] | [.active, (.events | sort | join(",")), (.config.url | split("/")[2])] | @tsv'
list deploy-keys "/keys" '.[] | [.title, .read_only] | @tsv'
list actions-permissions "/actions/permissions" 'to_entries[] | select(.key | endswith("url") | not) | "\(.key)=\(.value)"'
list actions-token "/actions/permissions/workflow" 'to_entries[] | "\(.key)=\(.value)"'
list actions-variables "/actions/variables?per_page=100" '.variables[].name'
list actions-secrets "/actions/secrets?per_page=100" '.secrets[].name'
list environments "/environments?per_page=100" '.environments[].name'
list workflows "/actions/workflows?per_page=100" '.workflows[] | [.path, .state] | @tsv'
```

`webhooks` 只記主機名稱，`actions-secrets` 只記名稱，兩者都不會印出秘密。

移交前：

```sh
bash inventory.sh Himegragi/tigerduck-app-desktop ../transfer-inventory/before
```

移交後：

```sh
bash inventory.sh tigerduck-app/tigerduck-app-desktop ../transfer-inventory/after
diff -ru ../transfer-inventory/before ../transfer-inventory/after
```

`diff` 沒有輸出表示兩邊一樣。每一行差異都要能解釋，寫進下面的紀錄。有 `.err` 的項目等於沒盤點到，改用網頁查。

已安裝的 GitHub App 與整合服務（例如 Greptile）沒有適用的唯讀指令。移交前後各到 **Settings → Integrations → GitHub Apps** 抄下名稱，再到各服務的後台確認它仍連著這個儲存庫。

| 項目 | 移交前 | 移交後 | 差異說明 |
| --- | --- | --- | --- |
| 盤點日期與執行者角色 |  |  |  |
| `diff` 結果 | — |  |  |
| GitHub App 與整合服務 |  |  |  |

## 3. 移交

- [ ] 專案負責人已看過本清單、接收組織、完整名稱 `tigerduck-app/tigerduck-app-desktop` 與公開設定，並明確同意現在移交。紀錄連結：
- [ ] 由負責人在 **Settings → General → Danger Zone → Transfer ownership** 移交原儲存庫。名稱與 Public 可見性不變。
- [ ] 不以「建一個同名新儲存庫」或複製來代替。
- [ ] 移交後不在 `Himegragi` 帳號下建立同名儲存庫，否則舊網址的重新導向會失效。
- [ ] 未登入的瀏覽器能開新網址。舊網址會轉到新網址。Issues、PR、發行紀錄和歷史都在。

## 4. 移交後的設定

- [ ] 更新本機遠端：`git remote set-url origin git@github.com:tigerduck-app/tigerduck-app-desktop.git`，再用 `git remote -v` 確認。
- [ ] 設定 Actions 變數 `WINDOWS_11_X64_RUNNER`（見 [Windows 發行步驟](windows.md#release-runners)）。
- [ ] 核對發行權限、工作單指派、分支保護與 Greptile。用一個實際的 PR 確認最新提交的必要檢查與 5/5 評分。
- [ ] 在同一個 PR 再推一個提交。等其他必要檢查都通過、只剩 Greptile 新評分還沒出來時，確認仍不能合併。舊提交的評分不能放行。

## 5. 要切換的網址

在一個 PR 裡完成。下表的行號是寫下時的位置；檔案之後有改動，以這個指令的結果為準：

```sh
git grep -n -I 'Himegragi' -- . ':!docs/releases/repository-transfer.zh-TW.md'
```

新值一律是把 `Himegragi/tigerduck-app-desktop` 換成 `tigerduck-app/tigerduck-app-desktop`。

| 檔案 | 行 | 用途 |
| --- | --- | --- |
| `packaging/windows.yml` | 13 | 套件內嵌的更新來源 |
| `packaging/linux.yml` | 13 | 套件內嵌的更新來源 |
| `src/main/about-links.ts` | 4 | 「關於」的問題回報與原始碼連結 |
| `tests/about-settings.spec.ts` | 36、61、88、92、93 | 上一列的測試預期值 |
| `docs/releases/windows-download.zh-TW.md` | 13 | 下載指南（放進發行說明） |
| `docs/releases/linux-download.zh-TW.md` | 3 | 下載指南（放進發行說明） |
| `docs/releases/windows.md` | 54 | 預設更新來源的說明 |
| `docs/build-from-source.md` | 11 | 複製儲存庫的指令 |
| `README.md` | 7、11、48、55 | 維護者、下載、回報、複製指令 |
| `README.en.md` | 7、11、48、55 | 同上，英文版 |
| `AGENTS.md` | 13 | Issue 追蹤位置 |
| `docs/agents/issue-tracker.md` | 3、10、19、23 | Issue 追蹤位置與 `gh` 指令 |

改完後另外做兩件事：

- [ ] 改寫 `README.md`、`README.en.md` 第 7 行的「儲存庫尚未移交」說法與維護者說明，並刪掉兩份 README 末尾的「移交後的網址」整節。搜尋 `移交` 和 `after transfer` 找出其他過期的句子。
- [ ] 執行 `npm test -- tests/about-settings.spec.ts`。

### 保留不改

這些指向歷史紀錄或著作權人，改掉會讓紀錄失真。舊網址靠 GitHub 重新導向仍能開啟。

| 檔案 | 行 | 為什麼保留 |
| --- | --- | --- |
| `NOTICE` | 2 | 著作權聲明。是否改寫由著作權人決定，不屬於網址切換。 |
| `scripts/release-draft.mjs` | 51 | 下面的防呆本身，要比對舊網址。 |
| `scripts/release-draft.test.mjs` | 146 | 防呆的測試資料。 |
| `docs/acceptance/237/245/README.md` | 16 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/acceptance/238/252/README.md` | 30 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/acceptance/239/262/README.md` | 20、21、29 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/acceptance/239/263/README.md` | 5 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/acceptance/239/266/README.md` | 20、51 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/acceptance/239/267/README.md` | 10 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/acceptance/239/268/README.md` | 5 | 指向工作單、決定或特定提交的歷史連結。 |
| `docs/releases/lower-version-update.zh-TW.md` | 3、117、118、120 | 指向工作單、決定或特定提交的歷史連結。 |

已發布的 `v1.0.0-test.1`、舊 Issue 和留言裡的網址也不改。

### 防止舊網址進到發行版

發行流程在移交後的儲存庫執行，任何一項不符就停止：

| 檢查什麼 | 在哪裡 |
| --- | --- |
| 套件內嵌的更新來源不是組織網址 | `scripts/release-draft.mjs` 的 `record` |
| App 內容仍含 `github.com/Himegragi/` | `scripts/release-draft.mjs` 的 `record` |
| 下載指南沒有組織的下載網址 | `scripts/release-draft.mjs` 的 `releaseText` |
| 從個人儲存庫執行發行 | `.github/workflows/release-draft.yml` 與 `scripts/release-draft.mjs` |

下載指南的檢查只確認「有新網址」，不確認「沒有舊網址」。README 與建置說明不在套件裡，流程不檢查，靠上面的 `git grep`。

## 6. 移交後的公開確認

用未登入的瀏覽器開啟，記下結果。正式資產發布後，下載與更新另用[發布後的驗證步驟](lower-version-update.zh-TW.md)確認。

| 頁面 | 移交前結果 | 移交後結果 | 日期 |
| --- | --- | --- | --- |
| 專案首頁 |  |  |  |
| Issues |  |  |  |
| 發行頁面 |  |  |  |
| App「關於 → 查看原始碼 → tigerduck-app-desktop」 |  |  |  |
| App「回饋/問題回報」 |  |  |  |
