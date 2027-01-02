#!/usr/bin/env python3
"""
台美股 AI 財經週曆 & 每日總經重大新聞 自動更新腳本 (Zero-dependency Python 3 stdlib)
排程：每日上午 07:00 (UTC+8) 等定時排程自動執行
資料來源：
  - 鉅亨網 Cnyes Market Quote API (美股四大指數 / 台股加權與櫃買 / 台幣匯率 / 美元指數 / 美債黃金原油)
  - 鉅亨網 Cnyes News API (頭條 / 國際總經 / 台灣總經 / 美股 / 台股 / 外匯債市 每日重大新聞)
  - TWSE 官方三大法人買賣超 (BFI82U) & OpenAPI (t187ap05_L / t187ap04_L / FMTQIK)
  - TPEx OpenAPI mopsfin_t187ap05_O & mopsfin_t187ap04_O (上櫃官方月營收與法說重訊)
  - CNN Business Fear & Greed Index & Alternative.me Crypto F&G
  - data/curated_events.json (核心總經、美股財報與台股法說會行事曆)
"""

from __future__ import annotations

import calendar
import datetime as dt
import json
import os
import ssl
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
CURATED_PATH = DATA_DIR / "curated_events.json"
OUTPUT_PATH = DATA_DIR / "calendar-data.json"

TZ_TAIPEI = dt.timezone(dt.timedelta(hours=8))
TZ_US_EASTERN = ZoneInfo("America/New_York")
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    "Accept": "application/json, text/plain, */*",
}

# Top market strip tickers (mapped to Cnyes batch quote symbols)
MARKET_TICKERS = [
    {"symbol": "^TWII", "cnyes": "TWS:TSE01:INDEX", "display": "加權指數", "short": "TAIEX", "market": "TW", "decimals": 2},
    {"symbol": "^GSPC", "cnyes": "GI:INX:INDEX", "display": "S&P 500", "short": "SPX", "market": "US", "decimals": 2},
    {"symbol": "^IXIC", "cnyes": "GI:IXIC:INDEX", "display": "那斯達克", "short": "IXIC", "market": "US", "decimals": 2},
    {"symbol": "^SOX", "cnyes": "GI:SOX:INDEX", "display": "費城半導體", "short": "SOX", "market": "US", "decimals": 2},
    {"symbol": "TSM", "cnyes": "USS:TSM:STOCK", "display": "台積電 ADR", "short": "TSM", "market": "US", "decimals": 2, "highlight": True},
    {"symbol": "NVDA", "cnyes": "USS:NVDA:STOCK", "display": "輝達", "short": "NVDA", "market": "US", "decimals": 2},
    {"symbol": "AVGO", "cnyes": "USS:AVGO:STOCK", "display": "博通", "short": "AVGO", "market": "US", "decimals": 2},
    {"symbol": "2330.TW", "cnyes": "TWS:2330:STOCK", "display": "台積電", "short": "2330", "market": "TW", "decimals": 0},
    {"symbol": "WTI", "cnyes": "GI:WTCL:INDEX", "display": "WTI 原油", "short": "WTI", "market": "OIL", "decimals": 2, "prefix": "$"},
    {"symbol": "USDTWD", "cnyes": "FX:USDTWD:FOREX", "display": "USD/TWD", "short": "TWD", "market": "FX", "decimals": 3},
]

# Real-Time International Crude Oil, Precious Metals & Major Forex Quotes (Browser 60s Live CORS)
OIL_FX_INDICATORS = [
    {
        "symbol": "WTI",
        "cnyes": "GI:WTCL:INDEX",
        "name": "WTI 紐約原油期",
        "pair": "NYMEX WTI",
        "group": "OIL",
        "unit": "美元/桶",
        "note": "美國西德州輕原油",
        "decimals": 2,
        "url": "https://invest.cnyes.com/INDEX/GI/WTCL",
    },
    {
        "symbol": "BRENT",
        "cnyes": "GI:LCO:INDEX",
        "name": "布蘭特原油期",
        "pair": "ICE BRENT",
        "group": "OIL",
        "unit": "美元/桶",
        "note": "倫敦北海國際油價基準",
        "decimals": 2,
        "url": "https://invest.cnyes.com/INDEX/GI/LCO",
    },
    {
        "symbol": "GOLD",
        "cnyes": "GI:XAUUSDOZ:INDEX",
        "name": "國際現貨黃金",
        "pair": "XAU/USD",
        "group": "OIL",
        "unit": "美元/盎司",
        "note": "避險與通膨定價指標",
        "decimals": 2,
        "url": "https://invest.cnyes.com/INDEX/GI/XAUUSDOZ",
    },
    {
        "symbol": "SILVER",
        "cnyes": "GI:XAGUSDOZ:INDEX",
        "name": "國際現貨白銀",
        "pair": "XAG/USD",
        "group": "OIL",
        "unit": "美元/盎司",
        "note": "貴金屬與工業金屬雙屬性",
        "decimals": 2,
        "url": "https://invest.cnyes.com/INDEX/GI/XAGUSDOZ",
    },
    {
        "symbol": "USDTWD",
        "cnyes": "FX:USDTWD:FOREX",
        "name": "美元／台幣",
        "pair": "USD/TWD",
        "group": "FX",
        "unit": "台幣",
        "note": "外資進出與匯兌核心",
        "decimals": 3,
        "url": "https://invest.cnyes.com/forex/detail/USDTWD/overview",
    },
    {
        "symbol": "USDJPY",
        "cnyes": "FX:USDJPY:FOREX",
        "name": "美元／日圓",
        "pair": "USD/JPY",
        "group": "FX",
        "unit": "日圓",
        "note": "日銀政策與套利交易風向",
        "decimals": 2,
        "url": "https://invest.cnyes.com/forex/detail/USDJPY/overview",
    },
    {
        "symbol": "JPYTWD",
        "cnyes": "FX:JPYTWD:FOREX",
        "name": "日圓／台幣",
        "pair": "JPY/TWD",
        "group": "FX",
        "unit": "台幣",
        "note": "日圓即時換匯參考",
        "decimals": 4,
        "url": "https://invest.cnyes.com/forex/detail/JPYTWD/overview",
    },
    {
        "symbol": "EURUSD",
        "cnyes": "FX:EURUSD:FOREX",
        "name": "歐元／美元",
        "pair": "EUR/USD",
        "group": "FX",
        "unit": "美元",
        "note": "歐美利差主要風向球",
        "decimals": 4,
        "url": "https://invest.cnyes.com/forex/detail/EURUSD/overview",
    },
    {
        "symbol": "GBPUSD",
        "cnyes": "FX:GBPUSD:FOREX",
        "name": "英鎊／美元",
        "pair": "GBP/USD",
        "group": "FX",
        "unit": "美元",
        "note": "英國央行與歐系貨幣",
        "decimals": 4,
        "url": "https://invest.cnyes.com/forex/detail/GBPUSD/overview",
    },
    {
        "symbol": "USDCNH",
        "cnyes": "FX:USDCNH:FOREX",
        "name": "美元／離岸人民幣",
        "pair": "USD/CNH",
        "group": "FX",
        "unit": "人民幣",
        "note": "亞幣與陸港風險偏好",
        "decimals": 4,
        "url": "https://invest.cnyes.com/forex/detail/USDCNH/overview",
    },
    {
        "symbol": "AUDUSD",
        "cnyes": "FX:AUDUSD:FOREX",
        "name": "澳幣／美元",
        "pair": "AUD/USD",
        "group": "FX",
        "unit": "美元",
        "note": "商品貨幣與景氣晴雨表",
        "decimals": 4,
        "url": "https://invest.cnyes.com/forex/detail/AUDUSD/overview",
    },
    {
        "symbol": "DXY",
        "cnyes": "GI:DXY:INDEX",
        "name": "美元指數",
        "pair": "DXY",
        "group": "FX",
        "unit": "指數",
        "note": "全球美元強弱總指標",
        "decimals": 2,
        "url": "https://invest.cnyes.com/INDEX/GI/DXY",
    },
]

# Daily TW-US Macroeconomic & Cross-Asset Pulse Indicators
MACRO_PULSE_INDICATORS = [
    {"symbol": "DJI", "cnyes": "GI:DJI:INDEX", "name": "道瓊工業", "group": "US", "note": "美股藍籌", "decimals": 2},
    {"symbol": "SPX", "cnyes": "GI:INX:INDEX", "name": "S&P 500", "group": "US", "note": "美股大盤", "decimals": 2},
    {"symbol": "IXIC", "cnyes": "GI:IXIC:INDEX", "name": "那斯達克", "group": "US", "note": "科技權值", "decimals": 2},
    {"symbol": "SOX", "cnyes": "GI:SOX:INDEX", "name": "費城半導體", "group": "US", "note": "AI／晶片指標", "decimals": 2},
    {"symbol": "TAIEX", "cnyes": "TWS:TSE01:INDEX", "name": "台股加權", "group": "TW", "note": "集中市場", "decimals": 2},
    {"symbol": "OTC", "cnyes": "TWS:OTC01:INDEX", "name": "台股櫃買", "group": "TW", "note": "內資中小型", "decimals": 2},
    {"symbol": "TSM", "cnyes": "USS:TSM:STOCK", "name": "台積電 ADR", "group": "TW", "note": "台股開盤風向", "decimals": 2},
    {"symbol": "US10YY", "cnyes": "GF:US10YY:FUTURES", "name": "美債 10Y 殖利率", "group": "MACRO", "note": "全球資產定價之錨", "decimals": 3, "unit": "%"},
    {"symbol": "US2YY", "cnyes": "GF:US2YY:FUTURES", "name": "美債 2Y 殖利率", "group": "MACRO", "note": "Fed 政策利率風向", "decimals": 3, "unit": "%"},
    {"symbol": "VIX", "cnyes": "GF:VIX:FUTURES", "name": "VIX 恐慌指數", "group": "MACRO", "note": "標普 30 日隱含波動", "decimals": 2},
    {"symbol": "TLT", "cnyes": "USS:TLT:STOCK", "name": "20年美債 ETF", "group": "MACRO", "note": "長債價格（反比殖利率）", "decimals": 2},
    {"symbol": "USDKRW", "cnyes": "FX:USDKRW:FOREX", "name": "美元／韓元", "group": "MACRO", "note": "亞洲出口與科技幣風向", "decimals": 2},
]

# Tracked Taiwan Monthly Revenue Watchlist (AI + Semiconductor + Networking/RF + CPO)
TW_REVENUE_WATCHLIST = [
    {"code": "2330", "name": "台積電", "sector": "AI晶片與代工", "tag": "先進製程 / CoWoS"},
    {"code": "2454", "name": "聯發科", "sector": "AI晶片與代工", "tag": "邊緣AI / ASIC"},
    {"code": "3661", "name": "世芯-KY", "sector": "AI晶片與代工", "tag": "AWS ASIC 設計"},
    {"code": "2449", "name": "京元電子", "sector": "AI晶片與代工", "tag": "AI GPU 測試"},
    {"code": "3711", "name": "日月光投控", "sector": "AI晶片與代工", "tag": "先進封裝"},
    {"code": "2317", "name": "鴻海", "sector": "AI伺服器與散熱", "tag": "GB / AI 機櫃龍頭"},
    {"code": "2382", "name": "廣達", "sector": "AI伺服器與散熱", "tag": "雲端 AI 伺服器"},
    {"code": "3231", "name": "緯創", "sector": "AI伺服器與散熱", "tag": "GPU 基板 / 伺服器"},
    {"code": "6669", "name": "緯穎", "sector": "AI伺服器與散熱", "tag": "CSP 客製化伺服器"},
    {"code": "2308", "name": "台達電", "sector": "AI伺服器與散熱", "tag": "AI 電源與液冷"},
    {"code": "3017", "name": "奇鋐", "sector": "AI伺服器與散熱", "tag": "水冷散熱模組"},
    {"code": "3324", "name": "雙鴻", "sector": "AI伺服器與散熱", "tag": "液冷板 / 分歧管"},
    {"code": "2313", "name": "華通", "sector": "網通與高頻元件", "tag": "高階 HDI + 光模組"},
    {"code": "3491", "name": "昇達科", "sector": "網通與高頻元件", "tag": "微波／毫米波元件"},
    {"code": "6285", "name": "啟碁", "sector": "網通與高頻元件", "tag": "高速網通設備"},
    {"code": "3105", "name": "穩懋", "sector": "網通與高頻元件", "tag": "化合物半導體 PA 代工"},
    {"code": "2368", "name": "金像電", "sector": "CPO與高速PCB", "tag": "AI 伺服器多層板"},
    {"code": "2383", "name": "台光電", "sector": "CPO與高速PCB", "tag": "高階 CCL 龍頭"},
    {"code": "6274", "name": "台燿", "sector": "CPO與高速PCB", "tag": "800G 交換器 CCL"},
    {"code": "3037", "name": "欣興", "sector": "CPO與高速PCB", "tag": "AI GPU ABF 載板"},
    {"code": "3081", "name": "聯亞", "sector": "CPO與高速PCB", "tag": "矽光子 / 雷射磊晶片"},
    {"code": "4979", "name": "華星光", "sector": "CPO與高速PCB", "tag": "800G / 1.6T 光收發"},
]


def fetch_json(url: str, timeout: int = 12, extra_headers: dict[str, str] | None = None) -> Any:
    hdrs = dict(HEADERS)
    if extra_headers:
        hdrs.update(extra_headers)
    req = urllib.request.Request(url, headers=hdrs)
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, timeout=timeout, context=ctx) as resp:
        return json.loads(resp.read().decode("utf-8", errors="ignore"))


def safe_float(val: Any, default: float = 0.0) -> float:
    try:
        if val is None or val == "" or val == "-":
            return default
        return float(str(val).replace(",", "").strip())
    except (ValueError, TypeError):
        return default


def fetch_cnyes_batch_quotes(cnyes_symbols: list[str]) -> dict[str, dict[str, Any]]:
    """Fetch live quotes for US/TW stocks and indices in one reliable batch request via Cnyes API."""
    unique_syms = list(dict.fromkeys(cnyes_symbols))
    out: dict[str, dict[str, Any]] = {}
    joined = ",".join(unique_syms)
    try:
        data = fetch_json(f"https://ws.api.cnyes.com/ws/api/v1/quote/quotes/{joined}", timeout=12)
        if data.get("statusCode") == 200 and isinstance(data.get("data"), list):
            for row in data["data"]:
                if not isinstance(row, dict):
                    continue
                sym = str(row.get("0", "")).strip()
                prec = 4 if ":FOREX" in sym else (3 if "YY:FUTURES" in sym else 2)
                prev_close = safe_float(row.get("21"), 0.0)
                raw_price = safe_float(row.get("6"), 0.0)
                if raw_price > 0:
                    price = raw_price
                    if prev_close <= 0:
                        prev_close = price
                    change = safe_float(row.get("11"), price - prev_close)
                    change_pct = safe_float(row.get("56"), (change / prev_close * 100.0) if prev_close else 0.0)
                elif prev_close > 0:
                    # Pre-open session reset: Cnyes sets field 6 to None; display latest official close cleanly
                    price = prev_close
                    change = 0.0
                    change_pct = 0.0
                else:
                    continue
                day_high = safe_float(row.get("12"), price) or price
                day_low = safe_float(row.get("13"), price) or price
                q_ts = int(safe_float(row.get("200007"), 0))
                q_time = (
                    dt.datetime.fromtimestamp(q_ts, TZ_TAIPEI).strftime("%m/%d %H:%M")
                    if q_ts > 1_000_000_000
                    else ""
                )
                out[sym] = {
                    "price": round(price, prec),
                    "prev_close": round(prev_close, prec),
                    "change": round(change, prec),
                    "change_pct": round(change_pct, 2),
                    "day_high": round(day_high, prec),
                    "day_low": round(day_low, prec),
                    "range_5d_high": round(day_high, prec),
                    "range_5d_low": round(day_low, prec),
                    "quote_ts": q_ts,
                    "quote_time": q_time,
                    "sparkline": [round(prev_close, prec), round(price, prec)],
                }
            return out
    except Exception as exc:
        print(f"[WARN] Cnyes batch quote error: {exc}", file=sys.stderr)

    # Individual fallback if any single symbol caused batch rejection
    for sym in unique_syms:
        try:
            data = fetch_json(f"https://ws.api.cnyes.com/ws/api/v1/quote/quotes/{sym}", timeout=8)
            if data.get("statusCode") == 200 and data.get("data"):
                row = data["data"][0]
                prec = 4 if ":FOREX" in sym else (3 if "YY:FUTURES" in sym else 2)
                prev_close = safe_float(row.get("21"), 0.0)
                raw_price = safe_float(row.get("6"), 0.0)
                if raw_price > 0:
                    price = raw_price
                    if prev_close <= 0:
                        prev_close = price
                    change = safe_float(row.get("11"), price - prev_close)
                    change_pct = safe_float(row.get("56"), (change / prev_close * 100.0) if prev_close else 0.0)
                elif prev_close > 0:
                    price = prev_close
                    change = 0.0
                    change_pct = 0.0
                else:
                    continue
                day_high = safe_float(row.get("12"), price) or price
                day_low = safe_float(row.get("13"), price) or price
                q_ts = int(safe_float(row.get("200007"), 0))
                q_time = (
                    dt.datetime.fromtimestamp(q_ts, TZ_TAIPEI).strftime("%m/%d %H:%M")
                    if q_ts > 1_000_000_000
                    else ""
                )
                out[sym] = {
                    "price": round(price, prec),
                    "prev_close": round(prev_close, prec),
                    "change": round(change, prec),
                    "change_pct": round(change_pct, 2),
                    "day_high": round(day_high, prec),
                    "day_low": round(day_low, prec),
                    "range_5d_high": round(day_high, prec),
                    "range_5d_low": round(day_low, prec),
                    "quote_ts": q_ts,
                    "quote_time": q_time,
                    "sparkline": [round(prev_close, prec), round(price, prec)],
                }
        except Exception as exc:
            print(f"[WARN] Cnyes single quote failed ({sym}): {exc}", file=sys.stderr)
    return out


def fetch_cnyes_history_5d(cnyes_symbol: str) -> dict[str, Any] | None:
    """Fetch recent daily OHLC from Cnyes charting API for sparkline & 5-day high/low range."""
    try:
        url = f"https://ws.api.cnyes.com/ws/api/v1/charting/history?symbol={urllib.parse.quote(cnyes_symbol)}&resolution=D"
        data = fetch_json(url, timeout=10)
        if data.get("statusCode") != 200:
            return None
        d = data.get("data", {})
        closes = d.get("c") or []
        highs = d.get("h") or []
        lows = d.get("l") or []
        if not closes:
            return None
        # Cnyes returns newest-first array; reverse for chronological sparkline
        recent_c = [round(safe_float(x), 2) for x in closes[:7]][::-1]
        recent_h = [safe_float(x) for x in highs[:5] if x is not None]
        recent_l = [safe_float(x) for x in lows[:5] if x is not None]
        return {
            "sparkline": recent_c,
            "range_5d_high": round(max(recent_h) if recent_h else max(recent_c), 2),
            "range_5d_low": round(min(recent_l) if recent_l else min(recent_c), 2),
        }
    except Exception as exc:
        print(f"[WARN] Cnyes charting history failed ({cnyes_symbol}): {exc}", file=sys.stderr)
        return None


def fetch_tw_monthly_revenues() -> tuple[list[dict[str, Any]], str, dict[str, dict[str, Any]]]:
    """Fetch official monthly revenues from TWSE OpenAPI and TPEx OpenAPI."""
    by_code: dict[str, dict[str, Any]] = {}
    period_label = ""

    sources = [
        ("TWSE", "https://openapi.twse.com.tw/v1/opendata/t187ap05_L"),
        ("TPEx", "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap05_O"),
    ]

    for market_type, url in sources:
        try:
            rows = fetch_json(url, timeout=15)
            if not isinstance(rows, list):
                continue
            for row in rows:
                code = str(row.get("公司代號", "")).strip()
                if not code:
                    continue
                ym_raw = str(row.get("資料年月", "")).strip()
                if ym_raw and not period_label and len(ym_raw) >= 4:
                    try:
                        roc_year = int(ym_raw[:-2])
                        month = int(ym_raw[-2:])
                        period_label = f"{roc_year + 1911}年{month}月（民國{roc_year}年{month}月）"
                    except ValueError:
                        period_label = ym_raw

                rev_k = safe_float(row.get("營業收入-當月營收"))
                prev_k = safe_float(row.get("營業收入-上月營收"))
                last_yr_k = safe_float(row.get("營業收入-去年當月營收"))
                mom = safe_float(row.get("營業收入-上月比較增減(%)"))
                yoy = safe_float(row.get("營業收入-去年同月增減(%)"))
                ytd_k = safe_float(row.get("累計營業收入-當月累計營收"))
                ytd_yoy = safe_float(row.get("累計營業收入-前期比較增減(%)"))
                remark = str(row.get("備註", "")).strip()
                if remark == "-":
                    remark = ""

                by_code[code] = {
                    "code": code,
                    "name": str(row.get("公司名稱", "")).strip(),
                    "industry": str(row.get("產業別", "")).strip(),
                    "market_type": market_type,
                    "data_ym": ym_raw,
                    "rev_billion": round(rev_k / 100000.0, 2),
                    "prev_billion": round(prev_k / 100000.0, 2),
                    "last_yr_billion": round(last_yr_k / 100000.0, 2),
                    "mom_pct": round(mom, 2),
                    "yoy_pct": round(yoy, 2),
                    "ytd_billion": round(ytd_k / 100000.0, 2),
                    "ytd_yoy_pct": round(ytd_yoy, 2),
                    "remark": remark,
                }
        except Exception as exc:
            print(f"[WARN] Monthly revenue fetch failed for {market_type}: {exc}", file=sys.stderr)

    tracked: list[dict[str, Any]] = []
    for item in TW_REVENUE_WATCHLIST:
        code = item["code"]
        rec = by_code.get(code)
        if rec:
            tracked.append({
                **rec,
                "name": item["name"],
                "sector": item["sector"],
                "tag": item["tag"],
            })

    tracked.sort(key=lambda x: x["yoy_pct"], reverse=True)
    return tracked, (period_label or "最新申報期"), by_code


def fetch_tw_live_disclosures() -> list[dict[str, Any]]:
    """Scan TWSE & TPEx daily material disclosures for investor conference (法說會) notices."""
    found: list[dict[str, Any]] = []
    endpoints = [
        ("TWSE", "https://openapi.twse.com.tw/v1/opendata/t187ap04_L"),
        ("TPEx", "https://www.tpex.org.tw/openapi/v1/mopsfin_t187ap04_O"),
    ]
    for market_type, url in endpoints:
        try:
            rows = fetch_json(url, timeout=12)
            if not isinstance(rows, list):
                continue
            for row in rows:
                subject = str(row.get("主旨", "") or row.get("主旨 ", "")).strip()
                if any(k in subject for k in ["法人說明會", "法說會", "業績發表會"]):
                    raw_date = str(row.get("發言日期", "")).strip()
                    iso_date = ""
                    if len(raw_date) == 7 and raw_date.isdigit():
                        iso_date = f"{int(raw_date[:3]) + 1911}-{raw_date[3:5]}-{raw_date[5:7]}"
                    elif len(raw_date) == 8 and raw_date.isdigit():
                        iso_date = f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}"
                    raw_time = str(row.get("發言時間", "1430")).strip()
                    time_fmt = f"{raw_time[:2]}:{raw_time[2:4]}" if len(raw_time) >= 4 and raw_time[:4].isdigit() else "14:30"
                    found.append({
                        "date": iso_date or dt.datetime.now(TZ_TAIPEI).strftime("%Y-%m-%d"),
                        "time": time_fmt,
                        "code": str(row.get("公司代號", "")).strip(),
                        "name": str(row.get("公司名稱", "")).strip(),
                        "theme": f"{market_type} 公開觀測站重訊",
                        "focus": subject,
                        "consensus": "依公司公告簡報為準",
                        "recent": f"公開資訊觀測站 {iso_date} 公告",
                        "source": market_type,
                    })
        except Exception as exc:
            print(f"[WARN] Disclosures fetch failed for {market_type}: {exc}", file=sys.stderr)
    return found


def fetch_market_news() -> list[dict[str, Any]]:
    """Fetch latest Traditional Chinese TW/US market news from Cnyes."""
    articles: list[dict[str, Any]] = []
    seen_titles: set[str] = set()

    for cat, label in [("us_stock", "美股"), ("tw_stock", "台股")]:
        try:
            url = f"https://api.cnyes.com/media/api/v1/newslist/category/{cat}?limit=20"
            data = fetch_json(url, timeout=10)
            items = data.get("items", {}).get("data", [])
            for it in items:
                title = str(it.get("title", "")).strip()
                if not title or title in seen_titles:
                    continue
                news_id = it.get("newsId")
                pub_ts = it.get("publishAt")
                pub_str = ""
                if pub_ts:
                    pub_str = dt.datetime.fromtimestamp(pub_ts, TZ_TAIPEI).strftime("%m/%d %H:%M")

                tags = []
                upper_t = title.upper()
                if any(k in upper_t for k in ["AI", "輝達", "NVDA", "台積電", "博通", "AVGO", "美光", "邁威爾", "CPO", "光通訊", "伺服器", "半導體"]):
                    tags.append("AI")
                if any(k in title for k in ["法說", "營收", "財報", "FOMC", "聯準會", "非農", "CPI"]):
                    tags.append("焦點")

                seen_titles.add(title)
                articles.append({
                    "title": title,
                    "source": f"鉅亨網 · {label}",
                    "market": "US" if cat == "us_stock" else "TW",
                    "tags": tags or [label],
                    "published": pub_str,
                    "ts": pub_ts or 0,
                    "url": f"https://news.cnyes.com/news/id/{news_id}" if news_id else "https://news.cnyes.com/",
                })
        except Exception as exc:
            print(f"[WARN] Cnyes news fetch failed ({cat}): {exc}", file=sys.stderr)

    def sort_key(a: dict[str, Any]) -> tuple[int, int]:
        priority = 2 if ("AI" in a["tags"] and "焦點" in a["tags"]) else (1 if "AI" in a["tags"] or "焦點" in a["tags"] else 0)
        return (priority, int(a.get("ts", 0)))

    articles.sort(key=sort_key, reverse=True)
    return articles[:16]


def fetch_daily_briefing_news() -> dict[str, list[dict[str, Any]]]:
    """Fetch categorized daily Taiwan & US macroeconomic and major breaking news from Cnyes."""
    feeds = [
        ("headline", "頭條焦點", "headline", "GLOBAL", 12),
        ("wd_macro", "國際總經", "macro", "US", 12),
        ("tw_macro", "台灣總經", "macro", "TW", 10),
        ("forex", "匯率債市", "macro", "GLOBAL", 8),
        ("us_stock", "美股要聞", "us", "US", 12),
        ("tw_stock", "台股要聞", "tw", "TW", 12),
    ]

    buckets: dict[str, list[dict[str, Any]]] = {
        "headline": [],
        "macro": [],
        "us": [],
        "tw": [],
    }
    seen_all: set[str] = set()
    all_items: list[dict[str, Any]] = []

    for cat, label, bucket_key, default_mkt, limit in feeds:
        try:
            url = f"https://api.cnyes.com/media/api/v1/newslist/category/{cat}?limit={limit}"
            data = fetch_json(url, timeout=10)
            items = (data.get("items") or {}).get("data") or []
            seen_bucket = {x["title"] for x in buckets[bucket_key]}

            for it in items:
                title = str(it.get("title") or "").strip()
                if not title:
                    continue
                summary = str(it.get("summary") or "").strip().replace("\r", " ").replace("\n", " ")
                if len(summary) > 110:
                    summary = summary[:109].rstrip() + "…"
                news_id = it.get("newsId")
                pub_ts = int(it.get("publishAt") or 0)
                pub_str = dt.datetime.fromtimestamp(pub_ts, TZ_TAIPEI).strftime("%m/%d %H:%M") if pub_ts else ""

                upper_t = title.upper()
                tags = [label]
                if any(k in upper_t for k in ["FED", "FOMC", "聯準會", "央行", "降息", "升息", "通膨", "CPI", "PCE", "非農", "GDP", "PMI", "殖利率", "美債", "關稅", "台幣"]):
                    if "總經" not in label:
                        tags.append("總經")
                if any(k in upper_t for k in ["AI", "輝達", "NVDA", "台積電", "博通", "AVGO", "美光", "CPO", "伺服器"]):
                    tags.append("AI")

                market = default_mkt
                if bucket_key == "headline":
                    if any(k in title for k in ["台股", "台積電", "台幣", "台灣", "金管會", "鴻海", "聯發科"]):
                        market = "TW"
                    elif any(k in upper_t for k in ["美股", "FED", "聯準會", "美國", "華爾街", "道瓊", "那指", "輝達", "TESLA", "APPLE"]):
                        market = "US"

                entry = {
                    "id": str(news_id or hash(title)),
                    "title": title,
                    "summary": summary,
                    "source": f"鉅亨網 · {label}",
                    "bucket": bucket_key,
                    "market": market,
                    "tags": tags[:3],
                    "published": pub_str,
                    "ts": pub_ts,
                    "url": f"https://news.cnyes.com/news/id/{news_id}" if news_id else "https://news.cnyes.com/",
                }

                if title not in seen_bucket:
                    buckets[bucket_key].append(entry)
                    seen_bucket.add(title)
                if title not in seen_all:
                    all_items.append(entry)
                    seen_all.add(title)
        except Exception as exc:
            print(f"[WARN] Daily news fetch failed ({cat}): {exc}", file=sys.stderr)

    for k in buckets:
        buckets[k].sort(key=lambda x: x["ts"], reverse=True)
        buckets[k] = buckets[k][:12]

    all_items.sort(key=lambda x: (1 if x["bucket"] in ("headline", "macro") else 0, x["ts"]), reverse=True)
    buckets["all"] = all_items[:24]
    return buckets


def us_eastern_to_taipei(us_date: dt.date, hour: int, minute: int) -> tuple[str, str, str]:
    """Convert a US Eastern (EST/EDT) date and time to Taipei (UTC+8) with automatic DST handling."""
    us_dt = dt.datetime(us_date.year, us_date.month, us_date.day, hour, minute, tzinfo=TZ_US_EASTERN)
    tw_dt = us_dt.astimezone(TZ_TAIPEI)
    tz_abbr = us_dt.tzname() or "ET"
    us_label = f"美東 {us_dt.strftime('%m/%d %H:%M')} {tz_abbr}"
    return tw_dt.strftime("%Y-%m-%d"), tw_dt.strftime("%H:%M"), us_label


# Official 2027 Federal Reserve FOMC decision dates (revised schedule published Nov 12, 2026)
# Format: (decision_date_us_iso, has_sep_dot_plot)
OFFICIAL_FOMC_DECISIONS: dict[tuple[int, int], tuple[str, bool]] = {
    (2027, 1): ("2027-01-27", False),
    (2027, 3): ("2027-03-17", True),
    (2027, 4): ("2027-04-28", False),
    (2027, 6): ("2027-06-09", True),
    (2027, 7): ("2027-07-28", False),
    (2027, 9): ("2027-09-15", True),
    (2027, 11): ("2027-11-17", True),
    (2028, 1): ("2028-01-26", False),
}

# Official 2027 BLS release dates (all 08:30 America/New_York)
OFFICIAL_BLS_NFP: dict[tuple[int, int], str] = {
    (2027, 1): "2027-01-08",
    (2027, 2): "2027-02-05",
    (2027, 3): "2027-03-05",
    (2027, 4): "2027-04-02",
    (2027, 5): "2027-05-07",
    (2027, 6): "2027-06-04",
    (2027, 7): "2027-07-02",
    (2027, 8): "2027-08-06",
    (2027, 9): "2027-09-03",
    (2027, 10): "2027-10-08",
    (2027, 11): "2027-11-05",
    (2027, 12): "2027-12-03",
}

OFFICIAL_BLS_CPI: dict[tuple[int, int], str] = {
    (2027, 1): "2027-01-13",
    (2027, 2): "2027-02-11",
    (2027, 3): "2027-03-10",
    (2027, 4): "2027-04-13",
    (2027, 5): "2027-05-12",
    (2027, 6): "2027-06-10",
    (2027, 7): "2027-07-14",
    (2027, 8): "2027-08-11",
    (2027, 9): "2027-09-14",
    (2027, 10): "2027-10-14",
    (2027, 11): "2027-11-10",
    (2027, 12): "2027-12-10",
}

OFFICIAL_BLS_PPI: dict[tuple[int, int], str] = {
    (2027, 1): "2027-01-14",
    (2027, 2): "2027-02-12",
    (2027, 3): "2027-03-12",
    (2027, 4): "2027-04-14",
    (2027, 5): "2027-05-13",
    (2027, 6): "2027-06-11",
    (2027, 7): "2027-07-15",
    (2027, 8): "2027-08-10",
    (2027, 9): "2027-09-10",
    (2027, 10): "2027-10-15",
    (2027, 11): "2027-11-12",
    (2027, 12): "2027-12-15",
}

# Verified 2027 BEA GDP + PCE (Personal Income & Outlays, 08:30 AM ET, bea.gov/news/schedule/full)
# Mapping: (release_year, release_month) -> (iso_date_us, gdp_label, pce_month_label)
OFFICIAL_BEA_GDP_PCE: dict[tuple[int, int], tuple[str, str, str]] = {
    (2027, 1): ("2027-01-28", "Q4 2026 GDP 初值", "12 月 PCE"),
    (2027, 2): ("2027-02-25", "Q4 2026 GDP 修正值", "1 月 PCE"),
    (2027, 3): ("2027-03-31", "Q4 2026 GDP 終值", "2 月 PCE"),
    (2027, 4): ("2027-04-29", "Q1 2027 GDP 初值", "3 月 PCE"),
    (2027, 5): ("2027-05-27", "Q1 2027 GDP 修正值", "4 月 PCE"),
    (2027, 6): ("2027-06-25", "Q1 2027 GDP 終值", "5 月 PCE"),
    (2027, 7): ("2027-07-29", "Q2 2027 GDP 初值", "6 月 PCE"),
    (2027, 8): ("2027-08-25", "Q2 2027 GDP 修正值", "7 月 PCE"),
    (2027, 9): ("2027-09-30", "Q2 2027 GDP 終值", "8 月 PCE"),
    (2027, 10): ("2027-10-28", "Q3 2027 GDP 初值", "9 月 PCE"),
    (2027, 11): ("2027-11-24", "Q3 2027 GDP 修正值", "10 月 PCE"),
    (2027, 12): ("2027-12-22", "Q3 2027 GDP 終值", "11 月 PCE"),
}

# Verified 2027 US Census Bureau Advance Monthly Retail Sales (08:30 AM ET, census.gov)
OFFICIAL_CENSUS_RETAIL: dict[tuple[int, int], str] = {
    (2027, 1): "2027-01-15",
    (2027, 2): "2027-02-17",
    (2027, 3): "2027-03-16",
    (2027, 4): "2027-04-16",
    (2027, 5): "2027-05-14",
    (2027, 6): "2027-06-16",
    (2027, 7): "2027-07-16",
    (2027, 8): "2027-08-16",
    (2027, 9): "2027-09-16",
    (2027, 10): "2027-10-15",
    (2027, 11): "2027-11-16",
    (2027, 12): "2027-12-15",
}

# Verified 2027 Taiwan Central Bank (CBC) Quarterly Monetary Policy Meetings (16:30 UTC+8)
OFFICIAL_TW_CBC: dict[tuple[int, int], tuple[str, str]] = {
    (2027, 3): ("2027-03-18", "第一季"),
    (2027, 6): ("2027-06-17", "第二季"),
    (2027, 9): ("2027-09-23", "第三季"),
    (2027, 12): ("2027-12-16", "第四季"),
}


def nth_business_day_us(year: int, month: int, n: int) -> dt.date:
    """Return the n-th US business day of (year, month), skipping weekends & Jan 1 / Jul 4 / Sep Labor Day."""
    holidays: set[dt.date] = set()
    if month == 1:
        holidays.add(dt.date(year, 1, 1))
        if dt.date(year, 1, 1).weekday() == 5:
            holidays.add(dt.date(year, 1, 3))
        elif dt.date(year, 1, 1).weekday() == 6:
            holidays.add(dt.date(year, 1, 2))
    elif month == 7:
        d4 = dt.date(year, 7, 4)
        holidays.add(d4)
        if d4.weekday() == 5:
            holidays.add(dt.date(year, 7, 3))
        elif d4.weekday() == 6:
            holidays.add(dt.date(year, 7, 5))
    elif month == 9:
        cal = calendar.monthcalendar(year, 9)
        first_mon = next(w[calendar.MONDAY] for w in cal if w[calendar.MONDAY] != 0)
        holidays.add(dt.date(year, 9, first_mon))

    count = 0
    for day in range(1, 20):
        cur = dt.date(year, month, day)
        if cur.weekday() < 5 and cur not in holidays:
            count += 1
            if count == n:
                return cur
    return dt.date(year, month, n)


def compute_us_nfp_date(year: int, month: int) -> dt.date:
    """Return official BLS Employment Situation (NFP) date when known, else holiday-aware first Friday."""
    official = OFFICIAL_BLS_NFP.get((year, month))
    if official:
        return dt.date.fromisoformat(official)
    cal = calendar.monthcalendar(year, month)
    fridays = [week[calendar.FRIDAY] for week in cal if week[calendar.FRIDAY] != 0]
    first_fri = dt.date(year, month, fridays[0])
    if month == 1 and first_fri.day == 1:
        return dt.date(year, month, fridays[1])
    if month == 7 and first_fri.day == 4:
        return dt.date(year, 7, 3)
    if month == 7 and first_fri.day == 3:
        return dt.date(year, 7, 2)
    return first_fri


def compute_tw_rev_deadline(year: int, month: int) -> dt.date:
    """Taiwan statutory monthly revenue deadline is the 10th, extended to Monday if weekend."""
    d = dt.date(year, month, 10)
    if d.weekday() == 5:  # Saturday -> Monday 12th
        return d + dt.timedelta(days=2)
    if d.weekday() == 6:  # Sunday -> Monday 11th
        return d + dt.timedelta(days=1)
    return d


def ensure_recurring_future_events(events: list[dict[str, Any]], now_tw: dt.datetime) -> list[dict[str, Any]]:
    """Ensure current + next 2 months always have full official US macro & Taiwan monthly revenue events."""
    existing_ids = {e["id"] for e in events}
    today = now_tw.date()

    def add_if_missing(ev: dict[str, Any], dedup_fn) -> None:
        if ev["id"] in existing_ids or any(dedup_fn(e) for e in events):
            return
        events.append(ev)
        existing_ids.add(ev["id"])

    for offset in (0, 1, 2):
        year = today.year + (today.month - 1 + offset) // 12
        month = (today.month - 1 + offset) % 12 + 1
        prev_month = 12 if month == 1 else month - 1
        ym_prefix = f"{year}-{month:02d}-"

        # 1. Taiwan Monthly Revenue Window Start & Statutory Deadline
        rev_deadline = compute_tw_rev_deadline(year, month)
        rev_end_iso = rev_deadline.isoformat()
        add_if_missing(
            {
                "id": f"auto-{year}{month:02d}01-tw-rev-start",
                "date": f"{year}-{month:02d}-01",
                "time_tw": "09:00",
                "market": "TW",
                "category": "revenue",
                "impact": 3,
                "tickers": ["2330", "2317", "2382", "2383"],
                "title": f"台股上市櫃 {prev_month} 月營收公布期啟動（{month}/01–{month}/{rev_deadline.day:02d}）",
                "summary": f"全市場上市櫃公司陸續公告 {prev_month} 月營收，追蹤 AI 伺服器、先進製程與半導體供應鏈成長動能。",
                "consensus": "聚焦月增（MoM）與年增（YoY）雙成長且創同期新高個股",
                "tw_links": ["2330 台積電", "2317 鴻海", "2382 廣達", "2383 台光電", "3017 奇鋐"],
                "ai_note": "系統每日自動同步 TWSE／TPEx OpenAPI 最新官方月營收榜單。",
            },
            lambda e, y=year, m=month: e["date"] == f"{y}-{m:02d}-01" and e["category"] == "revenue",
        )
        ext_note = "（原 10 日遇假日依法順延）" if rev_deadline.day > 10 else ""
        add_if_missing(
            {
                "id": f"auto-{rev_deadline.strftime('%Y%m%d')}-tw-rev-end",
                "date": rev_end_iso,
                "time_tw": "17:00",
                "market": "TW",
                "category": "revenue",
                "impact": 3,
                "tickers": ["2330", "2317", "2454", "2382", "2383"],
                "title": f"台股上市櫃 {prev_month} 月營收公告法定截止日{ext_note}",
                "summary": f"{prev_month} 月營收全數揭露截止，法人依最新營收調整單季 EPS 與目標價模型。",
                "consensus": "權值股台積電、鴻海、聯發科與 AI 供應鏈收官檢驗",
                "tw_links": ["2330 台積電", "2317 鴻海", "2454 聯發科", "2382 廣達", "2383 台光電"],
                "ai_note": "營收公布完畢後，業績優於預期之 AI 與半導體個股易成主力輪動核心。",
            },
            lambda e, p=ym_prefix: e["date"].startswith(p) and e["category"] == "revenue" and "截止" in e["title"],
        )

        # 2. US ISM Manufacturing PMI (1st business day, 10:00 AM ET)
        ism_mfg_us = nth_business_day_us(year, month, 1)
        im_d, im_t, im_us = us_eastern_to_taipei(ism_mfg_us, 10, 0)
        add_if_missing(
            {
                "id": f"auto-{ism_mfg_us.strftime('%Y%m%d')}-ism-mfg",
                "date": im_d,
                "time_tw": im_t,
                "time_us": im_us,
                "market": "US",
                "category": "macro",
                "impact": 3,
                "tickers": ["^GSPC", "^SOX"],
                "title": f"美國 {prev_month} 月 ISM 製造業 PMI",
                "summary": "美國供應管理協會（ISM）每月首個營業日發布製造業採購經理人指數，檢驗新訂單、庫存與支付價格分項。",
                "consensus": "榮枯線為 50.0，關注新訂單與價格指數變化對利率預期之影響",
                "tw_links": ["^TWII 加權指數", "2330 台積電"],
                "ai_note": "月初第一項重量級景氣指標，牽動景氣循環股與半導體評價。",
            },
            lambda e, p=ym_prefix: e["date"].startswith(p) and "ISM 製造業" in e["title"],
        )

        # 3. US ISM Services PMI (3rd business day, 10:00 AM ET)
        ism_svc_us = nth_business_day_us(year, month, 3)
        is_d, is_t, is_us = us_eastern_to_taipei(ism_svc_us, 10, 0)
        add_if_missing(
            {
                "id": f"auto-{ism_svc_us.strftime('%Y%m%d')}-ism-svc",
                "date": is_d,
                "time_tw": is_t,
                "time_us": is_us,
                "market": "US",
                "category": "macro",
                "impact": 3,
                "tickers": ["^GSPC", "^IXIC", "^SOX"],
                "title": f"美國 {prev_month} 月 ISM 非製造業（服務業）PMI",
                "summary": "美國服務業佔 GDP 比重逾七成，ISM 非製造業 PMI 與價格分項是檢驗服務通膨黏性與內需韌性的關鍵指標。",
                "consensus": "榮枯線為 50.0，聚焦商業活動與支付價格指數",
                "tw_links": ["^TWII 加權指數", "2330 台積電"],
                "ai_note": "服務業通膨與景氣數據常引發美債殖利率與科技股盤中急震。",
            },
            lambda e, p=ym_prefix: e["date"].startswith(p) and "ISM 非製造業" in e["title"],
        )

        # 4. US ADP Private Payrolls (Wednesday before NFP, 08:15 AM ET) & Official NFP (08:30 AM ET)
        nfp_us_date = compute_us_nfp_date(year, month)
        adp_us_date = nfp_us_date - dt.timedelta(days=2)
        adp_d, adp_t, adp_us = us_eastern_to_taipei(adp_us_date, 8, 15)
        add_if_missing(
            {
                "id": f"auto-{adp_us_date.strftime('%Y%m%d')}-adp",
                "date": adp_d,
                "time_tw": adp_t,
                "time_us": adp_us,
                "market": "US",
                "category": "macro",
                "impact": 2,
                "tickers": ["^GSPC", "^IXIC"],
                "title": f"美國 {prev_month} 月 ADP 小非農就業報告",
                "summary": "美國民間企業就業新增變化，作為週五官方非農就業報告（NFP）的重要前瞻指標。",
                "consensus": "關注私營部門就業增幅與薪資年增率變化",
                "tw_links": ["^TWII 加權指數"],
                "ai_note": "數據若大幅偏離預期，常在週五非農前引發短線利率預期重定價。",
            },
            lambda e, p=ym_prefix: e["date"].startswith(p) and "ADP" in e["title"],
        )

        nfp_d, nfp_t, nfp_us = us_eastern_to_taipei(nfp_us_date, 8, 30)
        add_if_missing(
            {
                "id": f"auto-{nfp_us_date.strftime('%Y%m%d')}-nfp",
                "date": nfp_d,
                "time_tw": nfp_t,
                "time_us": nfp_us,
                "market": "US",
                "category": "macro",
                "impact": 3,
                "tickers": ["^GSPC", "^IXIC", "^SOX"],
                "title": f"美國 {prev_month} 月非農就業人數（NFP）與失業率",
                "summary": "美國勞工統計局（BLS）發布官方就業報告（美東 08:30），牽動美債殖利率與聯準會利率路徑預期。",
                "consensus": "關注新增非農就業人數、失業率與平均時薪年增率",
                "tw_links": ["^TWII 加權指數", "2330 台積電"],
                "ai_note": "每月最高影響力總經數據之一，發布前後美股期指與費半波動易放大。",
            },
            lambda e, p=ym_prefix: e["date"].startswith(p)
            and ("NFP" in e["title"] or ("非農" in e["title"] and "ADP" not in e["title"] and "小非農" not in e["title"])),
        )

        # 5. Official BLS CPI (08:30 AM ET)
        cpi_iso = OFFICIAL_BLS_CPI.get((year, month))
        if cpi_iso:
            cpi_us_date = dt.date.fromisoformat(cpi_iso)
            cpi_d, cpi_t, cpi_us = us_eastern_to_taipei(cpi_us_date, 8, 30)
            add_if_missing(
                {
                    "id": f"auto-{cpi_us_date.strftime('%Y%m%d')}-cpi",
                    "date": cpi_d,
                    "time_tw": cpi_t,
                    "time_us": cpi_us,
                    "market": "US",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^GSPC", "^IXIC", "^SOX"],
                    "title": f"美國 {prev_month} 月消費者物價指數（CPI / 核心 CPI）",
                    "summary": "美國勞工統計局（BLS）發布官方通膨指標，核心 CPI 月增與住房／服務通膨直接左右聯準會政策空間。",
                    "consensus": "聚焦 CPI 與核心 CPI 年增率／月增率是否符合市場預期",
                    "tw_links": ["^TWII 加權指數", "2330 台積電"],
                    "ai_note": "全市場最敏感通膨數據，公佈瞬間常帶動 10 年美債殖利率與那指劇烈波動。",
                },
                lambda e, p=ym_prefix: e["date"].startswith(p) and "CPI" in e["title"],
            )

        # 6. Official BLS PPI (08:30 AM ET)
        ppi_iso = OFFICIAL_BLS_PPI.get((year, month))
        if ppi_iso:
            ppi_us_date = dt.date.fromisoformat(ppi_iso)
            ppi_d, ppi_t, ppi_us = us_eastern_to_taipei(ppi_us_date, 8, 30)
            add_if_missing(
                {
                    "id": f"auto-{ppi_us_date.strftime('%Y%m%d')}-ppi",
                    "date": ppi_d,
                    "time_tw": ppi_t,
                    "time_us": ppi_us,
                    "market": "US",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^GSPC", "^IXIC", "^SOX"],
                    "title": f"美國 {prev_month} 月生產者物價指數（PPI / 核心 PPI）",
                    "summary": "美國勞工統計局（BLS）發布上游批發物價數據，部分服務與醫療細項將直接匯入當月核心 PCE 計算。",
                    "consensus": "關注月增率、核心 PPI 與 PCE 相關權重項目變動",
                    "tw_links": ["^TWII 加權指數", "2330 台積電"],
                    "ai_note": "緊接 CPI 之後的第二道通膨驗證指標。",
                },
                lambda e, p=ym_prefix: e["date"].startswith(p) and "PPI" in e["title"],
            )

        # 7. Official Federal Reserve FOMC Rate Decision (14:00 ET -> next day 02:00 EDT / 03:00 EST TW)
        fomc_info = OFFICIAL_FOMC_DECISIONS.get((year, month))
        if fomc_info:
            fomc_iso, has_sep = fomc_info
            fomc_us_date = dt.date.fromisoformat(fomc_iso)
            fomc_d, fomc_t, fomc_us = us_eastern_to_taipei(fomc_us_date, 14, 0)
            _, press_t, _ = us_eastern_to_taipei(fomc_us_date, 14, 30)
            sep_label = "、點陣圖（SEP）" if has_sep else ""
            add_if_missing(
                {
                    "id": f"auto-{fomc_us_date.strftime('%Y%m%d')}-fomc",
                    "date": fomc_d,
                    "time_tw": fomc_t,
                    "time_us": f"{fomc_us}（記者會 14:30）",
                    "market": "US",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^GSPC", "^IXIC", "^SOX"],
                    "title": f"聯準會 FOMC 利率決議{sep_label}與主席記者會（{press_t}）",
                    "summary": "美國聯準會公布最新基準利率目標區間與會後聲明，並於半小時後召開主席記者會釋出前瞻指引。",
                    "consensus": "聚焦利率決議、聲明措辭變化及聯準會對通膨與就業的平衡評估",
                    "tw_links": ["^TWII 加權指數", "2330 台積電", "2881 富邦金", "2882 國泰金"],
                    "ai_note": "全球股債匯市最高等級風險事件，凌晨記者會前後常出現雙向劇烈掃盤。",
                },
                lambda e, d=fomc_d: e["date"] == d and "FOMC" in e["title"],
            )

        # 8. US Quadruple Witching (3rd Friday of Mar / Jun / Sep / Dec, 09:30 AM ET open)
        if month in (3, 6, 9, 12):
            cal = calendar.monthcalendar(year, month)
            fris = [w[calendar.FRIDAY] for w in cal if w[calendar.FRIDAY] != 0]
            qw_us_date = dt.date(year, month, fris[2])
            qw_d, qw_t, qw_us = us_eastern_to_taipei(qw_us_date, 9, 30)
            q_num = month // 3
            add_if_missing(
                {
                    "id": f"auto-{qw_us_date.strftime('%Y%m%d')}-quad-witching",
                    "date": qw_d,
                    "time_tw": qw_t,
                    "time_us": f"{qw_us} 開盤",
                    "market": "US",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^GSPC", "^IXIC", "NVDA", "TSLA"],
                    "title": f"美股第 {q_num} 季四巫日（Quadruple Witching）結算",
                    "summary": "股指期貨、股指選擇權、個股期貨與個股選擇權同日到期結算，成交量與尾盤波動顯著放大。",
                    "consensus": "留意權值股與指數 ETF 選擇權未平倉集中區間",
                    "tw_links": ["^TWII 加權指數", "2330 台積電"],
                    "ai_note": "季底機構再平衡疊加衍生品結算，尾盤易出現急拉或急殺。",
                },
                lambda e, p=ym_prefix: e["date"].startswith(p) and "四巫日" in e["title"],
            )

        # 9. Official BEA GDP + PCE Personal Income & Outlays (08:30 AM ET)
        bea_info = OFFICIAL_BEA_GDP_PCE.get((year, month))
        if bea_info:
            bea_iso, gdp_lbl, pce_lbl = bea_info
            bea_us_date = dt.date.fromisoformat(bea_iso)
            bea_d, bea_t, bea_us = us_eastern_to_taipei(bea_us_date, 8, 30)
            add_if_missing(
                {
                    "id": f"auto-{bea_us_date.strftime('%Y%m%d')}-gdp-pce",
                    "date": bea_d,
                    "time_tw": bea_t,
                    "time_us": bea_us,
                    "market": "US",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^GSPC", "^IXIC", "^SOX"],
                    "title": f"美國 {gdp_lbl} ＆ {pce_lbl} 物價指數",
                    "summary": "美國經濟分析局（BEA）同日發布實質 GDP 季增年率與聯準會最重視的 PCE／核心 PCE 通膨與個人消費支出數據。",
                    "consensus": "聚焦核心 PCE 年增率／月增率與實質個人消費動能是否符合預期",
                    "tw_links": ["^TWII 加權指數", "2330 台積電"],
                    "ai_note": "聯準會利率決策首選通膨指標，與 GDP 同步揭露常放大債市與科技股波動。",
                },
                lambda e, p=ym_prefix: e["date"].startswith(p) and "PCE" in e["title"],
            )

        # 10. Official US Census Bureau Advance Monthly Retail Sales (08:30 AM ET)
        ret_iso = OFFICIAL_CENSUS_RETAIL.get((year, month))
        if ret_iso:
            ret_us_date = dt.date.fromisoformat(ret_iso)
            ret_d, ret_t, ret_us = us_eastern_to_taipei(ret_us_date, 8, 30)
            add_if_missing(
                {
                    "id": f"auto-{ret_us_date.strftime('%Y%m%d')}-retail",
                    "date": ret_d,
                    "time_tw": ret_t,
                    "time_us": ret_us,
                    "market": "US",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^GSPC", "^IXIC", "AMZN"],
                    "title": f"美國 {prev_month} 月零售銷售月增率（Retail Sales）",
                    "summary": "美國商務部人口普查局發布零售與餐飲服務銷售初值，衡量佔美國經濟約七成的消費力道強弱。",
                    "consensus": "聚焦控制組零售銷售（Control Group）對當季 GDP 模型之影響",
                    "tw_links": ["^TWII 加權指數", "2317 鴻海"],
                    "ai_note": "消費數據若展現韌性有利股市基本面，但過熱也可能推升美債殖利率。",
                },
                lambda e, p=ym_prefix: e["date"].startswith(p) and "零售銷售" in e["title"],
            )

        # 11. Official Taiwan Central Bank (CBC) Quarterly Monetary Policy Meeting (16:30 UTC+8)
        cbc_info = OFFICIAL_TW_CBC.get((year, month))
        if cbc_info:
            cbc_iso, q_zh = cbc_info
            add_if_missing(
                {
                    "id": f"auto-{cbc_iso.replace('-', '')}-tw-cbc",
                    "date": cbc_iso,
                    "time_tw": "16:30",
                    "market": "TW",
                    "category": "macro",
                    "impact": 3,
                    "tickers": ["^TWII", "2881", "2882"],
                    "title": f"台灣央行 {year} 年{q_zh}理監事聯席會議利率決議",
                    "summary": "公布台灣最新重貼現率、全年 GDP 與 CPI 通膨預測修正，以及房市選擇性信用管制與外匯政策動向。",
                    "consensus": "關注重貼現率（現行 2.125%）調整方向、AI 出口展望與台幣匯率評論",
                    "tw_links": ["^TWII 加權指數", "2881 富邦金", "2882 國泰金", "2891 中信金"],
                    "ai_note": "央行對通膨預期與金融條件之評估，牽動台股金融權值股與台幣走勢。",
                },
                lambda e, p=ym_prefix: e["date"].startswith(p) and "台灣央行" in e["title"],
            )

    # Prune expired events older than 14 days to keep calendar-data.json lean
    cutoff_iso = (today - dt.timedelta(days=14)).isoformat()
    events = [e for e in events if e.get("date", "") >= cutoff_iso]
    events.sort(key=lambda e: (e["date"], e.get("time_tw", "99:99")))
    return events


def build_week_windows(now_tw: dt.datetime) -> list[dict[str, str]]:
    """Build 3 rolling weekly windows; switch to next trading week starting Saturday."""
    today = now_tw.date()
    is_weekend = today.weekday() in (5, 6)
    if is_weekend:
        monday = today + dt.timedelta(days=7 - today.weekday())
        labels = ["下週焦點", "隔週預告", "遠期追蹤"]
    else:
        monday = today - dt.timedelta(days=today.weekday())
        labels = ["本週焦點", "下週預告", "遠期追蹤"]

    windows = []
    for idx, label in enumerate(labels):
        start = monday + dt.timedelta(days=idx * 7)
        end = start + dt.timedelta(days=6)
        windows.append({
            "id": f"w{idx}",
            "label": label,
            "start": start.isoformat(),
            "end": end.isoformat(),
            "range_display": f"{start.month:02d}/{start.day:02d} – {end.month:02d}/{end.day:02d}",
        })
    return windows


def build_ai_brief(
    now_tw: dt.datetime,
    market_strip: list[dict[str, Any]],
    macro_pulse: list[dict[str, Any]],
    revenues: list[dict[str, Any]],
    events: list[dict[str, Any]],
    windows: list[dict[str, str]],
) -> dict[str, Any]:
    w0 = windows[0]
    week_events = [e for e in events if w0["start"] <= e["date"] <= w0["end"]]
    high_impact = [e for e in week_events if e.get("impact", 1) >= 3]

    by_sym = {m["symbol"]: m for m in market_strip}
    by_macro = {m["symbol"]: m for m in macro_pulse}
    sox = by_sym.get("^SOX")
    twii = by_sym.get("^TWII")
    spx = by_sym.get("^GSPC")
    us10y = by_macro.get("US10YY")
    tlt = by_macro.get("TLT")
    vix = by_macro.get("VIX")

    top_rev = revenues[:3]
    top_rev_text = "、".join(f"{r['name']}({r['code']}) YoY {r['yoy_pct']:+.1f}%" for r in top_rev) if top_rev else "台積電、鴻海、台光電等 AI 供應鏈"

    def short_event_label(title: str) -> str:
        t = title.split("（")[0].split("(")[0].strip()
        for sep in ["、", "：", " & ", " ＆ "]:
            if len(t) > 16 and sep in t:
                t = t.split(sep)[0].strip()
        if "營收公告法定截止" in t:
            return t.replace("台股上市櫃 ", "").replace("公告法定截止日", "截止日")
        if "營收公布期" in t:
            return t.replace("台股上市櫃 ", "").replace("正式開跑", "公布開跑")
        if "消費者物價指數" in t:
            return t.replace("消費者物價指數", "CPI")
        if "生產者物價指數" in t:
            return t.replace("生產者物價指數", "PPI")
        if "非農就業人數" in t:
            return t.replace("非農就業人數", "非農就業")
        if "聯準會 FOMC" in t:
            return "聯準會 FOMC 利率決議"
        if "ISM 非製造業" in t and "PMI" not in t:
            return f"{t} PMI"
        return t

    week_word = "下週" if w0["label"].startswith("下週") else "本週"
    week_macros = [e for e in week_events if e.get("category") == "macro"]
    macro_titles = "、".join(short_event_label(e["title"]) for e in week_macros[:2])
    bond_text = (
        f"、美債 10Y 殖利率 {us10y['price']:.3f}%（{us10y['change_pct']:+.2f}%）。"
        if us10y
        else (f"、20 年美債 ETF（TLT）${tlt['price']:.2f}（{tlt['change_pct']:+.2f}%）。" if tlt else "。")
    )
    spx_text = (
        f"S&P 500 最新報 {spx['price']:,.2f}（{spx['change_pct']:+.2f}%）{bond_text}"
        if spx
        else ""
    )
    macro_focus = (
        f"{spx_text}{week_word}美國總經核心聚焦 {macro_titles}，留意利率定價與美元／油價對科技股估值之牽動。"
        if macro_titles
        else f"{spx_text}{week_word}無重大官方通膨或利率決議，市場聚焦美債殖利率、國際油價與主要外匯走勢。"
    )

    risk_level = "高波動警戒" if (len(high_impact) >= 4 or (vix and vix["price"] >= 22)) else "審慎偏多"
    key_titles = "、".join(short_event_label(e["title"]) for e in high_impact[:3]) or "美股總經與台股月營收"

    headline = f"{week_word}（{w0['range_display']}）聚焦 {len(high_impact)} 大高影響力催化：{key_titles}"
    ai_semis_focus = (
        f"費半最新報 {sox['price']:,.2f}（{sox['change_pct']:+.2f}%）、台股加權 {twii['price']:,.2f}（{twii['change_pct']:+.2f}%）。"
        if sox and twii
        else "美台 AI 半導體與雲端基建持續主導資金流向。"
    ) + " 關注北美雲端巨頭 AI 資本支出、光通訊／ASIC 財報財測與出口管制政策表態。"

    tw_focus = f"台股進入月營收關鍵驗證期，追蹤榜單年增領先標的：{top_rev_text}；同步鎖定重點法說會對 2027 產能與毛利率指引。"

    brief: dict[str, Any] = {
        "headline": headline,
        "risk_level": risk_level,
        "vix_reading": f"{vix['price']:.2f}" if vix else "",
        "high_impact_count": len(high_impact),
        "week_event_count": len(week_events),
        "macro_focus": macro_focus,
        "ai_semis_focus": ai_semis_focus,
        "tw_focus": tw_focus,
        "generated_by": "Quant-Rule AI Brief Engine",
        "generated_at": now_tw.strftime("%Y-%m-%d %H:%M UTC+8"),
    }

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key:
        try:
            prompt = (
                "你是專業台美股機構分析師，請根據以下最新市場數據，用繁體中文寫出一段精練的 90 字以內「本週 AI 看盤策略總結」（純文字、不加標題與 markdown）：\n"
                f"區間：{w0['range_display']}，高影響事件數：{len(high_impact)}，事件：{key_titles}\n"
                f"美國總經：{macro_focus}\nAI半導體：{ai_semis_focus}\n台股月營收領先：{top_rev_text}"
            )
            gem_url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={api_key}"
            body = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode("utf-8")
            req = urllib.request.Request(gem_url, data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=12) as resp:
                res = json.loads(resp.read().decode("utf-8"))
                txt = res["candidates"][0]["content"]["parts"][0]["text"].strip()
                if txt:
                    brief["ai_strategy_note"] = txt
                    brief["generated_by"] = "Gemini AI + Live Market Feeds"
        except Exception as exc:
            print(f"[INFO] Optional Gemini enrichment skipped: {exc}", file=sys.stderr)

    return brief


def compute_next_daily_0700(now_tw: dt.datetime) -> str:
    """Compute next daily 07:00 UTC+8 scheduled update timestamp."""
    target = now_tw.replace(hour=7, minute=0, second=0, microsecond=0)
    if now_tw >= target:
        target = target + dt.timedelta(days=1)
    return target.strftime("%Y-%m-%d %H:%M UTC+8")


def build_daily_morning_brief(
    now_tw: dt.datetime,
    macro_pulse: list[dict[str, Any]],
    oil_fx_quotes: list[dict[str, Any]],
    events: list[dict[str, Any]],
    daily_news: dict[str, list[dict[str, Any]]],
) -> dict[str, Any]:
    """Build structured daily 07:00 AM TW-US macroeconomic & major news morning briefing."""
    weekdays_zh = ["週一", "週二", "週三", "週四", "週五", "週六", "週日"]
    today_iso = now_tw.strftime("%Y-%m-%d")
    wd_str = weekdays_zh[now_tw.weekday()]

    by_sym = {m["symbol"]: m for m in macro_pulse}
    by_of = {m["symbol"]: m for m in oil_fx_quotes}
    spx = by_sym.get("SPX")
    ixic = by_sym.get("IXIC")
    sox = by_sym.get("SOX")
    dji = by_sym.get("DJI")
    taiex = by_sym.get("TAIEX")
    tsm = by_sym.get("TSM")
    us10y = by_sym.get("US10YY")
    wti = by_of.get("WTI")
    brent = by_of.get("BRENT")
    usdtwd = by_of.get("USDTWD")
    usdjpy = by_of.get("USDJPY")

    us_parts = []
    if dji:
        us_parts.append(f"道瓊 {dji['price']:,.2f}（{dji['change_pct']:+.2f}%）")
    if spx:
        us_parts.append(f"S&P 500 {spx['price']:,.2f}（{spx['change_pct']:+.2f}%）")
    if ixic:
        us_parts.append(f"那指 {ixic['price']:,.2f}（{ixic['change_pct']:+.2f}%）")
    if sox:
        us_parts.append(f"費半 {sox['price']:,.2f}（{sox['change_pct']:+.2f}%）")
    us_summary = "、".join(us_parts) + "。" if us_parts else "美股最新收盤數據同步中。"

    fx_parts = []
    if wti:
        fx_parts.append(f"WTI 原油 ${wti['price']:.2f}（{wti['change_pct']:+.2f}%）")
    if brent:
        fx_parts.append(f"布蘭特 ${brent['price']:.2f}（{brent['change_pct']:+.2f}%）")
    if usdtwd:
        fx_parts.append(f"美元／台幣 {usdtwd['price']:.3f}（{usdtwd['change_pct']:+.2f}%）")
    if usdjpy:
        fx_parts.append(f"美元／日圓 {usdjpy['price']:.2f}（{usdjpy['change_pct']:+.2f}%）")
    if us10y:
        fx_parts.append(f"美債 10Y {us10y['price']:.3f}%（{us10y['change_pct']:+.2f}%）")
    if tsm:
        fx_parts.append(f"台積電 ADR ${tsm['price']:.2f}（{tsm['change_pct']:+.2f}%）")
    if taiex:
        fx_parts.append(f"台股加權 {taiex['price']:,.2f}（{taiex['change_pct']:+.2f}%）")
    tw_fx_summary = "；".join(fx_parts) + "。" if fx_parts else "油價、外匯與台股數據同步中。"

    # Collect today & next 4 upcoming macro releases
    upcoming_macro = [
        e for e in events
        if e.get("category") == "macro" and e["date"] >= today_iso
    ][:4]
    today_events = [e for e in events if e["date"] == today_iso]

    if upcoming_macro:
        next_m = upcoming_macro[0]
        macro_watch = (
            f"最近關鍵總經：{next_m['date'][5:]} {next_m.get('time_tw', '')}（{next_m.get('time_us', 'UTC+8')}）"
            f"{next_m['title']}。"
        )
        if len(upcoming_macro) > 1:
            next2 = upcoming_macro[1]
            macro_watch += f" 接續追蹤 {next2['date'][5:]} {next2.get('time_tw', '')} {next2['title']}。"
    else:
        macro_watch = "今日無高影響官方總經數據發布，焦點回歸國際油價、外匯與美債殖利率動向。"

    top_headline = (daily_news.get("headline") or daily_news.get("all") or [{}])[0].get("title", "")
    headline_line = (
        f"每日晨報焦點：{top_headline}"
        if top_headline
        else f"{today_iso}（{wd_str}）台美股總體經濟與重大新聞晨報"
    )

    morning_brief: dict[str, Any] = {
        "date_iso": today_iso,
        "date_label": f"{today_iso}（{wd_str}）每日 07:00 晨報",
        "updated_at": now_tw.strftime("%Y-%m-%d %H:%M UTC+8"),
        "headline": headline_line,
        "today_event_count": len(today_events),
        "oil_fx_quotes": oil_fx_quotes,
        "macro_pulse": macro_pulse,
        "upcoming_macro": upcoming_macro,
        "summary_cards": [
            {"code": "US · CLOSE", "tone": "cyan", "title": "美股隔夜收盤總覽", "body": us_summary},
            {"code": "OIL · FX · TW", "tone": "amber", "title": "即時油價・外匯・台股 ADR 脈動", "body": tw_fx_summary},
            {"code": "MACRO · NEXT", "tone": "neutral", "title": "近期關鍵總經數據追蹤", "body": macro_watch},
        ],
        "news_sections": daily_news,
    }

    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if api_key:
        try:
            top_titles = "\n".join(f"- {n['title']}" for n in (daily_news.get("all") or [])[:8])
            prompt = (
                "你是專業台美股總經與盤前分析師，請根據以下今日市場行情與重大新聞標題，"
                "用繁體中文寫出 100 字以內的「今日 07:00 盤前總經與新聞重點」（純文字、不加 markdown）：\n"
                f"美股：{us_summary}\n台股匯債：{tw_fx_summary}\n總經排程：{macro_watch}\n重大新聞：\n{top_titles}"
            )
            gem_url = f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={api_key}"
            body = json.dumps({"contents": [{"parts": [{"text": prompt}]}]}).encode("utf-8")
            req = urllib.request.Request(gem_url, data=body, headers={"Content-Type": "application/json"})
            with urllib.request.urlopen(req, timeout=12) as resp:
                res = json.loads(resp.read().decode("utf-8"))
                txt = res["candidates"][0]["content"]["parts"][0]["text"].strip()
                if txt:
                    morning_brief["ai_morning_note"] = txt
        except Exception as exc:
            print(f"[INFO] Optional Gemini morning brief skipped: {exc}", file=sys.stderr)

    return morning_brief


CNN_FG_SUB_LABELS = [
    ("market_momentum_sp500", "標普 500 動能", "S&P 500 相對 125 日均線"),
    ("stock_price_strength", "股價強度", "NYSE 52 週新高／新低比"),
    ("stock_price_breadth", "股價廣度", "麥克連成交量廣度指標"),
    ("put_call_options", "選擇權 Put/Call", "5 日賣權／買權避險比"),
    ("market_volatility_vix", "市場波動率 VIX", "VIX 與 50 日均線乖離"),
    ("junk_bond_demand", "垃圾債需求", "高收益債與投資級債利差"),
    ("safe_haven_demand", "避險需求", "股債近 20 日報酬差"),
]


def rating_to_zh(rating: str) -> str:
    r = str(rating or "").strip().lower()
    mapping = {
        "extreme fear": "極度恐懼",
        "fear": "恐懼",
        "neutral": "中性",
        "greed": "貪婪",
        "extreme greed": "極度貪婪",
    }
    return mapping.get(r, rating or "中性")


def score_to_rating_en(score: float) -> str:
    if score < 25:
        return "extreme fear"
    if score < 45:
        return "fear"
    if score <= 55:
        return "neutral"
    if score <= 75:
        return "greed"
    return "extreme greed"


def fetch_fear_and_greed(fallback: dict[str, Any] | None = None) -> dict[str, Any]:
    """Fetch CNN US Stock Fear & Greed Index (with 7 sub-indicators + 30d history) & Crypto F&G."""
    result: dict[str, Any] = dict(fallback) if isinstance(fallback, dict) else {}

    # 1. CNN Business Fear & Greed Index (US Stock Market)
    try:
        cnn_data = fetch_json(
            "https://production.dataviz.cnn.io/index/fearandgreed/graphdata",
            timeout=12,
            extra_headers={
                "Accept-Language": "en-US,en;q=0.9",
                "Referer": "https://www.cnn.com/markets/fear-and-greed",
            },
        )
        fg = cnn_data.get("fear_and_greed") or {}
        score = safe_float(fg.get("score"), -1.0)
        if score >= 0:
            rating_en = str(fg.get("rating") or score_to_rating_en(score)).strip().lower()
            prev_close = round(safe_float(fg.get("previous_close"), score), 1)
            prev_1w = round(safe_float(fg.get("previous_1_week"), score), 1)
            prev_1m = round(safe_float(fg.get("previous_1_month"), score), 1)
            prev_1y = round(safe_float(fg.get("previous_1_year"), score), 1)
            ts_raw = str(fg.get("timestamp") or "")
            updated_tw = ""
            if ts_raw:
                try:
                    parsed = dt.datetime.fromisoformat(ts_raw.replace("Z", "+00:00"))
                    updated_tw = parsed.astimezone(TZ_TAIPEI).strftime("%Y-%m-%d %H:%M UTC+8")
                except ValueError:
                    updated_tw = ts_raw

            sub_indicators = []
            for key, zh_name, desc in CNN_FG_SUB_LABELS:
                sub = cnn_data.get(key)
                if isinstance(sub, dict) and sub.get("score") is not None:
                    sub_score = round(safe_float(sub.get("score")), 1)
                    sub_rating = str(sub.get("rating") or score_to_rating_en(sub_score)).strip().lower()
                    sub_indicators.append({
                        "key": key,
                        "name": zh_name,
                        "desc": desc,
                        "score": sub_score,
                        "rating": sub_rating,
                        "rating_zh": rating_to_zh(sub_rating),
                    })

            hist_raw = (cnn_data.get("fear_and_greed_historical") or {}).get("data") or []
            history_30d = []
            for pt in hist_raw[-30:]:
                if isinstance(pt, dict) and pt.get("y") is not None:
                    x_ms = safe_float(pt.get("x"), 0)
                    d_str = (
                        dt.datetime.fromtimestamp(x_ms / 1000.0, TZ_TAIPEI).strftime("%m/%d")
                        if x_ms > 1e11
                        else ""
                    )
                    history_30d.append({
                        "date": d_str,
                        "score": round(safe_float(pt.get("y")), 1),
                    })

            result["cnn_stock"] = {
                "score": round(score, 1),
                "rating": rating_en,
                "rating_zh": rating_to_zh(rating_en),
                "delta_1d": round(score - prev_close, 1),
                "previous_close": prev_close,
                "previous_1_week": prev_1w,
                "previous_1_month": prev_1m,
                "previous_1_year": prev_1y,
                "timestamp_iso": ts_raw,
                "updated_tw": updated_tw,
                "sub_indicators": sub_indicators,
                "history_30d": history_30d,
                "source": "CNN Business Fear & Greed Index",
                "url": "https://edition.cnn.com/markets/fear-and-greed",
            }
    except Exception as exc:
        print(f"[WARN] CNN Fear & Greed fetch failed: {exc}", file=sys.stderr)

    # 2. Alternative.me Crypto Fear & Greed Index (Cross-market risk sentiment)
    try:
        alt_data = fetch_json("https://api.alternative.me/fng/?limit=7", timeout=10)
        rows = alt_data.get("data") or []
        if rows and isinstance(rows[0], dict):
            cur = rows[0]
            val = round(safe_float(cur.get("value")), 1)
            cls_en = str(cur.get("value_classification") or score_to_rating_en(val)).strip().lower()
            prev_val = round(safe_float(rows[1].get("value"), val), 1) if len(rows) > 1 else val
            ts_sec = int(safe_float(cur.get("timestamp"), 0))
            upd_tw = (
                dt.datetime.fromtimestamp(ts_sec, TZ_TAIPEI).strftime("%Y-%m-%d %H:%M UTC+8")
                if ts_sec > 1_000_000_000
                else ""
            )
            hist_7d = [round(safe_float(r.get("value")), 1) for r in reversed(rows)]
            result["crypto"] = {
                "score": val,
                "rating": cls_en,
                "rating_zh": rating_to_zh(cls_en),
                "delta_1d": round(val - prev_val, 1),
                "previous_close": prev_val,
                "updated_tw": upd_tw,
                "history_7d": hist_7d,
                "source": "Alternative.me Crypto Fear & Greed",
                "url": "https://alternative.me/crypto/fear-and-greed-index/",
            }
    except Exception as exc:
        print(f"[WARN] Crypto Fear & Greed fetch failed: {exc}", file=sys.stderr)

    return result


def fetch_tw_institutional_flows(fallback: dict[str, Any] | None = None) -> dict[str, Any]:
    """Fetch official TWSE Three Institutional Investors net buy/sell (BFI82U) and daily market turnover (FMTQIK)."""
    out: dict[str, Any] = dict(fallback) if isinstance(fallback, dict) else {}

    try:
        bfi = fetch_json("https://www.twse.com.tw/rwd/zh/fund/BFI82U?response=json", timeout=12)
        if bfi.get("stat") == "OK" and isinstance(bfi.get("data"), list) and bfi["data"]:
            raw_date = str(bfi.get("date") or "").strip()
            iso_date = f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}" if len(raw_date) == 8 else raw_date
            foreign_bn = 0.0
            trust_bn = 0.0
            dealer_prop_bn = 0.0
            dealer_hedge_bn = 0.0
            total_bn = 0.0

            for row in bfi["data"]:
                if not isinstance(row, list) or len(row) < 4:
                    continue
                label = str(row[0]).strip()
                diff_bn = round(safe_float(row[3]) / 1e8, 2)
                if "外資" in label:
                    foreign_bn = round(foreign_bn + diff_bn, 2)
                elif "投信" in label:
                    trust_bn = diff_bn
                elif "自營商(自行買賣)" in label:
                    dealer_prop_bn = diff_bn
                elif "自營商(避險)" in label:
                    dealer_hedge_bn = diff_bn
                elif "合計" in label:
                    total_bn = diff_bn

            dealer_total_bn = round(dealer_prop_bn + dealer_hedge_bn, 2)
            out.update({
                "date": iso_date,
                "title": str(bfi.get("title") or "三大法人買賣金額統計表"),
                "foreign_bn": foreign_bn,
                "trust_bn": trust_bn,
                "dealer_bn": dealer_total_bn,
                "dealer_prop_bn": dealer_prop_bn,
                "dealer_hedge_bn": dealer_hedge_bn,
                "total_bn": total_bn,
                "source": "TWSE 臺灣證券交易所 (BFI82U)",
            })
    except Exception as exc:
        print(f"[WARN] TWSE BFI82U institutional fetch failed: {exc}", file=sys.stderr)

    try:
        fmt = fetch_json("https://openapi.twse.com.tw/v1/exchangeReport/FMTQIK", timeout=12)
        if isinstance(fmt, list) and fmt:
            last = fmt[-1]
            tv = safe_float(last.get("TradeValue"))
            if tv > 0:
                out["turnover_bn"] = round(tv / 1e8, 2)
                raw_roc = str(last.get("Date") or "").strip()
                if len(raw_roc) == 7 and raw_roc.isdigit():
                    out["turnover_date"] = f"{int(raw_roc[:3]) + 1911}-{raw_roc[3:5]}-{raw_roc[5:7]}"
    except Exception as exc:
        print(f"[WARN] TWSE FMTQIK turnover fetch failed: {exc}", file=sys.stderr)

    return out


def main() -> None:
    now_tw = dt.datetime.now(TZ_TAIPEI)
    print(f"[INFO] Updating TW-US Daily Macro, News & AI Finance Calendar at {now_tw.isoformat()}")

    curated = json.loads(CURATED_PATH.read_text(encoding="utf-8"))
    prev_payload: dict[str, Any] = {}
    if OUTPUT_PATH.exists():
        try:
            prev_payload = json.loads(OUTPUT_PATH.read_text(encoding="utf-8"))
        except Exception:
            prev_payload = {}

    # 1. Batch-fetch all US, TW, Oil, Forex & Macro quotes in one reliable Cnyes API call
    all_cnyes_syms = (
        [m["cnyes"] for m in MARKET_TICKERS]
        + [m["cnyes"] for m in OIL_FX_INDICATORS]
        + [m["cnyes"] for m in MACRO_PULSE_INDICATORS]
    )
    quotes_map = fetch_cnyes_batch_quotes(all_cnyes_syms)

    market_strip: list[dict[str, Any]] = []
    for cfg in MARKET_TICKERS:
        q = quotes_map.get(cfg["cnyes"])
        if q:
            market_strip.append({**cfg, **q})

    oil_fx_quotes: list[dict[str, Any]] = []
    for cfg in OIL_FX_INDICATORS:
        q = quotes_map.get(cfg["cnyes"])
        if q:
            oil_fx_quotes.append({**cfg, **q})

    macro_pulse: list[dict[str, Any]] = []
    for cfg in MACRO_PULSE_INDICATORS:
        q = quotes_map.get(cfg["cnyes"])
        if q:
            macro_pulse.append({**cfg, **q})

    # 2. Official Taiwan monthly revenues (TWSE + TPEx OpenAPI)
    tw_revenues, revenue_period, rev_by_code = fetch_tw_monthly_revenues()

    # 3. Taiwan investor conferences (seed + cached upcoming + live TWSE/TPEx material disclosures)
    today_iso = now_tw.date().isoformat()
    conferences: list[dict[str, Any]] = []
    seen_conf_keys: set[tuple[str, str]] = set()
    for src_list in (
        curated.get("tw_conferences_seed", []),
        prev_payload.get("tw_conferences", []),
        fetch_tw_live_disclosures(),
    ):
        for c in src_list:
            if not isinstance(c, dict):
                continue
            code = str(c.get("code") or "").strip()
            c_date = str(c.get("date") or "").strip()
            if not code or not c_date or c_date < today_iso:
                continue
            key = (code, c_date)
            if key not in seen_conf_keys:
                seen_conf_keys.add(key)
                conferences.append(dict(c))
    conferences.sort(key=lambda c: (c["date"], c.get("time", "14:30")))

    for conf in conferences:
        rev = rev_by_code.get(conf["code"])
        if rev:
            conf["rev_yoy_pct"] = rev["yoy_pct"]
            conf["rev_billion"] = rev["rev_billion"]

    # 4. Events + rolling windows
    events = ensure_recurring_future_events(list(curated.get("events", [])), now_tw)
    windows = build_week_windows(now_tw)

    # 5. Live market news (AI/Semis tab + categorized Daily 07:00 Macro & Major News)
    news = fetch_market_news()
    daily_news = fetch_daily_briefing_news()

    # 6. CNN US Stock & Crypto Fear & Greed Index + TWSE Three Institutional Investors
    fear_greed = fetch_fear_and_greed(prev_payload.get("fear_greed"))
    tw_institutional = fetch_tw_institutional_flows(prev_payload.get("tw_institutional"))

    # 7. Daily 07:00 Morning Brief + AI Weekly Brief
    daily_brief = build_daily_morning_brief(now_tw, macro_pulse, oil_fx_quotes, events, daily_news)
    daily_brief["fear_greed"] = fear_greed
    daily_brief["tw_institutional"] = tw_institutional
    ai_brief = build_ai_brief(now_tw, market_strip, macro_pulse, tw_revenues, events, windows)

    rev_deadline = compute_tw_rev_deadline(now_tw.year, now_tw.month)
    days_left = (rev_deadline - now_tw.date()).days
    rev_status = (
        f"公布進行中（距 {rev_deadline.month}/{rev_deadline.day:02d} 截止尚餘 {days_left} 天）"
        if days_left >= 0
        else f"本月已全數公布（下輪 {now_tw.month % 12 + 1}/01 起跑）"
    )

    payload = {
        "meta": {
            "title": "台美股 AI 財經週曆 & 每日總經晨報",
            "updated_at": now_tw.strftime("%Y-%m-%d %H:%M UTC+8"),
            "updated_iso": now_tw.isoformat(),
            "next_auto_update": compute_next_daily_0700(now_tw),
            "schedule_cron": "42 22 * * * / 47 5 * * 1-5 / 37 13 * * 1-5 (每日 06:42 / 13:47 / 21:37 UTC+8)",
            "revenue_period": revenue_period,
            "revenue_window_status": rev_status,
            "sources": [
                "CNN Business Fear & Greed Index / Alternative.me Crypto F&G",
                "TWSE 臺灣證交所 三大法人買賣超 (BFI82U) & OpenAPI",
                "鉅亨網 Cnyes Market Quote API (台美股指數／WTI與布蘭特原油／主要外匯／美債殖利率)",
                "鉅亨網 Cnyes 即時新聞 API (頭條／國際總經／台灣總經／美股／台股／匯率債市)",
                "TPEx 櫃買中心 OpenAPI (mopsfin_t187ap05_O / mopsfin_t187ap04_O)",
            ],
        },
        "windows": windows,
        "fear_greed": fear_greed,
        "tw_institutional": tw_institutional,
        "oil_fx_quotes": oil_fx_quotes,
        "daily_brief": daily_brief,
        "ai_brief": ai_brief,
        "market_strip": market_strip,
        "events": events,
        "tw_conferences": conferences,
        "tw_revenues": tw_revenues,
        "news": news,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    cnn_fg = fear_greed.get("cnn_stock") or {}
    print(
        f"[OK] Generated {OUTPUT_PATH} — "
        f"CNN F&G={cnn_fg.get('score')} ({cnn_fg.get('rating_zh')}), "
        f"TW Inst total={tw_institutional.get('total_bn')}億 ({tw_institutional.get('date')}), "
        f"{len(oil_fx_quotes)} oil/FX quotes, {len(macro_pulse)} macro indicators, "
        f"{len(daily_news.get('all', []))} daily news, "
        f"{len(events)} events, {len(conferences)} TW conferences, {len(tw_revenues)} TW revenues."
    )


if __name__ == "__main__":
    main()
