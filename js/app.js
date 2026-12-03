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

  const state = {
    data: null,
    activeWeekId: "w0", // w0 | w1 | w2 | ALL
    viewMode: "grid", // grid | list
    filterMarket: "ALL",
    filterCat: "ALL",
    highImpactOnly: false,
    searchQuery: "",
    dailyMacroGroup: "ALL", // ALL | US | TW | MACRO
    dailyNewsTab: "all", // all | headline | macro | us | tw
    dailyNewsQuery: "",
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
        const dirCls = directionClass(item.change_pct);
        const hiCls = item.highlight ? "ticker-pill--highlight" : "";
        return `
          <div class="ticker-pill ${hiCls}" role="listitem">
            <span class="ticker-pill__name">${escHtml(item.display)}</span>
            <span class="ticker-pill__price">${formatNumber(item.price, dec)}</span>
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
    $("#brief-spcx").textContent = brief.spcx_focus || "—";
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
    $("#spcx-rev-period").textContent = `營收期別：${(meta.revenue_period || "--").split("（")[0]}`;
  }

  // ========================================================================
  // 1B. Render Daily 07:00 TW-US Macro & Major News Morning Briefing
  // ========================================================================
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

    const groupLabels = { US: "美股", TW: "台股", MACRO: "總經" };
    grid.innerHTML = items
      .map((m) => {
        const dec = m.decimals ?? 2;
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
            <div class="macro-card__price">${formatNumber(m.price, dec)}</div>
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
    if (!grid) return;
    if (!filtered.length) {
      grid.innerHTML = '<div class="empty-state">查無符合條件的每日重大新聞，請嘗試切換分類或清除關鍵字。</div>';
      return;
    }

    grid.innerHTML = filtered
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

    renderMacroPulse();
    renderDailyNews();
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

    return all.filter((ev) => {
      if (activeWin) {
        if (ev.date < activeWin.start || ev.date > activeWin.end) return false;
      }
      if (state.filterMarket !== "ALL") {
        if (state.filterMarket === "SPCX") {
          const isSpcx =
            ev.market === "SPCX" ||
            (ev.tickers || []).some((t) => ["SPCX", "TSLA", "2313", "3491"].includes(t)) ||
            (ev.title + ev.summary).toUpperCase().includes("SPCX") ||
            (ev.title + ev.summary).includes("低軌衛星");
          if (!isSpcx) return false;
        } else if (ev.market !== state.filterMarket) {
          return false;
        }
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
    const spcxCls = ev.market === "SPCX" || (ev.tickers || []).includes("SPCX") ? "event-card--spcx" : "";
    const highCls = ev.impact >= 3 ? "event-card--high" : "";
    const tickersHtml = (ev.tickers || [])
      .slice(0, 4)
      .map((t) => `<span class="ticker-tag">${escHtml(t)}</span>`)
      .join("");
    const timeTitle = ev.time_us
      ? `台北時間 UTC+8（美東／美中：${ev.time_us}）`
      : "台北時間 UTC+8";

    return `
      <button type="button" class="event-card ${spcxCls} ${highCls}" data-event-id="${escHtml(ev.id)}">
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
          const spcxCls = ev.market === "SPCX" ? "timeline-row--spcx" : "";
          const hiCls = ev.impact >= 3 ? "timeline-row--high" : "";
          const usSub = ev.time_us ? `<div class="mono-dim">${escHtml(ev.time_us)}</div>` : "";
          return `
            <button type="button" class="timeline-row ${spcxCls} ${hiCls}" data-event-id="${escHtml(ev.id)}">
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
  // 3. Render SPCX Spotlight & Taiwan Supply Chain
  // ========================================================================
  function renderSpcxModule() {
    const spcx = state.data.spcx || {};
    const q = spcx.quote;

    if (q) {
      $("#spcx-price").textContent = `$${formatNumber(q.price, 2)}`;
      const chgEl = $("#spcx-change");
      const sign = q.change >= 0 ? "+" : "";
      chgEl.textContent = `${sign}${formatNumber(q.change, 2)} (${formatSignedPct(q.change_pct)})`;
      chgEl.className = `spcx-change ${directionClass(q.change_pct)}`;

      $("#spcx-sparkline").innerHTML = renderSparklineSvg(q.sparkline, q.change_pct, 150, 54);
      $("#spcx-low").textContent = `$${formatNumber(q.range_5d_low, 2)}`;
      $("#spcx-high").textContent = `$${formatNumber(q.range_5d_high, 2)}`;

      const span = q.range_5d_high - q.range_5d_low;
      const pctPos = span > 0 ? Math.max(4, Math.min(96, ((q.price - q.range_5d_low) / span) * 100)) : 50;
      $("#spcx-range-marker").style.left = `${pctPos}%`;
    }

    // Peers
    const peers = spcx.peers || [];
    $("#spcx-peers").innerHTML = peers
      .map(
        (p) => `
        <div class="peer-card">
          <div>
            <div class="peer-sym">${escHtml(p.symbol)}</div>
            <div class="peer-role">${escHtml(p.role)}</div>
          </div>
          <div class="peer-price-box">
            <div class="peer-price">$${formatNumber(p.price, 2)}</div>
            <div class="peer-pct ${directionClass(p.change_pct)}">${formatSignedPct(p.change_pct)}</div>
          </div>
        </div>
      `
      )
      .join("");

    // Catalysts
    const cats = spcx.catalysts || [];
    $("#spcx-catalysts").innerHTML = cats
      .map(
        (c) => `
        <div class="catalyst-item">
          <div class="catalyst-top">
            <span class="catalyst-date">${escHtml(c.date)}</span>
            <span class="catalyst-status">${escHtml(c.status)}</span>
          </div>
          <div class="catalyst-title">${escHtml(c.title)}</div>
          <div class="catalyst-detail">${escHtml(c.detail)}</div>
        </div>
      `
      )
      .join("");

    // Taiwan Supply Chain
    const chain = spcx.tw_supply_chain || [];
    $("#spcx-tw-chain").innerHTML = chain
      .map((item) => {
        const priceHtml =
          item.price !== null && item.price !== undefined
            ? `<div class="peer-price-box">
                 <div class="peer-price">${formatNumber(item.price, 1)}</div>
                 <div class="peer-pct ${directionClass(item.change_pct)}">${formatSignedPct(item.change_pct)}</div>
               </div>`
            : `<span class="mono-dim">收盤待更新</span>`;

        const revHtml =
          item.yoy_pct !== null && item.yoy_pct !== undefined
            ? `<span>月營收 ${formatNumber(item.rev_billion, 2)} 億</span>
               <span class="${directionClass(item.yoy_pct)}">YoY ${formatSignedPct(item.yoy_pct)}</span>`
            : `<span class="mono-dim">月營收待申報</span>`;

        return `
          <article class="chain-item">
            <div class="chain-item__top">
              <div>
                <span class="chain-code">${escHtml(item.code)}</span>
                <span class="chain-name">${escHtml(item.name)}</span>
              </div>
              ${priceHtml}
            </div>
            <div class="chain-role">${escHtml(item.role)}</div>
            <div class="chain-metrics">${revHtml}</div>
          </article>
        `;
      })
      .join("");
  }

  // ========================================================================
  // 4. Render Taiwan Monthly Revenues, Investor Conferences, and Live News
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
        const spcxCls = r.sector === "SPCX低軌衛星" ? "sector-pill--spcx" : "";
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
              <span class="sector-pill ${spcxCls}">${escHtml(r.tag || r.sector)}</span>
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
      renderSpcxModule(); // Refresh sparkline stroke colors if needed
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

    // High impact & Search
    $("#chk-high-impact").addEventListener("change", (e) => {
      state.highImpactOnly = e.target.checked;
      renderCalendar();
    });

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
        $$("[data-daily-news]").forEach((t) => t.classList.toggle("active", t === tab));
        renderDailyNews();
      });
    });

    // Daily 07:00 Major News search
    const dailySearch = $("#daily-news-search");
    if (dailySearch) {
      dailySearch.addEventListener("input", (e) => {
        state.dailyNewsQuery = e.target.value;
        renderDailyNews();
      });
    }

    // Manual real-time quote refresh button
    const refreshBtn = $("#btn-refresh-live");
    if (refreshBtn) {
      refreshBtn.addEventListener("click", () => {
        refreshLiveQuotes({ silent: false });
      });
    }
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
    const fmt = (m, prefix = "") =>
      `${prefix}${formatNumber(m.price, m.decimals ?? 2)}（${formatSignedPct(m.change_pct)}）`;

    const usParts = [];
    if (bySym.DJI) usParts.push(`道瓊 ${fmt(bySym.DJI)}`);
    if (bySym.SPX) usParts.push(`S&P 500 ${fmt(bySym.SPX)}`);
    if (bySym.IXIC) usParts.push(`那指 ${fmt(bySym.IXIC)}`);
    if (bySym.SOX) usParts.push(`費半 ${fmt(bySym.SOX)}`);

    const fxParts = [];
    if (bySym.USDTWD) fxParts.push(`美元／台幣 ${fmt(bySym.USDTWD)}`);
    if (bySym.DXY) fxParts.push(`美元指數 ${fmt(bySym.DXY)}`);
    if (bySym.TLT) fxParts.push(`20年美債 ETF（TLT）${fmt(bySym.TLT, "$")}`);
    if (bySym.TSM) fxParts.push(`台積電 ADR ${fmt(bySym.TSM, "$")}`);
    if (bySym.TAIEX) fxParts.push(`台股加權 ${fmt(bySym.TAIEX)}`);

    daily.summary_cards.forEach((c) => {
      if (c.code === "US · CLOSE" && usParts.length) {
        c.body = usParts.join("、") + "。";
      } else if (c.code === "TW · FX · BOND" && fxParts.length) {
        c.body = fxParts.join("；") + "。";
      }
    });
  }

  async function refreshLiveQuotes({ silent = true } = {}) {
    if (!state.data) return;
    const lbl = $("#refresh-live-label");
    const statusEl = $("#market-feed-status");
    if (!silent && lbl) lbl.textContent = "更新報價中…";

    // Collect all unique Cnyes symbols across strip, macro pulse, SPCX peers & TW chain
    const symsSet = new Set();
    (state.data.market_strip || []).forEach((x) => x.cnyes && symsSet.add(x.cnyes));
    ((state.data.daily_brief && state.data.daily_brief.macro_pulse) || []).forEach((x) => x.cnyes && symsSet.add(x.cnyes));
    ((state.data.spcx && state.data.spcx.peers) || []).forEach((x) => x.cnyes && symsSet.add(x.cnyes));
    ((state.data.spcx && state.data.spcx.tw_supply_chain) || []).forEach((x) => x.cnyes && symsSet.add(x.cnyes));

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
        const prec = sym.includes(":FOREX") ? 3 : 2;

        liveMap[sym] = {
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

      (state.data.market_strip || []).forEach(applyQuote);
      ((state.data.daily_brief && state.data.daily_brief.macro_pulse) || []).forEach(applyQuote);
      ((state.data.spcx && state.data.spcx.peers) || []).forEach(applyQuote);
      ((state.data.spcx && state.data.spcx.tw_supply_chain) || []).forEach(applyQuote);

      if (state.data.spcx && state.data.spcx.quote && liveMap["USS:SPCX:STOCK"]) {
        const sq = liveMap["USS:SPCX:STOCK"];
        Object.assign(state.data.spcx.quote, sq);
        if (sq.day_high > state.data.spcx.quote.range_5d_high) {
          state.data.spcx.quote.range_5d_high = sq.day_high;
        }
        if (sq.day_low < state.data.spcx.quote.range_5d_low) {
          state.data.spcx.quote.range_5d_low = sq.day_low;
        }
      }

      rebuildLiveSummaryCards();
      renderMarketStrip();
      renderDailyBrief();
      renderSpcxModule();

      const nowHms = formatTaipeiNowHms();
      if (statusEl) statusEl.textContent = `LIVE · ${nowHms}`;
      const meta = state.data.meta || {};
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
      if (statusEl) statusEl.textContent = "SNAPSHOT";
      if (!silent && lbl) {
        lbl.textContent = "更新失敗，重試";
        setTimeout(() => {
          if (lbl) lbl.textContent = "即時刷新報價";
        }, 2500);
      }
    }
  }

  async function init() {
    applyColorMode(state.colorMode);
    bindEvents();

    try {
      const resp = await fetch(`./data/calendar-data.json?v=${Date.now()}`, { cache: "no-store" });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      state.data = await resp.json();

      renderMarketStrip();
      renderMetaAndBrief();
      renderDailyBrief();
      renderWeekTabs();
      renderCalendar();
      renderSpcxModule();
      renderRevenueTable();
      renderConferences();
      renderNews();

      // Immediately fetch real-time quotes directly from Cnyes in browser, then auto-refresh every 60s
      refreshLiveQuotes({ silent: true });
      setInterval(() => {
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
