/* ==========================================================================
   台美股 AI 財經週曆 — Interactive Dark Trading Terminal Logic
   ========================================================================== */

(function () {
  "use strict";

  const CAT_LABELS = {
    macro: "總經數據",
    earnings: "美股財報",
    conference: "台股法說會",
    revenue: "台股月營收",
    tech: "AI 科技大會",
  };

  const WEEKDAY_ZH = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

  const WATCHLIST_STORAGE_KEY = "afc_watchlist_v1";
  const DEFAULT_WATCHLIST_CODES = ["2330", "0050", "NVDA", "TSLA"];
  const DAILY_NEWS_COLLAPSED_LIMIT = 8;
  const WATCHLIST_FALLBACK_NAMES = {
    "2330": "台積電",
    "0050": "元大台灣50",
    "2317": "鴻海",
    "2454": "聯發科",
    "2382": "廣達",
    "2313": "華通",
    "3491": "昇達科",
    "00878": "國泰永續高股息",
    NVDA: "輝達",
    AAPL: "蘋果",
    TSLA: "特斯拉",
    MSFT: "微軟",
    QQQ: "那指 100 ETF",
    SPY: "標普 500 ETF",
    TSM: "台積電 ADR",
  };

  function normalizeWatchEntry(raw) {
    const cleaned = String(raw || "")
      .trim()
      .toUpperCase()
      .replace(/^\$/, "")
      .replace(/\.(TW|TWO)$/, "");
    if (!cleaned) return null;

    if (/^\d{4,6}[A-Z]?$/.test(cleaned)) {
      return {
        code: cleaned,
        market: "TW",
        cnyes: `TWS:${cleaned}:STOCK`,
        name: WATCHLIST_FALLBACK_NAMES[cleaned] || "",
      };
    }
    if (/^[A-Z]{1,5}(\.[A-Z])?$/.test(cleaned)) {
      return {
        code: cleaned,
        market: "US",
        cnyes: `USS:${cleaned}:STOCK`,
        name: WATCHLIST_FALLBACK_NAMES[cleaned] || "",
      };
    }
    return null;
  }

  function loadWatchlist() {
    try {
      const saved = localStorage.getItem(WATCHLIST_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          const valid = [];
          const seen = new Set();
          parsed.forEach((item) => {
            const code = typeof item === "string" ? item : item && item.code;
            const norm = normalizeWatchEntry(code);
            if (norm && !seen.has(norm.code)) {
              if (item && typeof item === "object" && item.name) {
                norm.name = String(item.name);
              }
              seen.add(norm.code);
              valid.push(norm);
            }
          });
          return valid;
        }
      }
    } catch {
      // Ignore storage errors in restricted browsing modes
    }
    return DEFAULT_WATCHLIST_CODES.map(normalizeWatchEntry).filter(Boolean);
  }

  function saveWatchlist(list) {
    try {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage errors
    }
  }

  const state = {
    data: null,
    activeWeekId: "w0", // w0 | w1 | w2 | ALL
    viewMode: "grid", // grid | list
    filterMarket: "ALL",
    filterCat: "ALL",
    highImpactOnly: false,
    showPastEvents: false,
    searchQuery: "",
    oilFxGroup: "ALL", // ALL | OIL | FX
    dailyMacroGroup: "ALL", // ALL | US | TW | MACRO
    dailyNewsTab: "all", // all | headline | macro | us | tw
    dailyNewsQuery: "",
    dailyNewsExpanded: false,
    watchlist: loadWatchlist(),
    watchQuotes: {},
    watchFetchedOnce: false,
    watchSort: "custom", // custom | pct_desc | pct_asc | market
    revSector: "ALL",
    revSort: "yoy_desc",
    selectedEvent: null,
    colorMode: localStorage.getItem("afc_color_mode") || "tw",
  };

  // DOM Shortcuts
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatNumber(val, decimals = 2) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return "--";
    return Number(val).toLocaleString("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
  }

  function formatSignedPct(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return "--";
    const num = Number(val);
    const sign = num > 0 ? "+" : "";
    return `${sign}${num.toFixed(2)}%`;
  }

  function directionClass(val) {
    const num = Number(val);
    if (!Number.isFinite(num) || Math.abs(num) < 1e-6) return "val-flat";
    return num > 0 ? "val-up" : "val-down";
  }

  function applyColorMode(mode) {
    state.colorMode = mode;
    document.documentElement.setAttribute("data-color-mode", mode);
    localStorage.setItem("afc_color_mode", mode);
    const lbl = $("#color-mode-label");
    if (lbl) {
      lbl.textContent = mode === "tw" ? "紅漲綠跌 (台)" : "綠漲紅跌 (美)";
    }
  }

  function renderSparklineSvg(points, changePct, width = 148, height = 50) {
    if (!Array.isArray(points) || points.length < 2) {
      return "";
    }
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;
    const padX = 4;
    const padY = 6;
    const innerW = width - padX * 2;
    const innerH = height - padY * 2;

    const coords = points.map((p, idx) => {
      const x = padX + (idx / (points.length - 1)) * innerW;
      const y = padY + innerH - ((p - min) / span) * innerH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });

    const polyPoints = coords.map(([x, y]) => `${x},${y}`).join(" ");
    const areaPath =
      `M ${coords[0][0]} ${height - padY} ` +
      coords.map(([x, y]) => `L ${x} ${y}`).join(" ") +
      ` L ${coords[coords.length - 1][0]} ${height - padY} Z`;

    const strokeVar = Number(changePct) >= 0 ? "var(--up)" : "var(--down)";
    const last = coords[coords.length - 1];
    const gradId = `spark-grad-${Math.random().toString(36).slice(2, 8)}`;

    return `
      <svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="${gradId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${strokeVar}" stop-opacity="0.28" />
            <stop offset="100%" stop-color="${strokeVar}" stop-opacity="0" />
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#${gradId})" />
        <polyline points="${polyPoints}" stroke="${strokeVar}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none" />
        <circle cx="${last[0]}" cy="${last[1]}" r="3" fill="${strokeVar}" />
      </svg>
    `;
  }

  function renderImpactBars(level) {
    const n = Math.max(1, Math.min(3, Number(level) || 1));
    let html = '<span class="impact-bars" title="影響力等級 ' + n + '/3">';
    for (let i = 1; i <= 3; i++) {
      const cls = i <= n ? (n === 3 ? "impact-bar filled-high" : "impact-bar filled") : "impact-bar";
      html += `<span class="${cls}"></span>`;
    }
    html += "</span>";
    return html;
  }

  function getTodayIsoTaipei() {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).formatToParts(new Date());
      const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      return `${map.year}-${map.month}-${map.day}`;
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function parseIsoToUtcDate(iso) {
    const [y, m, d] = String(iso || "").split("-").map(Number);
    if (!y || !m || !d) return null;
    return new Date(Date.UTC(y, m - 1, d));
  }

  function addDaysIso(iso, days) {
    const dt = parseIsoToUtcDate(iso);
    if (!dt) return iso;
    dt.setUTCDate(dt.getUTCDate() + days);
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const d = String(dt.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function getWeekdayZh(iso) {
    const dt = parseIsoToUtcDate(iso);
    return dt ? WEEKDAY_ZH[dt.getUTCDay()] || "" : "";
  }

  function formatMmDd(iso) {
    const parts = String(iso || "").split("-");
    return parts.length === 3 ? `${parts[1]}/${parts[2]}` : String(iso || "");
  }

  // ========================================================================
  // 1. Render Top Market Strip & Meta
  // ========================================================================
  function renderMarketStrip() {
    const strip = $("#market-strip");
    const items = state.data.market_strip || [];
    if (!items.length) {
      strip.innerHTML = '<div class="ticker-skeleton">暫無即時報價資料</div>';
      return;
    }

    strip.innerHTML = items
      .map((item) => {
        const dec = item.decimals ?? 2;
        const prefix = item.prefix || "";
        const dirCls = directionClass(item.change_pct);
        const hiCls = item.highlight ? "ticker-pill--highlight" : "";
        return `
          <div class="ticker-pill ${hiCls}" role="listitem">
            <span class="ticker-pill__name">${escHtml(item.display)}</span>
            <span class="ticker-pill__price">${escHtml(prefix)}${formatNumber(item.price, dec)}</span>
            <span class="ticker-pill__pct ${dirCls}">${formatSignedPct(item.change_pct)}</span>
          </div>
        `;
      })
      .join("");
  }

  function renderMetaAndBrief() {
    const meta = state.data.meta || {};
    const brief = state.data.ai_brief || {};

    $("#meta-updated").textContent = `最新同步：${meta.updated_at || "--"}`;
    $("#meta-next-update").textContent = meta.next_auto_update ? `下次 ${meta.next_auto_update.slice(5, 16)}` : "";

    $("#brief-heading").textContent = brief.headline || "本週台美股重點事件總覽";
    $("#brief-risk").textContent = `盤勢節奏：${brief.risk_level || "正常"}${brief.vix_reading ? ` · VIX ${brief.vix_reading}` : ""}`;
    $("#brief-events-count").textContent = `本週 ${brief.week_event_count ?? 0} 事件 / ${brief.high_impact_count ?? 0} 高影響`;
    $("#brief-macro").textContent = brief.macro_focus || "—";
    $("#brief-ai").textContent = brief.ai_semis_focus || "—";
    $("#brief-tw").textContent = brief.tw_focus || "—";

    const stratWrap = $("#brief-strategy-wrap");
    if (brief.ai_strategy_note) {
      stratWrap.textContent = `AI 策略提示：${brief.ai_strategy_note}`;
      stratWrap.classList.remove("hidden");
    } else {
      stratWrap.classList.add("hidden");
    }

    $("#rev-window-badge").textContent = meta.revenue_window_status || "月營收追蹤";
    $("#rev-period-label").textContent = meta.revenue_period || "--";
  }

  // ========================================================================
  // 1B. Render Daily 07:00 TW-US Macro & Major News Morning Briefing
  // ========================================================================
  function formatSignedChange(val, decimals = 2) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return "--";
    const num = Number(val);
    const sign = num > 0 ? "+" : "";
    return `${sign}${num.toFixed(decimals)}`;
  }

  function renderOilFxPanel() {
    const grid = $("#oil-fx-grid");
    const spreadBadge = $("#oil-spread-badge");
    if (!grid || !state.data) return;

    const allItems =
      (state.data.daily_brief && state.data.daily_brief.oil_fx_quotes) ||
      state.data.oil_fx_quotes ||
      [];

    // Live Brent - WTI crude oil spread telemetry
    if (spreadBadge) {
      const wti = allItems.find((x) => x.symbol === "WTI");
      const brent = allItems.find((x) => x.symbol === "BRENT");
      if (wti && brent && Number.isFinite(Number(wti.price)) && Number.isFinite(Number(brent.price))) {
        const spread = Number(brent.price) - Number(wti.price);
        const sign = spread >= 0 ? "+" : "";
        spreadBadge.textContent = `布蘭特－WTI 價差 ${sign}$${spread.toFixed(2)}/桶`;
        spreadBadge.classList.remove("hidden");
      } else {
        spreadBadge.classList.add("hidden");
      }
    }

    const items =
      state.oilFxGroup === "ALL"
        ? allItems
        : allItems.filter((x) => x.group === state.oilFxGroup);

    if (!items.length) {
      grid.innerHTML = '<div class="empty-state">目前分類暫無即時油價與外匯報價資料</div>';
      return;
    }

    grid.innerHTML = items
      .map((item) => {
        const dec = item.decimals ?? 2;
        const isOil = item.group === "OIL";
        const dirCls = directionClass(item.change_pct);
        const chgText = formatSignedChange(item.change, dec);
        const hi = Number(item.day_high);
        const lo = Number(item.day_low);
        const px = Number(item.price);
        let rangeHtml = "";
        if (Number.isFinite(hi) && Number.isFinite(lo) && hi > lo) {
          const pctPos = Math.max(0, Math.min(100, ((px - lo) / (hi - lo)) * 100));
          rangeHtml = `
            <div class="oilfx-range" title="當日高低區間 ${formatNumber(lo, dec)} – ${formatNumber(hi, dec)}">
              <div class="oilfx-range__bar">
                <span class="oilfx-range__dot" style="left:${pctPos.toFixed(1)}%"></span>
              </div>
              <div class="oilfx-range__labels">
                <span>低 ${formatNumber(lo, dec)}</span>
                <span>高 ${formatNumber(hi, dec)}</span>
              </div>
            </div>
          `;
        }
        const qtHtml = item.quote_time
          ? `<span class="oilfx-card__time">報價 ${escHtml(item.quote_time)}</span>`
          : "";
        const tag = item.url ? "a" : "article";
        const linkAttrs = item.url
          ? `href="${escHtml(item.url)}" target="_blank" rel="noopener noreferrer" title="點擊前往鉅亨網查看 ${escHtml(item.name)} 即時線圖"`
          : "";
        const extIcon = item.url ? '<span class="oilfx-card__ext" aria-hidden="true">↗</span>' : "";
        return `
          <${tag} class="oilfx-card ${isOil ? "oilfx-card--oil" : "oilfx-card--fx"}" ${linkAttrs}>
            <div class="oilfx-card__top">
              <div class="oilfx-card__title">
                <span class="oilfx-card__name">${escHtml(item.name)}</span>
                ${extIcon}
              </div>
              <span class="oilfx-card__badge ${isOil ? "oilfx-card__badge--oil" : "oilfx-card__badge--fx"}">${escHtml(item.pair || item.symbol)}</span>
            </div>
            <div class="oilfx-card__main">
              <span class="oilfx-card__price">${formatNumber(item.price, dec)}</span>
              <span class="oilfx-card__unit">${escHtml(item.unit || "")}</span>
            </div>
            <div class="oilfx-card__delta">
              <span class="oilfx-card__pct ${dirCls}">${formatSignedPct(item.change_pct)}</span>
              <span class="oilfx-card__chg ${dirCls}">${escHtml(chgText)}</span>
            </div>
            ${rangeHtml}
            <div class="oilfx-card__foot">
              <span class="oilfx-card__note" title="${escHtml(item.note || "")}">${escHtml(item.note || "")}</span>
              ${qtHtml}
            </div>
          </${tag}>
        `;
      })
      .join("");
  }

  function renderMacroPulse() {
    const daily = state.data.daily_brief || {};
    const allItems = daily.macro_pulse || [];
    const items =
      state.dailyMacroGroup === "ALL"
        ? allItems
        : allItems.filter((x) => x.group === state.dailyMacroGroup);

    const grid = $("#macro-pulse-grid");
    if (!grid) return;
    if (!items.length) {
      grid.innerHTML = '<div class="empty-state">目前分類暫無總經指標資料</div>';
      return;
    }

    const groupLabels = { US: "美股", TW: "台股", MACRO: "債市/波動" };
    grid.innerHTML = items
      .map((m) => {
        const dec = m.decimals ?? 2;
        const unit = m.unit || "";
        const dirCls = directionClass(m.change_pct);
        const qtHtml = m.quote_time
          ? `<div class="macro-card__time">報價 ${escHtml(m.quote_time)} UTC+8</div>`
          : "";
        return `
          <article class="macro-card">
            <div class="macro-card__top">
              <span class="macro-card__name">${escHtml(m.name)}</span>
              <span class="macro-card__group">${escHtml(groupLabels[m.group] || m.group)}</span>
            </div>
            <div class="macro-card__price">${formatNumber(m.price, dec)}${escHtml(unit)}</div>
            <div class="macro-card__foot">
              <span class="macro-card__pct ${dirCls}">${formatSignedPct(m.change_pct)}</span>
              <span class="macro-card__note" title="${escHtml(m.note || "")}">${escHtml(m.note || "")}</span>
            </div>
            ${qtHtml}
          </article>
        `;
      })
      .join("");
  }

  function formatSignedBn(val) {
    if (val === null || val === undefined || Number.isNaN(Number(val))) return "--";
    const num = Number(val);
    const sign = num > 0 ? "+" : "";
    return `${sign}${num.toFixed(2)}`;
  }

  function renderTwInstitutional() {
    const grid = $("#tw-institutional-grid");
    const dateLbl = $("#inst-date-label");
    if (!grid) return;

    const inst =
      (state.data && state.data.tw_institutional) ||
      (state.data && state.data.daily_brief && state.data.daily_brief.tw_institutional) ||
      null;

    if (!inst || (inst.total_bn === undefined && inst.foreign_bn === undefined)) {
      if (dateLbl) dateLbl.textContent = "TWSE 臺灣證交所每日統計";
      grid.innerHTML = '<div class="empty-state">三大法人籌碼資料更新中，將於收盤後自動同步。</div>';
      return;
    }

    if (dateLbl) {
      dateLbl.textContent = inst.date
        ? `統計日期：${inst.date} · ${inst.source || "TWSE 臺灣證券交易所"}`
        : inst.source || "TWSE 臺灣證券交易所";
    }

    const cards = [
      {
        label: "外資及陸資",
        tag: "FOREIGN",
        val: `${formatSignedBn(inst.foreign_bn)} 億`,
        cls: directionClass(inst.foreign_bn),
        sub: "含外資自營商淨買賣超",
      },
      {
        label: "投信",
        tag: "TRUST",
        val: `${formatSignedBn(inst.trust_bn)} 億`,
        cls: directionClass(inst.trust_bn),
        sub: "國內基金與 ETF 籌碼",
      },
      {
        label: "自營商合計",
        tag: "DEALER",
        val: `${formatSignedBn(inst.dealer_bn)} 億`,
        cls: directionClass(inst.dealer_bn),
        sub: `自行 ${formatSignedBn(inst.dealer_prop_bn)} / 避險 ${formatSignedBn(inst.dealer_hedge_bn)} 億`,
      },
      {
        label: "三大法人合計",
        tag: "TOTAL",
        val: `${formatSignedBn(inst.total_bn)} 億`,
        cls: directionClass(inst.total_bn),
        sub: "集中市場法人淨流向",
        isTotal: true,
      },
      {
        label: "集中市場成交值",
        tag: "TURNOVER",
        val:
          inst.turnover_bn !== undefined && inst.turnover_bn !== null
            ? `${formatNumber(inst.turnover_bn, 1)} 億`
            : "--",
        cls: "",
        sub: inst.turnover_date ? `TWSE 大盤成交 (${inst.turnover_date})` : "TWSE 大盤成交金額",
      },
    ];

    grid.innerHTML = cards
      .map(
        (c) => `
          <article class="inst-card ${c.isTotal ? "inst-card--total" : ""}">
            <div class="inst-card__head">
              <span class="inst-card__label">${escHtml(c.label)}</span>
              <span class="inst-card__tag">${escHtml(c.tag)}</span>
            </div>
            <div class="inst-card__val ${c.cls}">${escHtml(c.val)}</div>
            <div class="inst-card__sub" title="${escHtml(c.sub)}">${escHtml(c.sub)}</div>
          </article>
        `
      )
      .join("");
  }

  function renderDailyNews() {
    const daily = state.data.daily_brief || {};
    const sections = daily.news_sections || {};
    const list = sections[state.dailyNewsTab] || [];
    const q = state.dailyNewsQuery.trim().toLowerCase();

    const filtered = q
      ? list.filter((n) => {
          const hay = [n.title, n.summary, n.source, ...(n.tags || [])].join(" ").toLowerCase();
          return hay.includes(q);
        })
      : list;

    const grid = $("#daily-news-grid");
    const expandWrap = $("#daily-news-expand-wrap");
    const expandBtn = $("#btn-daily-news-expand");
    if (!grid) return;

    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state">查無符合條件的每日重大新聞，請嘗試切換分類或清除關鍵字。</div>';
      if (expandWrap) expandWrap.classList.add("hidden");
      return;
    }

    const canCollapse = !q && filtered.length > DAILY_NEWS_COLLAPSED_LIMIT;
    const visibleItems =
      canCollapse && !state.dailyNewsExpanded ? filtered.slice(0, DAILY_NEWS_COLLAPSED_LIMIT) : filtered;

    grid.innerHTML = visibleItems
      .map(
        (n) => `
          <a class="daily-news-card" href="${escHtml(n.url)}" target="_blank" rel="noopener noreferrer">
            <div class="news-card__meta">
              <div class="event-badges">
                <span class="badge badge--${escHtml(n.market || "GLOBAL")}">${escHtml(n.market || "GLOBAL")}</span>
                ${(n.tags || [])
                  .slice(0, 2)
                  .map((t) => `<span class="badge badge--cat">${escHtml(t)}</span>`)
                  .join("")}
              </div>
              <span class="mono-dim">${escHtml(n.published || "")} · ${escHtml(n.source || "")}</span>
            </div>
            <div class="news-card__title">${escHtml(n.title)} ↗</div>
            ${n.summary ? `<p class="daily-news-card__summary">${escHtml(n.summary)}</p>` : ""}
          </a>
        `
      )
      .join("");

    if (expandWrap && expandBtn) {
      if (canCollapse) {
        expandWrap.classList.remove("hidden");
        expandBtn.textContent = state.dailyNewsExpanded
          ? "收合部分新聞 ▲"
          : `展開全部新聞（共 ${filtered.length} 則）▼`;
      } else {
        expandWrap.classList.add("hidden");
      }
    }
  }

  function renderDailyBrief() {
    const daily = state.data.daily_brief;
    if (!daily) return;

    const dateEl = $("#daily-date-label");
    if (dateEl) dateEl.textContent = daily.date_label || "每日 07:00 晨報";

    const headEl = $("#daily-heading");
    if (headEl) headEl.textContent = daily.headline || "每日台美股總體經濟與重大新聞晨報";

    const sections = daily.news_sections || {};
    const allCount = (sections.all || []).length;
    const totalEl = $("#daily-news-total");
    if (totalEl) totalEl.textContent = `今日精選 ${allCount} 則重大新聞`;

    const aiNoteEl = $("#daily-ai-note");
    if (aiNoteEl) {
      if (daily.ai_morning_note) {
        aiNoteEl.textContent = `AI 每日 07:00 盤前摘要：${daily.ai_morning_note}`;
        aiNoteEl.classList.remove("hidden");
      } else {
        aiNoteEl.classList.add("hidden");
      }
    }

    // 3 morning summary cards
    const summaryWrap = $("#daily-summary-cards");
    if (summaryWrap) {
      const cards = daily.summary_cards || [];
      summaryWrap.innerHTML = cards
        .map(
          (c) => `
            <article class="brief-col">
              <div class="brief-col__head">
                <span class="col-code col-code--${escHtml(c.tone || "neutral")}">${escHtml(c.code)}</span>
                <span>${escHtml(c.title)}</span>
              </div>
              <p class="brief-col__body">${escHtml(c.body)}</p>
            </article>
          `
        )
        .join("");
    }

    // Counts for daily news tabs
    ["all", "headline", "macro", "us", "tw"].forEach((k) => {
      const cntEl = $(`#dnews-cnt-${k}`);
      if (cntEl) cntEl.textContent = String((sections[k] || []).length);
    });

    // Upcoming key macro events strip (clickable -> opens drawer)
    const upWrap = $("#daily-upcoming-macro");
    if (upWrap) {
      const upList = daily.upcoming_macro || [];
      if (!upList.length) {
        upWrap.innerHTML = '<div class="empty-state">近期無排定之重大總經公佈</div>';
      } else {
        upWrap.innerHTML = upList
          .map(
            (ev) => `
              <button type="button" class="upcoming-macro-card" data-upcoming-event-id="${escHtml(ev.id)}">
                <div class="upcoming-macro-card__time">
                  <span>${escHtml(formatMmDd(ev.date))} (${getWeekdayZh(ev.date)}) ${escHtml(ev.time_tw || "")}</span>
                  <span>UTC+8</span>
                </div>
                <div class="upcoming-macro-card__title">${escHtml(ev.title)}</div>
                <div class="upcoming-macro-card__us">${escHtml(ev.time_us || "依官方公佈為準")}</div>
              </button>
            `
          )
          .join("");

        upWrap.querySelectorAll("[data-upcoming-event-id]").forEach((btn) => {
          btn.addEventListener("click", () => {
            const ev = (state.data.events || []).find((x) => x.id === btn.dataset.upcomingEventId);
            if (ev) openDrawer(ev);
          });
        });
      }
    }

    renderFearGreed();
    renderOilFxPanel();
    renderMacroPulse();
    renderTsmAdrPremium();
    renderTwInstitutional();
    renderDailyNews();
  }

  function getZoneClock(timeZone) {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone,
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date());
      const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      const h = Number(map.hour) % 24;
      const m = Number(map.minute) || 0;
      return {
        weekday: map.weekday,
        isWeekend: map.weekday === "Sat" || map.weekday === "Sun",
        mins: h * 60 + m,
      };
    } catch {
      return { weekday: "", isWeekend: false, mins: 0 };
    }
  }

  function renderMarketSessions() {
    const wrap = $("#market-sessions");
    if (!wrap) return;

    const tw = getZoneClock("Asia/Taipei");
    const us = getZoneClock("America/New_York");

    let twStatus = { text: "台股 休市", cls: "" };
    if (!tw.isWeekend) {
      if (tw.mins >= 9 * 60 && tw.mins < 13 * 60 + 30) {
        twStatus = { text: "台股 盤中", cls: "session-pill--open" };
      } else if (tw.mins >= 8 * 60 + 30 && tw.mins < 9 * 60) {
        twStatus = { text: "台股 盤前", cls: "session-pill--ext" };
      }
    }

    let usStatus = { text: "美股 休市", cls: "" };
    if (!us.isWeekend) {
      if (us.mins >= 9 * 60 + 30 && us.mins < 16 * 60) {
        usStatus = { text: "美股 盤中", cls: "session-pill--open" };
      } else if (us.mins >= 4 * 60 && us.mins < 9 * 60 + 30) {
        usStatus = { text: "美股 盤前", cls: "session-pill--ext" };
      } else if (us.mins >= 16 * 60 && us.mins < 20 * 60) {
        usStatus = { text: "美股 盤後", cls: "session-pill--ext" };
      }
    }

    wrap.innerHTML = `
      <span class="session-pill ${twStatus.cls}" title="台灣集中市場交易時段：週一至週五 09:00–13:30 (UTC+8)">
        <span class="session-pill__dot" aria-hidden="true"></span>${twStatus.text}
      </span>
      <span class="session-pill ${usStatus.cls}" title="美國股市常規交易時段：美東週一至週五 09:30–16:00 (EST/EDT)">
        <span class="session-pill__dot" aria-hidden="true"></span>${usStatus.text}
      </span>
    `;
  }

  function renderTsmAdrPremium() {
    const strip = $("#tsm-adr-strip");
    if (!strip || !state.data) return;

    const macro = (state.data.daily_brief && state.data.daily_brief.macro_pulse) || [];
    const oilFx =
      (state.data.daily_brief && state.data.daily_brief.oil_fx_quotes) ||
      state.data.oil_fx_quotes ||
      [];
    const mStrip = state.data.market_strip || [];

    const tsmItem = macro.find((x) => x.symbol === "TSM") || mStrip.find((x) => x.symbol === "TSM");
    const fxItem =
      oilFx.find((x) => x.symbol === "USDTWD") ||
      macro.find((x) => x.symbol === "USDTWD") ||
      mStrip.find((x) => x.symbol === "USDTWD");
    const tw2330Item = mStrip.find((x) => x.symbol === "2330.TW" || x.short === "2330");

    const tsmUsd = tsmItem ? Number(tsmItem.price) : NaN;
    const usdTwd = fxItem ? Number(fxItem.price) : NaN;
    const tw2330 = tw2330Item ? Number(tw2330Item.price) : NaN;

    if (!Number.isFinite(tsmUsd) || !Number.isFinite(usdTwd) || !Number.isFinite(tw2330) || tw2330 <= 0) {
      strip.classList.add("hidden");
      return;
    }

    // 1 TSM ADR = 5 ordinary shares of 2330.TW
    const impliedTwd = (tsmUsd * usdTwd) / 5;
    const diffTwd = impliedTwd - tw2330;
    const premPct = (diffTwd / tw2330) * 100;
    const label = premPct >= 0 ? "溢價" : "折價";
    const diffSign = diffTwd > 0 ? "+" : "";
    const dirCls = directionClass(premPct);

    strip.classList.remove("hidden");
    strip.innerHTML = `
      <div class="adr-strip__left">
        <span class="col-code col-code--cyan">TSM ADR 折溢價</span>
        <span class="adr-strip__formula">
          ADR <strong>$${formatNumber(tsmUsd, 2)}</strong> × 匯率 <strong>${formatNumber(usdTwd, 3)}</strong> ÷ 5
          ＝ 折合台幣 <strong>${formatNumber(impliedTwd, 1)}</strong> 元
        </span>
      </div>
      <div class="adr-strip__right">
        <span class="adr-strip__formula">台積電現股 <strong>${formatNumber(tw2330, 0)}</strong> 元</span>
        <span class="adr-strip__prem ${dirCls}">
          ADR ${label} ${formatSignedPct(premPct)}（${diffSign}${formatNumber(diffTwd, 1)} 元）
        </span>
      </div>
    `;
  }

  function fgMetaByScore(score) {
    const s = Number(score);
    if (!Number.isFinite(s)) return { cls: "neutral", color: "#eab308", zh: "中性" };
    if (s < 25) return { cls: "extreme-fear", color: "#ef4444", zh: "極度恐懼" };
    if (s < 45) return { cls: "fear", color: "#f97316", zh: "恐懼" };
    if (s <= 55) return { cls: "neutral", color: "#eab308", zh: "中性" };
    if (s <= 75) return { cls: "greed", color: "#22c55e", zh: "貪婪" };
    return { cls: "extreme-greed", color: "#10b981", zh: "極度貪婪" };
  }

  function renderFgGaugeSvg(score) {
    const clamped = Math.max(0, Math.min(100, Number(score) || 0));
    const cx = 105;
    const cy = 100;
    const r = 78;

    const polar = (val, rad = r) => {
      const angleRad = Math.PI * (1 - val / 100);
      return [cx + rad * Math.cos(angleRad), cy - rad * Math.sin(angleRad)];
    };

    const arcPath = (v1, v2) => {
      const [x1, y1] = polar(v1);
      const [x2, y2] = polar(v2);
      return `M ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 0 1 ${x2.toFixed(1)} ${y2.toFixed(1)}`;
    };

    const segments = [
      { from: 0, to: 24.5, color: "#ef4444" },
      { from: 25.5, to: 44.5, color: "#f97316" },
      { from: 45.5, to: 54.5, color: "#eab308" },
      { from: 55.5, to: 74.5, color: "#22c55e" },
      { from: 75.5, to: 100, color: "#10b981" },
    ];

    const [nx, ny] = polar(clamped, r - 12);
    const meta = fgMetaByScore(clamped);

    return `
      <svg class="fg-dial-svg" viewBox="0 0 210 116" aria-label="恐懼與貪婪儀表板 ${clamped.toFixed(1)}">
        ${segments
          .map(
            (seg) =>
              `<path d="${arcPath(seg.from, seg.to)}" fill="none" stroke="${seg.color}" stroke-width="14" stroke-linecap="butt" opacity="0.88" />`
          )
          .join("")}
        <text x="16" y="114" fill="#66758a" font-size="10" font-family="JetBrains Mono, monospace">0</text>
        <text x="98" y="14" fill="#66758a" font-size="10" font-family="JetBrains Mono, monospace">50</text>
        <text x="180" y="114" fill="#66758a" font-size="10" font-family="JetBrains Mono, monospace">100</text>
        <line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="#edf2f7" stroke-width="3" stroke-linecap="round" />
        <circle cx="${cx}" cy="${cy}" r="6" fill="${meta.color}" stroke="#edf2f7" stroke-width="2" />
      </svg>
    `;
  }

  function renderFgSparklineSvg(history) {
    if (!Array.isArray(history) || history.length < 2) return "";
    const pts = history.map((h) => Number(h.score ?? h)).filter(Number.isFinite);
    if (pts.length < 2) return "";
    const w = 188;
    const h = 58;
    const padX = 4;
    const padY = 6;
    const innerW = w - padX * 2;
    const innerH = h - padY * 2;

    const coords = pts.map((v, idx) => {
      const x = padX + (idx / (pts.length - 1)) * innerW;
      const y = padY + innerH - (Math.max(0, Math.min(100, v)) / 100) * innerH;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });

    const lastVal = pts[pts.length - 1];
    const strokeColor = fgMetaByScore(lastVal).color;
    const midY = (padY + innerH * 0.5).toFixed(1);
    const poly = coords.map(([x, y]) => `${x},${y}`).join(" ");
    const area =
      `M ${coords[0][0]} ${h - padY} ` +
      coords.map(([x, y]) => `L ${x} ${y}`).join(" ") +
      ` L ${coords[coords.length - 1][0]} ${h - padY} Z`;
    const last = coords[coords.length - 1];

    return `
      <svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" fill="none" aria-hidden="true">
        <line x1="${padX}" y1="${midY}" x2="${w - padX}" y2="${midY}" stroke="rgba(255,255,255,0.12)" stroke-dasharray="3 3" />
        <path d="${area}" fill="${strokeColor}" opacity="0.14" />
        <polyline points="${poly}" stroke="${strokeColor}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${last[0]}" cy="${last[1]}" r="3" fill="${strokeColor}" />
      </svg>
    `;
  }

  function renderFearGreed() {
    const panel = $("#fear-greed-panel");
    const updLbl = $("#fg-updated-label");
    if (!panel) return;

    const fg = state.data.fear_greed || (state.data.daily_brief && state.data.daily_brief.fear_greed) || {};
    const cnn = fg.cnn_stock;
    const crypto = fg.crypto;

    if (!cnn) {
      panel.innerHTML = '<div class="empty-state">暫無恐懼與貪婪指數資料，請稍後點擊「即時刷新報價」重試。</div>';
      return;
    }

    if (updLbl) {
      updLbl.textContent = cnn.updated_tw ? `CNN 最新更新：${cnn.updated_tw}` : "CNN Business 即時市場情緒";
    }

    const meta = fgMetaByScore(cnn.score);
    const delta = Number(cnn.delta_1d || 0);
    const deltaSign = delta > 0 ? "+" : "";
    const hist30 = cnn.history_30d || [];
    const rangeTxt =
      hist30.length >= 2 ? `${hist30[0].date} – ${hist30[hist30.length - 1].date}` : "近 30 日";

    const histRows = [
      { label: "前日收盤", val: cnn.previous_close },
      { label: "一週前", val: cnn.previous_1_week },
      { label: "一個月前", val: cnn.previous_1_month },
      { label: "一年前", val: cnn.previous_1_year },
    ];

    const subs = cnn.sub_indicators || [];
    const subsHtml = subs.length
      ? subs
          .map((sub) => {
            const sm = fgMetaByScore(sub.score);
            const pctW = Math.max(4, Math.min(100, Number(sub.score) || 0));
            return `
              <div class="fg-sub-row" title="${escHtml(sub.desc || sub.name)}">
                <span class="fg-sub-name">${escHtml(sub.name)}</span>
                <div class="fg-bar-track">
                  <div class="fg-bar-fill" style="width:${pctW.toFixed(0)}%;background:${sm.color}"></div>
                </div>
                <span class="fg-sub-score">${formatNumber(sub.score, 1)}</span>
                <span class="fg-pill fg-pill--${sm.cls}">${escHtml(sub.rating_zh || sm.zh)}</span>
              </div>
            `;
          })
          .join("")
      : '<div class="mono-dim">子指標資料更新中</div>';

    let cryptoHtml = "";
    if (crypto && Number.isFinite(Number(crypto.score))) {
      const cm = fgMetaByScore(crypto.score);
      const cd = Number(crypto.delta_1d || 0);
      const cdSign = cd > 0 ? "+" : "";
      cryptoHtml = `
        <div class="fg-crypto-bar">
          <div class="fg-crypto-left">
            <span class="col-code col-code--neutral">CRYPTO F&amp;G</span>
            <span class="fg-crypto-label">加密市場風險情緒</span>
            <span class="fg-crypto-score">${formatNumber(crypto.score, 0)}</span>
            <span class="fg-pill fg-pill--${cm.cls}">${escHtml(crypto.rating_zh || cm.zh)}</span>
            <span class="mono-dim">日變動 ${cdSign}${cd.toFixed(0)}</span>
          </div>
          <a class="fg-subs-link" href="${escHtml(crypto.url || "https://alternative.me/crypto/fear-and-greed-index/")}" target="_blank" rel="noopener noreferrer">
            Alternative.me ↗
          </a>
        </div>
      `;
    }

    panel.innerHTML = `
      <div class="fg-card">
        <div class="fg-gauge-wrap">
          <div class="fg-dial-box">
            ${renderFgGaugeSvg(cnn.score)}
            <div class="fg-score-row">
              <span class="fg-score-val">${formatNumber(cnn.score, 1)}</span>
              <span class="fg-pill fg-pill--${meta.cls}">${escHtml(cnn.rating_zh || meta.zh)}</span>
              <span class="fg-score-delta">日變動 ${deltaSign}${delta.toFixed(1)}</span>
            </div>
          </div>
          <div class="fg-trend-box">
            <div class="fg-trend-head">
              <span>近 30 日情緒走勢</span>
              <span class="mono-dim">${escHtml(rangeTxt)}</span>
            </div>
            ${renderFgSparklineSvg(hist30)}
          </div>
        </div>

        <div class="fg-history-grid">
          ${histRows
            .map((h) => {
              const hm = fgMetaByScore(h.val);
              return `
                <div class="fg-hist-item">
                  <span class="fg-hist-label">${escHtml(h.label)}</span>
                  <span class="fg-hist-val" style="color:${hm.color}">${formatNumber(h.val, 1)}</span>
                  <span class="mono-dim">${escHtml(hm.zh)}</span>
                </div>
              `;
            })
            .join("")}
        </div>
      </div>

      <div class="fg-card">
        <div class="fg-subs-head">
          <span class="fg-subs-title">CNN 七大市場情緒子指標（0 極度恐懼 — 100 極度貪婪）</span>
          <a class="fg-subs-link" href="${escHtml(cnn.url || "https://edition.cnn.com/markets/fear-and-greed")}" target="_blank" rel="noopener noreferrer">
            CNN 官方來源 ↗
          </a>
        </div>
        <div class="fg-subs-list">${subsHtml}</div>
        ${cryptoHtml}
      </div>
    `;
  }

  // ========================================================================
  // 2. Render Weekly Calendar (Matrix + Timeline List + Filters)
  // ========================================================================
  function renderWeekTabs() {
    const tabsEl = $("#week-tabs");
    const windows = state.data.windows || [];
    const btns = windows.map(
      (w) => `
        <button class="seg-tab ${state.activeWeekId === w.id ? "active" : ""}" type="button" role="tab" data-week="${w.id}">
          <span>${escHtml(w.label)}</span>
          <span class="seg-tab__sub">${escHtml(w.range_display)}</span>
        </button>
      `
    );
    btns.push(`
      <button class="seg-tab ${state.activeWeekId === "ALL" ? "active" : ""}" type="button" role="tab" data-week="ALL">
        <span>全月總覽</span>
      </button>
    `);
    tabsEl.innerHTML = btns.join("");

    tabsEl.querySelectorAll("[data-week]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeWeekId = btn.dataset.week;
        renderWeekTabs();
        renderCalendar();
      });
    });
  }

  function getFilteredEvents() {
    const all = state.data.events || [];
    const windows = state.data.windows || [];
    const activeWin = windows.find((w) => w.id === state.activeWeekId);
    const q = state.searchQuery.trim().toLowerCase();
    const todayIso = getTodayIsoTaipei();

    return all.filter((ev) => {
      if (activeWin) {
        if (ev.date < activeWin.start || ev.date > activeWin.end) return false;
      } else if (!state.showPastEvents && ev.date < todayIso) {
        return false;
      }
      if (state.filterMarket !== "ALL" && ev.market !== state.filterMarket) {
        return false;
      }
      if (state.filterCat !== "ALL" && ev.category !== state.filterCat) {
        return false;
      }
      if (state.highImpactOnly && (ev.impact || 1) < 3) {
        return false;
      }
      if (q) {
        const hay = [
          ev.title,
          ev.summary,
          ev.consensus,
          ev.ai_note,
          ...(ev.tickers || []),
          ...(ev.tw_links || []),
        ]
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function buildEventCardHtml(ev) {
    const highCls = ev.impact >= 3 ? "event-card--high" : "";
    const tickersHtml = (ev.tickers || [])
      .slice(0, 4)
      .map((t) => `<span class="ticker-tag">${escHtml(t)}</span>`)
      .join("");
    const timeTitle = ev.time_us
      ? `台北時間 UTC+8（美東／美中：${ev.time_us}）`
      : "台北時間 UTC+8";

    return `
      <button type="button" class="event-card ${highCls}" data-event-id="${escHtml(ev.id)}">
        <div class="event-card__top">
          <span class="event-time" title="${escHtml(timeTitle)}">${escHtml(ev.time_tw || "全天")}</span>
          <div class="event-badges">
            <span class="badge badge--${escHtml(ev.market)}">${escHtml(ev.market)}</span>
            <span class="badge badge--cat">${escHtml(CAT_LABELS[ev.category] || ev.category)}</span>
            ${renderImpactBars(ev.impact)}
          </div>
        </div>
        <div class="event-title">${escHtml(ev.title)}</div>
        <div class="event-summary">${escHtml(ev.summary)}</div>
        ${tickersHtml ? `<div class="event-tickers">${tickersHtml}</div>` : ""}
      </button>
    `;
  }

  function renderCalendar() {
    const container = $("#calendar-container");
    const windows = state.data.windows || [];
    const activeWin = windows.find((w) => w.id === state.activeWeekId);
    const events = getFilteredEvents();
    const todayIso = getTodayIsoTaipei();

    $("#active-week-range").textContent = activeWin
      ? `${activeWin.range_display} · 共 ${events.length} 項（台北時間 UTC+8）`
      : `全部排程 · 共 ${events.length} 項（台北時間 UTC+8）`;

    // Force list mode if "ALL" month view is selected or user picked list mode
    const useList = state.viewMode === "list" || !activeWin;
    container.className = useList ? "calendar-grid calendar-grid--list" : "calendar-grid";

    if (!events.length) {
      container.innerHTML = '<div class="empty-state">目前篩選條件下無符合的財經事件，可嘗試切換週次或清除篩選。</div>';
      return;
    }

    if (useList) {
      container.innerHTML = events
        .map((ev) => {
          const wd = getWeekdayZh(ev.date);
          const hiCls = ev.impact >= 3 ? "timeline-row--high" : "";
          const usSub = ev.time_us ? `<div class="mono-dim">${escHtml(ev.time_us)}</div>` : "";
          return `
            <button type="button" class="timeline-row ${hiCls}" data-event-id="${escHtml(ev.id)}">
              <div class="mono">
                <strong>${escHtml(formatMmDd(ev.date))}</strong> <span class="mono-dim">${wd}</span>
                <div class="mono-dim">${escHtml(ev.time_tw || "全天")} (UTC+8)</div>
                ${usSub}
              </div>
              <div class="event-badges">
                <span class="badge badge--${escHtml(ev.market)}">${escHtml(ev.market)}</span>
                <span class="badge badge--cat">${escHtml(CAT_LABELS[ev.category] || ev.category)}</span>
              </div>
              <div>
                <div class="event-title">${escHtml(ev.title)}</div>
                <div class="event-summary">${escHtml(ev.consensus || ev.summary)}</div>
              </div>
              <div class="event-badges">
                ${renderImpactBars(ev.impact)}
              </div>
            </button>
          `;
        })
        .join("");
    } else {
      // Build Monday through Friday columns (plus weekend column only if an event falls on Sat/Sun)
      const colsHtml = [];
      for (let i = 0; i < 7; i++) {
        const iso = addDaysIso(activeWin.start, i);
        const dayEvents = events.filter((e) => e.date === iso);
        if (i >= 5 && !dayEvents.length) continue;
        const isToday = iso === todayIso;
        const mmdd = formatMmDd(iso);
        const wd = getWeekdayZh(iso);
        colsHtml.push(`
          <div class="day-column ${isToday ? "day-column--today" : ""}">
            <div class="day-column__head">
              <div>
                <span class="day-name">${wd}</span>
                <span class="day-date">${mmdd}</span>
              </div>
              ${isToday ? '<span class="today-tag">TODAY</span>' : `<span class="day-count">${dayEvents.length} 項</span>`}
            </div>
            <div class="day-events">
              ${
                dayEvents.length
                  ? dayEvents.map(buildEventCardHtml).join("")
                  : '<div class="day-empty">本日無篩選事件</div>'
              }
            </div>
          </div>
        `);
      }
      container.innerHTML = colsHtml.join("");
    }

    container.querySelectorAll("[data-event-id]").forEach((el) => {
      el.addEventListener("click", () => {
        const ev = (state.data.events || []).find((x) => x.id === el.dataset.eventId);
        if (ev) openDrawer(ev);
      });
    });
  }

  // ========================================================================
  // 3. Render Taiwan Monthly Revenues, Investor Conferences, and Live News
  // ========================================================================
  function renderRevenueTable() {
    const rows = (state.data.tw_revenues || []).filter((r) => {
      return state.revSector === "ALL" || r.sector === state.revSector;
    });

    const sorted = [...rows].sort((a, b) => {
      switch (state.revSort) {
        case "mom_desc":
          return b.mom_pct - a.mom_pct;
        case "rev_desc":
          return b.rev_billion - a.rev_billion;
        case "ytd_desc":
          return b.ytd_yoy_pct - a.ytd_yoy_pct;
        case "yoy_desc":
        default:
          return b.yoy_pct - a.yoy_pct;
      }
    });

    $("#count-revenue").textContent = String((state.data.tw_revenues || []).length);

    const tbody = $("#revenue-tbody");
    if (!sorted.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="table-empty">此族群暫無月營收資料</td></tr>';
      return;
    }

    const maxAbsYoy = Math.max(50, ...sorted.map((r) => Math.abs(r.yoy_pct)));

    tbody.innerHTML = sorted
      .map((r) => {
        const barWidth = Math.min(100, Math.max(6, (Math.abs(r.yoy_pct) / maxAbsYoy) * 100));
        const barDir = r.yoy_pct >= 0 ? "yoy-bar-fill--up" : "yoy-bar-fill--down";
        return `
          <tr>
            <td>
              <div class="stock-cell">
                <span class="stock-code">${escHtml(r.code)}</span>
                <span class="stock-name">${escHtml(r.name)}</span>
              </div>
            </td>
            <td>
              <span class="sector-pill">${escHtml(r.tag || r.sector)}</span>
            </td>
            <td class="num"><strong>${formatNumber(r.rev_billion, 2)}</strong></td>
            <td class="num ${directionClass(r.mom_pct)}">${formatSignedPct(r.mom_pct)}</td>
            <td class="num">
              <div class="yoy-cell">
                <strong class="${directionClass(r.yoy_pct)}">${formatSignedPct(r.yoy_pct)}</strong>
                <div class="yoy-bar-track">
                  <div class="yoy-bar-fill ${barDir}" style="width:${barWidth.toFixed(0)}%"></div>
                </div>
              </div>
            </td>
            <td class="num ${directionClass(r.ytd_yoy_pct)}">${formatSignedPct(r.ytd_yoy_pct)}</td>
            <td class="remark-cell" title="${escHtml(r.remark || r.industry)}">${escHtml(r.remark || r.industry || "—")}</td>
          </tr>
        `;
      })
      .join("");
  }

  function renderConferences() {
    const confs = state.data.tw_conferences || [];
    $("#count-conferences").textContent = String(confs.length);

    const grid = $("#conferences-grid");
    if (!confs.length) {
      grid.innerHTML = '<div class="empty-state">近期尚無排定法說會資料</div>';
      return;
    }

    grid.innerHTML = confs
      .map((c) => {
        const revTag =
          c.rev_yoy_pct !== undefined
            ? `<div>最新月營收：<strong>${formatNumber(c.rev_billion, 2)} 億</strong> (<span class="${directionClass(c.rev_yoy_pct)}">YoY ${formatSignedPct(c.rev_yoy_pct)}</span>)</div>`
            : "";
        return `
          <article class="conf-card">
            <div class="conf-card__top">
              <span class="conf-date">${escHtml(c.date)} · ${escHtml(c.time || "14:30")}</span>
              <span class="conf-theme">${escHtml(c.theme || "台股法說")}</span>
            </div>
            <div class="conf-company">
              <span class="stock-code">${escHtml(c.code)}</span> ${escHtml(c.name)}
            </div>
            <p class="conf-focus">${escHtml(c.focus)}</p>
            <div class="conf-meta">
              <div>共識／焦點：<strong>${escHtml(c.consensus || "依簡報為準")}</strong></div>
              <div>近期實績：${escHtml(c.recent || "—")}</div>
              ${revTag}
            </div>
          </article>
        `;
      })
      .join("");
  }

  function renderNews() {
    const news = state.data.news || [];
    $("#count-news").textContent = String(news.length);

    const grid = $("#news-grid");
    if (!news.length) {
      grid.innerHTML = '<div class="empty-state">暫無即時財經快訊</div>';
      return;
    }

    grid.innerHTML = news
      .map(
        (n) => `
        <a class="news-card" href="${escHtml(n.url)}" target="_blank" rel="noopener noreferrer">
          <div class="news-card__meta">
            <div class="event-badges">
              <span class="badge badge--${escHtml(n.market || "TW")}">${escHtml(n.market || "TW")}</span>
              ${(n.tags || [])
                .slice(0, 2)
                .map((t) => `<span class="badge badge--cat">${escHtml(t)}</span>`)
                .join("")}
            </div>
            <span class="mono-dim">${escHtml(n.published || "")} · ${escHtml(n.source || "")}</span>
          </div>
          <div class="news-card__title">${escHtml(n.title)} ↗</div>
        </a>
      `
      )
      .join("");
  }

  // ========================================================================
  // 5. Event Slide-over Drawer & .ics Export
  // ========================================================================
  function openDrawer(ev) {
    state.selectedEvent = ev;
    $("#drawer-badges").innerHTML = `
      <span class="badge badge--${escHtml(ev.market)}">${escHtml(ev.market)}</span>
      <span class="badge badge--cat">${escHtml(CAT_LABELS[ev.category] || ev.category)}</span>
      ${renderImpactBars(ev.impact)}
    `;
    $("#drawer-title").textContent = ev.title;
    const usPart = ev.time_us ? ` · ${ev.time_us}` : "";
    $("#drawer-datetime").textContent = `${ev.date} (${getWeekdayZh(ev.date)}) · ${ev.time_tw || "全天"} (台北時間 UTC+8${usPart})`;
    $("#drawer-summary").textContent = ev.summary || "—";
    $("#drawer-consensus").textContent = ev.consensus || "依官方正式發布數據為準";
    $("#drawer-ai-note").textContent = ev.ai_note || "—";

    const links = [...(ev.tickers || []), ...(ev.tw_links || [])];
    $("#drawer-links").innerHTML = links.length
      ? links.map((l) => `<span class="ticker-chip-lg">${escHtml(l)}</span>`).join("")
      : '<span class="mono-dim">無特定個股連動</span>';

    $("#drawer-backdrop").classList.remove("hidden");
    $("#event-drawer").classList.remove("hidden");
  }

  function closeDrawer() {
    $("#drawer-backdrop").classList.add("hidden");
    $("#event-drawer").classList.add("hidden");
    state.selectedEvent = null;
  }

  function icsEscape(text) {
    return String(text || "")
      .replace(/\\/g, "\\\\")
      .replace(/\n/g, "\\n")
      .replace(/,/g, "\\,")
      .replace(/;/g, "\\;");
  }

  function downloadIcs(events, filename) {
    const lines = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "PRODID:-//TW-US AI Finance Calendar//ZH-TW",
      "CALSCALE:GREGORIAN",
      "X-WR-CALNAME:台美股 AI 財經週曆",
      "X-WR-TIMEZONE:Asia/Taipei",
    ];

    events.forEach((ev) => {
      const ymd = ev.date.replace(/-/g, "");
      const m = /^(\d{2}):(\d{2})$/.exec(ev.time_tw || "");
      lines.push("BEGIN:VEVENT");
      lines.push(`UID:${ev.id}@ai-finance-calendar1`);
      if (m) {
        const hh = m[1];
        const mm = m[2];
        const endHourNum = Number(hh) + 1;
        const endYmd = endHourNum >= 24 ? addDaysIso(ev.date, 1).replace(/-/g, "") : ymd;
        const endH = String(endHourNum % 24).padStart(2, "0");
        lines.push(`DTSTART;TZID=Asia/Taipei:${ymd}T${hh}${mm}00`);
        lines.push(`DTEND;TZID=Asia/Taipei:${endYmd}T${endH}${mm}00`);
      } else {
        lines.push(`DTSTART;VALUE=DATE:${ymd}`);
      }
      lines.push(`SUMMARY:${icsEscape(`[${ev.market}] ${ev.title}`)}`);
      lines.push(
        `DESCRIPTION:${icsEscape(`${ev.summary || ""}\n共識：${ev.consensus || ""}\nAI 解析：${ev.ai_note || ""}`)}`
      );
      lines.push("END:VEVENT");
    });

    lines.push("END:VCALENDAR");
    const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ========================================================================
  // 6. Wire Controls & Bootstrap
  // ========================================================================
  function bindEvents() {
    $("#btn-color-mode").addEventListener("click", () => {
      applyColorMode(state.colorMode === "tw" ? "us" : "tw");
    });

    $("#btn-export-ics").addEventListener("click", () => {
      const evs = getFilteredEvents();
      if (!evs.length) return;
      downloadIcs(evs, `tw-us-ai-finance-calendar-${state.activeWeekId}.ics`);
    });

    $("#drawer-add-ics").addEventListener("click", () => {
      if (state.selectedEvent) {
        downloadIcs([state.selectedEvent], `${state.selectedEvent.id}.ics`);
      }
    });

    $("#drawer-close").addEventListener("click", closeDrawer);
    $("#drawer-backdrop").addEventListener("click", closeDrawer);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeDrawer();
    });

    // View toggle
    $$("[data-view]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.viewMode = btn.dataset.view;
        $$("[data-view]").forEach((b) => b.classList.toggle("active", b === btn));
        renderCalendar();
      });
    });

    // Market filter
    $$("[data-filter-market]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filterMarket = btn.dataset.filterMarket;
        $$("[data-filter-market]").forEach((b) => b.classList.toggle("active", b === btn));
        renderCalendar();
      });
    });

    // Category filter
    $$("[data-filter-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.filterCat = btn.dataset.filterCat;
        $$("[data-filter-cat]").forEach((b) => b.classList.toggle("active", b === btn));
        renderCalendar();
      });
    });

    // High impact, Show past & Search
    $("#chk-high-impact").addEventListener("change", (e) => {
      state.highImpactOnly = e.target.checked;
      renderCalendar();
    });

    const showPastChk = $("#chk-show-past");
    if (showPastChk) {
      showPastChk.addEventListener("change", (e) => {
        state.showPastEvents = e.target.checked;
        renderCalendar();
      });
    }

    $("#event-search").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderCalendar();
    });

    // Bottom section panel tabs
    $$("[data-panel]").forEach((tab) => {
      tab.addEventListener("click", () => {
        const target = tab.dataset.panel;
        $$("[data-panel]").forEach((t) => {
          const isAct = t === tab;
          t.classList.toggle("active", isAct);
          t.setAttribute("aria-selected", String(isAct));
        });
        $$(".data-panel").forEach((p) => p.classList.toggle("active", p.id === target));
      });
    });

    // Revenue sector filter & sort
    $$("[data-rev-sector]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.revSector = btn.dataset.revSector;
        $$("[data-rev-sector]").forEach((b) => b.classList.toggle("active", b === btn));
        renderRevenueTable();
      });
    });

    $("#rev-sort-select").addEventListener("change", (e) => {
      state.revSort = e.target.value;
      renderRevenueTable();
    });

    // Real-time oil & FX dashboard group filters
    $$("[data-oilfx-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.oilFxGroup = btn.dataset.oilfxGroup;
        $$("[data-oilfx-group]").forEach((b) => b.classList.toggle("active", b === btn));
        renderOilFxPanel();
      });
    });

    // Daily 07:00 Macro Pulse group filters
    $$("[data-macro-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.dailyMacroGroup = btn.dataset.macroGroup;
        $$("[data-macro-group]").forEach((b) => b.classList.toggle("active", b === btn));
        renderMacroPulse();
      });
    });

    // Daily 07:00 Major News category tabs
    $$("[data-daily-news]").forEach((tab) => {
      tab.addEventListener("click", () => {
        state.dailyNewsTab = tab.dataset.dailyNews;
        state.dailyNewsExpanded = false;
        $$("[data-daily-news]").forEach((t) => t.classList.toggle("active", t === tab));
        renderDailyNews();
      });
    });

    // Daily 07:00 Major News expand / collapse toggle
    const expandBtn = $("#btn-daily-news-expand");
    if (expandBtn) {
      expandBtn.addEventListener("click", () => {
        state.dailyNewsExpanded = !state.dailyNewsExpanded;
        renderDailyNews();
      });
    }

    // Daily 07:00 Major News search
    const dailySearch = $("#daily-news-search");
    if (dailySearch) {
      dailySearch.addEventListener("input", (e) => {
        state.dailyNewsQuery = e.target.value;
        renderDailyNews();
      });
    }

    // Custom Interactive Watchlist form, sort, export/import & preset chips
    const watchForm = $("#watchlist-form");
    const watchInput = $("#watchlist-input");
    if (watchForm && watchInput) {
      watchForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const raw = watchInput.value.trim();
        if (!raw) return;
        const added = addWatchItems(raw);
        if (added > 0) {
          watchInput.value = "";
        } else {
          watchInput.select();
        }
      });
    }

    const watchSortSel = $("#watchlist-sort");
    if (watchSortSel) {
      watchSortSel.addEventListener("change", (e) => {
        state.watchSort = e.target.value;
        renderWatchlist();
      });
    }

    const watchExportBtn = $("#btn-watch-export");
    if (watchExportBtn) {
      watchExportBtn.addEventListener("click", exportWatchlist);
    }

    const watchImportBtn = $("#btn-watch-import");
    const watchImportFile = $("#watchlist-import-file");
    if (watchImportBtn && watchImportFile) {
      watchImportBtn.addEventListener("click", () => watchImportFile.click());
      watchImportFile.addEventListener("change", (e) => {
        const file = e.target.files && e.target.files[0];
        if (file) {
          importWatchlistFile(file);
        }
        e.target.value = "";
      });
    }

    $$("[data-watch-preset]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const code = btn.dataset.watchPreset;
        const exists = state.watchlist.some((w) => w.code === code);
        if (exists) {
          removeWatchItem(code);
        } else {
          addWatchItems(code);
        }
      });
    });

    // Manual real-time quote refresh button
    const refreshBtn = $("#btn-refresh-live");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => {
        renderMarketSessions();
        refreshLiveQuotes({ silent: false });
        refreshLiveFearGreed();
      });
    }
  }

  // ========================================================================
  // 6B. Custom Interactive Watchlist & Quick-Nav Scroll-Spy
  // ========================================================================
  function addWatchItems(rawInput) {
    const tokens = String(rawInput || "")
      .split(/[\s,，、;]+/)
      .filter(Boolean);
    const existing = new Set(state.watchlist.map((w) => w.code));
    let addedCount = 0;

    tokens.forEach((tok) => {
      const entry = normalizeWatchEntry(tok);
      if (entry && !existing.has(entry.code)) {
        state.watchlist.push(entry);
        existing.add(entry.code);
        addedCount += 1;
      }
    });

    if (addedCount > 0) {
      saveWatchlist(state.watchlist);
      renderWatchlist();
      refreshLiveQuotes({ silent: true });
    }
    return addedCount;
  }

  function removeWatchItem(code) {
    const target = String(code || "").toUpperCase();
    state.watchlist = state.watchlist.filter((w) => w.code !== target);
    saveWatchlist(state.watchlist);
    renderWatchlist();
  }

  function exportWatchlist() {
    const payload = {
      exported_at: new Date().toISOString(),
      codes: (state.watchlist || []).map((w) => ({ code: w.code, market: w.market, name: w.name || "" })),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `my-watchlist-${getTodayIsoTaipei()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function importWatchlistFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || "").trim();
      if (!text) return;
      let codes = [];
      try {
        const parsed = JSON.parse(text);
        const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed.codes) ? parsed.codes : [];
        codes = arr.map((x) => (typeof x === "string" ? x : x && x.code)).filter(Boolean);
      } catch {
        codes = text.split(/[\s,，、;]+/).filter(Boolean);
      }
      if (codes.length) {
        addWatchItems(codes.join(","));
      }
    };
    reader.readAsText(file, "utf-8");
  }

  function getWatchChartUrl(item) {
    if (item.market === "TW") {
      return `https://www.cnyes.com/twstock/${encodeURIComponent(item.code)}`;
    }
    return `https://finance.yahoo.com/quote/${encodeURIComponent(item.code)}`;
  }

  function renderWatchlist() {
    const grid = $("#watchlist-grid");
    const countEl = $("#watchlist-count");
    if (!grid) return;

    const list = state.watchlist || [];
    if (countEl) countEl.textContent = `${list.length} 檔`;

    const addedSet = new Set(list.map((w) => w.code));
    $$("[data-watch-preset]").forEach((btn) => {
      btn.classList.toggle("is-added", addedSet.has(btn.dataset.watchPreset));
    });

    if (!list.length) {
      grid.innerHTML =
        '<div class="empty-state">尚未加入自選股，請在上方輸入台股代號（如 2330、0050）或美股代號（如 NVDA、AAPL），或點擊快速加入。</div>';
      return;
    }

    const sortedList = [...list];
    if (state.watchSort === "pct_desc") {
      sortedList.sort((a, b) => {
        const pa = state.watchQuotes[a.cnyes] ? state.watchQuotes[a.cnyes].change_pct : -9999;
        const pb = state.watchQuotes[b.cnyes] ? state.watchQuotes[b.cnyes].change_pct : -9999;
        return pb - pa;
      });
    } else if (state.watchSort === "pct_asc") {
      sortedList.sort((a, b) => {
        const pa = state.watchQuotes[a.cnyes] ? state.watchQuotes[a.cnyes].change_pct : 9999;
        const pb = state.watchQuotes[b.cnyes] ? state.watchQuotes[b.cnyes].change_pct : 9999;
        return pa - pb;
      });
    } else if (state.watchSort === "market") {
      sortedList.sort((a, b) => {
        if (a.market !== b.market) return a.market === "TW" ? -1 : 1;
        return a.code.localeCompare(b.code);
      });
    }

    grid.innerHTML = sortedList
      .map((item) => {
        const q = state.watchQuotes[item.cnyes];
        const displayName = (q && q.name) || item.name || (state.watchFetchedOnce ? "查無此代號報價" : "查詢報價中…");
        const prefix = item.market === "US" ? "$" : "";
        const priceHtml = q ? `${prefix}${formatNumber(q.price, 2)}` : "--";
        const pctHtml = q ? formatSignedPct(q.change_pct) : "--";
        const dirCls = q ? directionClass(q.change_pct) : "val-flat";
        const chgPts =
          q && Number.isFinite(q.change)
            ? `漲跌 ${q.change > 0 ? "+" : ""}${formatNumber(q.change, 2)}`
            : item.market === "TW"
              ? "台股即時報價"
              : "美股即時報價";
        const qtText = q && q.quote_time ? `報價 ${q.quote_time}` : state.watchFetchedOnce ? "請確認代號" : "同步中…";
        const chartUrl = getWatchChartUrl(item);

        return `
          <article class="watch-card">
            <div class="watch-card__top">
              <div class="watch-card__id">
                <span class="badge badge--${escHtml(item.market)}">${escHtml(item.market)}</span>
                <a
                  class="watch-card__link"
                  href="${escHtml(chartUrl)}"
                  target="_blank"
                  rel="noopener noreferrer"
                  title="開啟 ${escHtml(item.code)} ${escHtml(displayName)} 即時走勢圖"
                >
                  <span class="watch-card__sym">${escHtml(item.code)}</span>
                  <span class="watch-card__name">${escHtml(displayName)}</span>
                  <span class="watch-card__ext" aria-hidden="true">↗</span>
                </a>
              </div>
              <button
                type="button"
                class="watch-card__remove"
                data-watch-remove="${escHtml(item.code)}"
                title="移除 ${escHtml(item.code)}"
                aria-label="移除 ${escHtml(item.code)}"
              >✕</button>
            </div>
            <div class="watch-card__price-row">
              <span class="watch-card__price">${escHtml(priceHtml)}</span>
              <span class="watch-card__pct ${dirCls}">${escHtml(pctHtml)}</span>
            </div>
            <div class="watch-card__foot">
              <span>${escHtml(chgPts)}</span>
              <span>${escHtml(qtText)}</span>
            </div>
          </article>
        `;
      })
      .join("");

    grid.querySelectorAll("[data-watch-remove]").forEach((btn) => {
      btn.addEventListener("click", () => {
        removeWatchItem(btn.dataset.watchRemove);
      });
    });
  }

  function initQuickNavScrollSpy() {
    const links = $$(".quick-nav__link[href^='#']");
    if (!links.length) return;

    const pairs = links
      .map((link) => {
        const id = link.getAttribute("href").slice(1);
        const sec = document.getElementById(id);
        return sec ? { id, link, sec } : null;
      })
      .filter(Boolean);

    if (!pairs.length) return;

    const setActive = (id) => {
      pairs.forEach((p) => p.link.classList.toggle("active", p.id === id));
    };

    pairs.forEach((p) => {
      p.link.addEventListener("click", () => setActive(p.id));
    });

    let ticking = false;
    const updateOnScroll = () => {
      ticking = false;
      const offset = 128;
      let current = pairs[0].id;
      for (const p of pairs) {
        const top = p.sec.getBoundingClientRect().top;
        if (top <= offset) {
          current = p.id;
        }
      }
      setActive(current);
    };

    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          ticking = true;
          window.requestAnimationFrame(updateOnScroll);
        }
      },
      { passive: true }
    );
  }

  // ========================================================================
  // 7. Browser-Side Real-Time Cnyes Quote Engine (CORS-enabled direct fetch)
  // ========================================================================
  function formatTaipeiQuoteTime(tsSec) {
    if (!Number.isFinite(tsSec) || tsSec < 1e9) return "";
    try {
      const parts = new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Taipei",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }).formatToParts(new Date(tsSec * 1000));
      const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
      return `${map.month}/${map.day} ${map.hour}:${map.minute}`;
    } catch {
      return "";
    }
  }

  function formatTaipeiNowHms() {
    try {
      return new Intl.DateTimeFormat("en-GB", {
        timeZone: "Asia/Taipei",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }).format(new Date());
    } catch {
      return new Date().toTimeString().slice(0, 8);
    }
  }

  function rebuildLiveSummaryCards() {
    const daily = state.data && state.data.daily_brief;
    if (!daily || !Array.isArray(daily.macro_pulse) || !Array.isArray(daily.summary_cards)) return;

    const bySym = Object.fromEntries(daily.macro_pulse.map((m) => [m.symbol, m]));
    const oilFx = daily.oil_fx_quotes || state.data.oil_fx_quotes || [];
    const byOf = Object.fromEntries(oilFx.map((m) => [m.symbol, m]));
    const fmt = (m, prefix = "", suffix = "") =>
      `${prefix}${formatNumber(m.price, m.decimals ?? 2)}${suffix}（${formatSignedPct(m.change_pct)}）`;

    const usParts = [];
    if (bySym.DJI) usParts.push(`道瓊 ${fmt(bySym.DJI)}`);
    if (bySym.SPX) usParts.push(`S&P 500 ${fmt(bySym.SPX)}`);
    if (bySym.IXIC) usParts.push(`那指 ${fmt(bySym.IXIC)}`);
    if (bySym.SOX) usParts.push(`費半 ${fmt(bySym.SOX)}`);

    const fxParts = [];
    if (byOf.WTI) fxParts.push(`WTI 原油 ${fmt(byOf.WTI, "$")}`);
    if (byOf.BRENT) fxParts.push(`布蘭特 ${fmt(byOf.BRENT, "$")}`);
    if (byOf.USDTWD) fxParts.push(`美元／台幣 ${fmt(byOf.USDTWD)}`);
    if (byOf.USDJPY) fxParts.push(`美元／日圓 ${fmt(byOf.USDJPY)}`);
    if (bySym.US10YY) fxParts.push(`美債 10Y ${fmt(bySym.US10YY, "", "%")}`);
    if (bySym.TSM) fxParts.push(`台積電 ADR ${fmt(bySym.TSM, "$")}`);
    if (bySym.TAIEX) fxParts.push(`台股加權 ${fmt(bySym.TAIEX)}`);

    daily.summary_cards.forEach((c) => {
      if (c.code === "US · CLOSE" && usParts.length) {
        c.body = usParts.join("、") + "。";
      } else if ((c.code === "OIL · FX · TW" || c.code === "TW · FX · BOND") && fxParts.length) {
        c.body = fxParts.join("；") + "。";
      }
    });
  }

  async function refreshLiveQuotes({ silent = true } = {}) {
    if (!state.data && !(state.watchlist && state.watchlist.length)) return;
    const lbl = $("#refresh-live-label");
    const statusEl = $("#market-feed-status");
    if (!silent && lbl) lbl.textContent = "更新報價中…";

    // Collect all unique Cnyes symbols across strip, oil & FX, macro pulse & user watchlist
    const symsSet = new Set();
    if (state.data) {
      (state.data.market_strip || []).forEach((x) => x.cnyes && symsSet.add(x.cnyes));
      (state.data.oil_fx_quotes || []).forEach((x) => x.cnyes && symsSet.add(x.cnyes));
      ((state.data.daily_brief && state.data.daily_brief.oil_fx_quotes) || []).forEach(
        (x) => x.cnyes && symsSet.add(x.cnyes)
      );
      ((state.data.daily_brief && state.data.daily_brief.macro_pulse) || []).forEach(
        (x) => x.cnyes && symsSet.add(x.cnyes)
      );
    }
    (state.watchlist || []).forEach((w) => w.cnyes && symsSet.add(w.cnyes));

    const syms = Array.from(symsSet);
    if (!syms.length) return;

    try {
      const url = `https://ws.api.cnyes.com/ws/api/v1/quote/quotes/${syms.join(",")}`;
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (json.statusCode !== 200 || !Array.isArray(json.data)) {
        throw new Error("Invalid Cnyes quote response");
      }

      const liveMap = {};
      json.data.forEach((row) => {
        if (!row || typeof row !== "object") return;
        const sym = String(row["0"] || "").trim();
        if (!sym) return;
        const rawPrice = row["6"] !== null && row["6"] !== undefined ? Number(row["6"]) : NaN;
        const rawPrev = row["21"] !== null && row["21"] !== undefined ? Number(row["21"]) : NaN;

        let price, prev, change, changePct;
        if (Number.isFinite(rawPrice) && rawPrice > 0) {
          price = rawPrice;
          prev = Number.isFinite(rawPrev) && rawPrev > 0 ? rawPrev : price;
          const rawChg = row["11"] !== null && row["11"] !== undefined ? Number(row["11"]) : NaN;
          const rawPct = row["56"] !== null && row["56"] !== undefined ? Number(row["56"]) : NaN;
          change = Number.isFinite(rawChg) ? rawChg : price - prev;
          changePct = Number.isFinite(rawPct) ? rawPct : prev ? (change / prev) * 100 : 0;
        } else if (Number.isFinite(rawPrev) && rawPrev > 0) {
          // Pre-open session reset: Cnyes sets field 6 to null; show latest official close cleanly
          price = rawPrev;
          prev = rawPrev;
          change = 0;
          changePct = 0;
        } else {
          return;
        }

        const rawHigh = row["12"] !== null && row["12"] !== undefined ? Number(row["12"]) : NaN;
        const rawLow = row["13"] !== null && row["13"] !== undefined ? Number(row["13"]) : NaN;
        const dayHigh = Number.isFinite(rawHigh) && rawHigh > 0 ? rawHigh : price;
        const dayLow = Number.isFinite(rawLow) && rawLow > 0 ? rawLow : price;
        const qTs = Number(row["200007"]) || 0;
        const prec = sym.includes(":FOREX") ? 4 : sym.includes("YY:FUTURES") ? 3 : 2;
        const displayName = String(row["200009"] || "").trim();

        liveMap[sym] = {
          name: displayName,
          price: Number(price.toFixed(prec)),
          prev_close: Number(prev.toFixed(prec)),
          change: Number(change.toFixed(prec)),
          change_pct: Number(changePct.toFixed(2)),
          day_high: Number(dayHigh.toFixed(prec)),
          day_low: Number(dayLow.toFixed(prec)),
          quote_ts: qTs,
          quote_time: formatTaipeiQuoteTime(qTs),
        };
      });

      const applyQuote = (item) => {
        const q = item && item.cnyes ? liveMap[item.cnyes] : null;
        if (!q) return;
        item.price = q.price;
        item.prev_close = q.prev_close;
        item.change = q.change;
        item.change_pct = q.change_pct;
        item.day_high = q.day_high;
        item.day_low = q.day_low;
        item.quote_ts = q.quote_ts;
        item.quote_time = q.quote_time;
      };

      // Update custom watchlist quotes & cache discovered stock names
      let nameUpdated = false;
      (state.watchlist || []).forEach((w) => {
        const q = liveMap[w.cnyes];
        if (q) {
          state.watchQuotes[w.cnyes] = q;
          if (q.name && q.name !== w.name) {
            w.name = q.name;
            nameUpdated = true;
          }
        }
      });
      if (nameUpdated) {
        saveWatchlist(state.watchlist);
      }
      state.watchFetchedOnce = true;

      if (state.data) {
        (state.data.market_strip || []).forEach(applyQuote);
        (state.data.oil_fx_quotes || []).forEach(applyQuote);
        ((state.data.daily_brief && state.data.daily_brief.oil_fx_quotes) || []).forEach(applyQuote);
        ((state.data.daily_brief && state.data.daily_brief.macro_pulse) || []).forEach(applyQuote);

        rebuildLiveSummaryCards();
        renderMarketStrip();
        renderDailyBrief();
      }
      renderWatchlist();

      const nowHms = formatTaipeiNowHms();
      if (statusEl) statusEl.textContent = `LIVE · ${nowHms}`;
      const meta = (state.data && state.data.meta) || {};
      const updatedEl = $("#meta-updated");
      if (updatedEl) {
        updatedEl.textContent = `即時報價：${nowHms} UTC+8 · 新聞同步：${meta.updated_at || "--"}`;
      }
      if (!silent && lbl) {
        lbl.textContent = `已更新 ${nowHms}`;
        setTimeout(() => {
          if (lbl) lbl.textContent = "即時刷新報價";
        }, 2500);
      }
    } catch (err) {
      console.warn("Live Cnyes quote refresh skipped:", err);
      state.watchFetchedOnce = true;
      renderWatchlist();
      if (statusEl) statusEl.textContent = "SNAPSHOT";
      if (!silent && lbl) {
        lbl.textContent = "更新失敗，重試";
        setTimeout(() => {
          if (lbl) lbl.textContent = "即時刷新報價";
        }, 2500);
      }
    }
  }

  const CNN_SUB_LABELS = [
    ["market_momentum_sp500", "標普 500 動能", "S&P 500 相對 125 日均線"],
    ["stock_price_strength", "股價強度", "NYSE 52 週新高／新低比"],
    ["stock_price_breadth", "股價廣度", "麥克連成交量廣度指標"],
    ["put_call_options", "選擇權 Put/Call", "5 日賣權／買權避險比"],
    ["market_volatility_vix", "市場波動率 VIX", "VIX 與 50 日均線乖離"],
    ["junk_bond_demand", "垃圾債需求", "高收益債與投資級債利差"],
    ["safe_haven_demand", "避險需求", "股債近 20 日報酬差"],
  ];

  async function refreshLiveFearGreed() {
    if (!state.data) return;
    if (!state.data.fear_greed) state.data.fear_greed = {};
    let updated = false;

    try {
      const resp = await fetch("https://production.dataviz.cnn.io/index/fearandgreed/graphdata", {
        cache: "no-store",
      });
      if (resp.ok) {
        const cnn = await resp.json();
        const fg = cnn && cnn.fear_and_greed;
        const score = fg ? Number(fg.score) : NaN;
        if (Number.isFinite(score) && score >= 0) {
          const prevClose = Number.isFinite(Number(fg.previous_close)) ? Number(fg.previous_close) : score;
          const tsMs = fg.timestamp ? Date.parse(fg.timestamp) : NaN;
          let updTw = "";
          if (Number.isFinite(tsMs)) {
            const qt = formatTaipeiQuoteTime(tsMs / 1000);
            const yr = new Date(tsMs).getUTCFullYear();
            updTw = qt ? `${yr}-${qt.replace("/", "-")} UTC+8` : "";
          }
          const subIndicators = CNN_SUB_LABELS.map(([key, name, desc]) => {
            const sub = cnn[key];
            if (!sub || sub.score === undefined || sub.score === null) return null;
            const s = Number(Number(sub.score).toFixed(1));
            const sm = fgMetaByScore(s);
            return { key, name, desc, score: s, rating: sub.rating || sm.cls, rating_zh: sm.zh };
          }).filter(Boolean);

          const histRaw = (cnn.fear_and_greed_historical && cnn.fear_and_greed_historical.data) || [];
          const history30d = histRaw.slice(-30).map((pt) => {
            const qt = formatTaipeiQuoteTime(Number(pt.x) / 1000);
            return {
              date: qt ? qt.slice(0, 5) : "",
              score: Number(Number(pt.y).toFixed(1)),
            };
          });

          const m = fgMetaByScore(score);
          state.data.fear_greed.cnn_stock = {
            score: Number(score.toFixed(1)),
            rating: fg.rating || m.cls,
            rating_zh: m.zh,
            delta_1d: Number((score - prevClose).toFixed(1)),
            previous_close: Number(prevClose.toFixed(1)),
            previous_1_week: Number(Number(fg.previous_1_week ?? score).toFixed(1)),
            previous_1_month: Number(Number(fg.previous_1_month ?? score).toFixed(1)),
            previous_1_year: Number(Number(fg.previous_1_year ?? score).toFixed(1)),
            timestamp_iso: fg.timestamp || "",
            updated_tw: updTw,
            sub_indicators: subIndicators,
            history_30d: history30d,
            source: "CNN Business Fear & Greed Index",
            url: "https://edition.cnn.com/markets/fear-and-greed",
          };
          updated = true;
        }
      }
    } catch (err) {
      console.warn("Live CNN Fear & Greed refresh skipped:", err);
    }

    try {
      const resp = await fetch("https://api.alternative.me/fng/?limit=7", { cache: "no-store" });
      if (resp.ok) {
        const alt = await resp.json();
        const rows = (alt && alt.data) || [];
        if (rows.length) {
          const val = Number(rows[0].value);
          const prev = rows.length > 1 ? Number(rows[1].value) : val;
          if (Number.isFinite(val)) {
            const cm = fgMetaByScore(val);
            state.data.fear_greed.crypto = {
              score: val,
              rating: rows[0].value_classification || cm.cls,
              rating_zh: cm.zh,
              delta_1d: Number((val - prev).toFixed(1)),
              previous_close: prev,
              updated_tw: formatTaipeiQuoteTime(Number(rows[0].timestamp)),
              history_7d: rows.map((r) => Number(r.value)).reverse(),
              source: "Alternative.me Crypto Fear & Greed",
              url: "https://alternative.me/crypto/fear-and-greed-index/",
            };
            updated = true;
          }
        }
      }
    } catch (err) {
      console.warn("Live Crypto Fear & Greed refresh skipped:", err);
    }

    if (updated) {
      renderFearGreed();
    }
  }

  async function init() {
    applyColorMode(state.colorMode);
    bindEvents();
    renderMarketSessions();
    renderWatchlist();
    initQuickNavScrollSpy();

    try {
      const resp = await fetch(`./data/calendar-data.json?v=${Date.now()}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();

      renderMarketStrip();
      renderMetaAndBrief();
      renderDailyBrief();
      renderWeekTabs();
      renderCalendar();
      renderRevenueTable();
      renderConferences();
      renderNews();

      // Immediately fetch real-time quotes & Fear & Greed directly in browser, then auto-refresh every 60s
      refreshLiveQuotes({ silent: true });
      refreshLiveFearGreed();
      setInterval(() => {
        renderMarketSessions();
        if (!document.hidden) {
          refreshLiveQuotes({ silent: true });
        }
      }, 60000);
    } catch (err) {
      console.error("Failed to load calendar-data.json:", err);
      $("#calendar-container").innerHTML =
        '<div class="empty-state">資料載入失敗，請重新整理頁面或檢查 GitHub Actions 更新狀態。</div>';
    }
  }

  init();
})();
