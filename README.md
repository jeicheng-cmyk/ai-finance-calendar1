# 台美股 AI 財經週曆 & 每日 07:00 總經新聞晨報｜TW · US Terminal

專為台美股投資人設計的 **深色看盤風** 財經資訊與週曆終端，整合 **每日台美股總體經濟儀表板與重大新聞晨報**、**SpaceX (`SPCX`)** 與台灣低軌衛星供應鏈、美國總經／AI 科技財報、**台股法說會** 與 **TWSE／TPEx 官方月營收即時榜**，並透過 GitHub Actions **每日上午 07:00（台灣時間 UTC+8）自動更新與部署**。

🔗 **線上看盤網址（GitHub Pages）**：https://jeicheng-cmyk.github.io/ai-finance-calendar1/

---

## 核心功能

- **每日 07:00 台美股總體經濟與重大新聞晨報**：
  - **12 項跨資產總經儀表板**：涵蓋隔夜美股四大指數（道瓊、S&P 500、那斯達克、費半）、台股加權／櫃買／台積電 ADR，以及美元台幣匯率（`USD/TWD`）、美元指數（`DXY`）、20 年美債 ETF（`TLT`）、黃金 ETF（`GLD`）與原油 ETF（`USO`）。
  - **近期關鍵總經數據倒數**：同步標示台北時間（`UTC+8`）與美東時間（`EST/EDT`），點擊即可展開市場共識與看盤解析。
  - **每日重大新聞多維分類**：即時彙整鉅亨網頭條焦點、國際總經、台灣總經、匯率債市、美股要聞與台股要聞，支援分類切換與關鍵字即時檢索。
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
- **每日上午 07:00 自動更新**：
  - 透過 [`.github/workflows/weekly-update.yml`](.github/workflows/weekly-update.yml) 排程 `cron: "0 23 * * *"`（UTC 每日 23:00 ＝ 台灣時間每日上午 07:00）執行 [`scripts/update_calendar.py`](scripts/update_calendar.py)，自動更新 [`data/calendar-data.json`](data/calendar-data.json) 並重新發布至 GitHub Pages。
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