# Weekly Growth 本機驗收與設定

Weekly Growth 是原日記網站內的頁面，使用同一組登入與 Supabase client。每週以 Asia/Taipei 的星期一日期識別；每日日記資料不複製、不改寫。

## 雲端設定

`supabase/weekly-growth.sql` 新增資料表與權限，程式不會自動執行它。2026-12-08 經使用者批准，先以獨立本機 PostgreSQL 完成 35 項 SQL／RLS／帳號隔離測試，再於既有 `my-diary` 正式專案執行成功。原日記表未修改。這是一次性建表腳本，不應對已建表的專案重複執行。

本機測試使用合成帳號與 `auth.uid()` 替身，不能當作 Supabase JWT 簽章驗證。正式 REST 未登入四項操作與無效 JWT 已確認拒絕；本人登入後的完整雲端操作應以正式網站驗收結果為準。後續其他環境仍須先確認目標並取得相應 migration 授權。

資料表 `weekly_growth` 以 `(user_id, week_start)` 為主鍵。伺服器產生 `revision` 與 `updated_at`；客戶端依送出時版本條件更新，不以無條件 upsert 覆蓋另一裝置的內容。未建立資料表或連線失敗時，應保留本機草稿，不能當作雲端儲存成功。

## 本機草稿

每週草稿保存在獨立 IndexedDB，依專案、帳號、週期及編輯分支隔離。草稿未加密；清除瀏覽器資料或儲存空間回收仍可能造成遺失。發生衝突時須比較本機／雲端版本，手動選擇後再儲存。不自動將草稿上傳。

## 本機測試與假資料預覽

執行 `node --test tests/weekly-growth.test.mjs tests/draft-regression.test.mjs` 進行模型與日記回歸；實際測試檔與結果以本輪檢查點為準。

執行 `node tests/build-preview.mjs` 產生 `tests/preview.html`。此檔僅作假資料驗收，不應取代正式 `index.html` 或部署到正式網站。預覽中的假帳號、失敗及延遲控制不連接 Supabase 或 Bark。

## 備份與回復

本次實作前的本機檔案與未提交差異保存在 `../backups/weekly-growth-20261208/`。回復前先備份現況，再選擇性恢復原 `index.html` 與相應測試；不要用 `git reset --hard`，不要覆蓋既有提醒 workflow，也不要清除瀏覽器草稿。

若日後已建立週紀錄資料表，前端回復時保留該表及資料；不要為回復介面而刪除週紀錄。新增 CSS／JS 須與新的 `index.html` 一起交付，正式產物不得包含假資料預覽。
