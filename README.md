# 台美股 AI 財經週曆｜TW · US AI & SPCX Terminal

專為台美股投資人設計的 **深色看盤風** AI 財經週曆與市場追蹤終端，整合 **SpaceX (`SPCX`)** 與台灣低軌衛星供應鏈、美國總經／AI 科技財報、**台股法說會** 與 **TWSE／TPEx 官方月營收即時榜**，並透過 GitHub Actions **每週日 08:00（台灣時間 UTC+8）自動更新與部署**。

🔗 **線上看盤網址（GitHub Pages）**：https://jeicheng-cmyk.github.io/ai-finance-calendar1/

---

## 核心功能

- **深色看盤終端介面**：低疲勞石墨黑底色、等寬數字對齊（`tabular-nums`），支援一鍵切換 **台股紅漲綠跌** / **美股綠漲紅跌** 慣例。
- **台美股 AI 財經週曆**：
  - 支援 **週曆矩陣**（週一至週五看盤視角）與 **時間軸清單** 雙模式。
  - 依市場（`美股 US` / `台股 TW` / `SPCX 太空鏈`）、事件類型（總經數據、美股財報、台股法說會、台股月營收、AI 科技大會）、高影響力（★★★）與關鍵字即時篩選。
  - 點擊任一事件展開側邊詳細解析抽屜，並支援一鍵匯出標準 **`.ics` 行事曆檔**。
- **SpaceX（`SPCX`）雷達與台股低軌衛星鏈**：
  - 即時顯示 `SPCX` 報價、漲跌幅、近五日走勢圖與五日區間位置，並對照 `TSLA`、`RKLB`、`ASTS`。
  - 同步追蹤台股低軌衛星供應鏈（華通 `2313`、昇達科 `3491`、台光電 `2383`、啟碁 `6285`、穩懋 `3105`、金像電 `2368`）最新收盤價與官方月營收年增率。
- **台股月營收即時榜 & 重點法說會**：
  - 直接串接 **TWSE OpenAPI (`t187ap05_L` / `t187ap04_L`)** 與 **TPEx OpenAPI (`mopsfin_t187ap05_O` / `mopsfin_t187ap04_O`)**，涵蓋 AI 晶片代工、AI 伺服器散熱、SPCX 低軌衛星與 CPO 高速 PCB 族群，支援依 YoY%／MoM%／營收規模排序。
  - 自動彙整近期重點台股法說會與公開資訊觀測站最新重訊公告。
- **每週日 08:00 自動更新**：
  - 透過 [`.github/workflows/weekly-update.yml`](.github/workflows/weekly-update.yml) 排程 `cron: "0 0 * * 0"`（UTC 週日 00:00 ＝ 台灣時間週日 08:00）執行 [`scripts/update_calendar.py`](scripts/update_calendar.py)，自動更新 [`data/calendar-data.json`](data/calendar-data.json) 並重新發布至 GitHub Pages。
  - 亦可於 GitHub Actions 頁面點擊 **Run workflow** 隨時手動即時更新。

## 選用：開啟 Gemini AI 盤勢策略總結

腳本預設使用零相依性規則引擎自動生成每週 AI 摘要；若希望進一步啟用 Gemini AI 策略點評，只需在 Repository 的 **Settings → Secrets and variables → Actions** 新增 `GEMINI_API_KEY` 即可自動啟用。

## 本地開發與測試

```bash
# 手動重新抓取最新市場行情、月營收與新聞
python3 scripts/update_calendar.py

# 本地預覽靜態網站
python3 -m http.server 8080
```