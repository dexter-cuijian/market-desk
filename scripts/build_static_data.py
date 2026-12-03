"""Build the read-only market snapshot and per-security research data."""

import argparse
import json
import os
import random
import re
import shutil
import sys
import tempfile
from datetime import date, datetime, timedelta, timezone
from math import sin, sqrt
from pathlib import Path
from statistics import fmean, pstdev
from zoneinfo import ZoneInfo

from akshare_source import (
    SOURCE, AkshareSource, SourceError, data_by_code, matching_row,
    news_items, number, percent, reports_date,
)
from research import TRADING_DAYS_PER_YEAR, indicators, rounded, strategy_results


OUTPUT = Path(__file__).resolve().parents[1] / "public" / "data"
DISCLAIMER = (
    "本站仅用于个人学习、研究和记录，不构成任何投资建议。"
    "行情数据可能存在延迟或错误，请以交易所和券商官方数据为准。回测结果不代表未来收益。"
)
DEMO_DAY = date(2026, 11, 27)
DEMO_TIME = "2026-11-27T16:20:00+08:00"
DEMO_SOURCE = "本站生成的演示数据"
BENCHMARK = "sh000300"
EXCHANGE_TURNOVER_SOURCE = "上交所、深交所日度统计"
EASTMONEY_FLOW_SOURCE = "东方财富Choice"
TENCENT_FLOW_SOURCE = "腾讯证券沪深A股个股汇总"

# Display metadata and scale parameters for the deterministic synthetic example.
# code, name, market, industry, initial price, typical volume, PE, PB, dividend yield
STOCKS = (
    ("600519", "贵州茅台", "沪市主板", "食品饮料", 1518, 3_100_000, 22, 7.1, .036),
    ("300750", "宁德时代", "创业板", "电力设备", 251, 19_000_000, 25, 4.8, .019),
    ("600036", "招商银行", "沪市主板", "银行", 36.6, 78_000_000, 6.7, .93, .047),
    ("000001", "平安银行", "深市主板", "银行", 12.5, 96_000_000, 5.9, .57, .053),
    ("000858", "五粮液", "深市主板", "食品饮料", 138, 20_000_000, 17, 3.5, .044),
    ("002594", "比亚迪", "深市主板", "汽车", 102, 34_000_000, 21, 4.6, .012),
    ("300059", "东方财富", "创业板", "非银金融", 22.8, 325_000_000, 34, 3.8, .005),
    ("600900", "长江电力", "沪市主板", "公用事业", 27.4, 125_000_000, 21, 2.7, .033),
    ("601318", "中国平安", "沪市主板", "非银金融", 47, 84_000_000, 8.3, 1.1, .054),
    ("601899", "紫金矿业", "沪市主板", "有色金属", 19.6, 108_000_000, 16, 3.3, .018),
    ("688981", "中芯国际", "科创板", "电子", 94, 37_000_000, 65, 4.7, 0),
    ("920185", "贝特瑞", "北交所", "电力设备", 23, 11_000_000, 24, 2.9, .017),
)
INDICES = (
    ("sh000001", "上证指数", "指数", None, 3500, 43_000_000_000, None, None, None),
    ("sz399001", "深证成指", "指数", None, 11000, 21_000_000_000, None, None, None),
    (BENCHMARK, "沪深300", "指数", None, 3950, 18_500_000_000, None, None, None),
)
STOCK_BY_CODE = {entry[0]: entry for entry in STOCKS}
LIVE_ONLY_STOCKS = {
    "002148": ("002148", "北纬科技", "深市主板", "软件和信息技术服务业", None, None, None, None, None),
}


def utc_now():
    return datetime.now(timezone.utc)


def security_identity(code):
    if code in STOCK_BY_CODE:
        return STOCK_BY_CODE[code]
    if code in LIVE_ONLY_STOCKS:
        return LIVE_ONLY_STOCKS[code]
    if code.startswith(("688", "689")):
        market = "科创板"
    elif code.startswith("30"):
        market = "创业板"
    elif code.startswith(("4", "8", "92")):
        market = "北交所"
    elif code.startswith("6"):
        market = "沪市主板"
    else:
        market = "深市主板"
    return (code, code, market, None, None, None, None, None, None)


def market_symbol(identity):
    code, _, market, *_ = identity
    if market == "指数":
        return code
    prefix = "sh" if market in ("沪市主板", "科创板") else "bj" if market == "北交所" else "sz"
    return prefix + code


def return_over(candles, length):
    return rounded(candles[-1]["close"] / candles[-1 - length]["close"] - 1) if len(candles) > length else None


def return_windows(candles):
    year = candles[-1]["date"][:4]
    prior_year = next((bar for bar in reversed(candles) if bar["date"][:4] < year), None)
    return {
        **{f"d{window}": return_over(candles, window) for window in (5, 20, 60)},
        "ytd": rounded(candles[-1]["close"] / prior_year["close"] - 1) if prior_year else None,
    }


def market_signal(screen):
    return [
        (label, tone)
        for key, label, tone in (
            ("bullishMA", "均线多头排列", "bullish"),
            ("macdCross", "MACD 金叉", "bullish"),
            ("rsiOversold", "RSI 超卖", "bearish"),
            ("volumeBreakout", "放量突破", "bullish"),
            ("high20", "近 20 日新高", "bullish"),
            ("volumeExpansion", "成交量放大", "neutral"),
        )
        if screen[key]
    ]


def score_from(trend, momentum, volatility_limit=.04):
    if trend is None or momentum is None:
        return None
    scaled = 50 + 24 * max(-1, min(1, trend / volatility_limit)) + 26 * max(-1, min(1, momentum / volatility_limit))
    return round(scaled)


def consecutive_volume_increase(bars):
    if len(bars) < 4:
        return None
    volumes = [bar["volume"] for bar in bars[-4:]]
    return all(prior > 0 and current > prior for prior, current in zip(volumes, volumes[1:]))

def stock_payload(identity, candles, fields=None, news=None):
    code, name, market, industry, *_ = identity
    raw, adjusted = candles["raw"], candles["qfq"]
    bars = adjusted
    indicator_rows = indicators(bars)
    latest = indicator_rows[-1]
    prev = indicator_rows[-2]
    closes = [row["close"] for row in bars]
    close = closes[-1]
    daily_returns = [value / prior - 1 for prior, value in zip(closes[-21:-1], closes[-20:])] if len(closes) > 20 else []
    prior_period = bars[-21:-1] if len(bars) > 20 else []
    upper = max((row["high"] for row in prior_period), default=None)
    lower = min((row["low"] for row in prior_period), default=None)
    volume_ratio = None
    if len(bars) > 5:
        prior_volume = fmean(row["volume"] for row in bars[-6:-1])
        volume_ratio = rounded(bars[-1]["volume"] / prior_volume) if prior_volume else None
    returns = return_windows(bars)
    screen = {
        "bullishMA": latest["ma5"] > latest["ma10"] > latest["ma20"] > latest["ma60"] if latest["ma60"] is not None else None,
        "macdCross": prev["dif"] <= prev["dea"] and latest["dif"] > latest["dea"] if len(bars) > 26 else None,
        "rsiOversold": latest["rsi12"] < 30 if latest["rsi12"] is not None else None,
        "volumeBreakout": close > upper and volume_ratio >= 1.5 if upper is not None and volume_ratio is not None else None,
        "high20": close > upper if upper is not None else None,
        "volumeExpansion": consecutive_volume_increase(bars),
        "volatility20": rounded(pstdev(daily_returns) * sqrt(TRADING_DAYS_PER_YEAR)) if daily_returns else None,
    }
    price = raw[-1]["close"]
    raw_change = raw[-1].get("change")
    quote = {
        "code": code,
        "name": name,
        "market": market,
        "industry": industry,
        "price": price,
        "change": rounded(raw_change) if raw_change is not None else return_over(bars, 1),
        "amount": raw[-1]["amount"],
        "turnover": raw[-1].get("turnover"),
        "volumeRatio": volume_ratio,
        "marketCap": None,
        "pe": None,
        "pb": None,
        "dividendYield": None,
        "growth": None,
        "netFlow": None,
        **{key: value for key, value in (fields or {}).items() if value is not None},
        "returns": returns,
        "score": {
            "short": score_from(close / latest["ma5"] - 1 if latest["ma5"] is not None else None, returns["d5"], .035),
            "medium": score_from(close / latest["ma20"] - 1 if latest["ma20"] is not None else None, returns["d20"], .08),
            "long": score_from(close / latest["ma60"] - 1 if latest["ma60"] is not None else None, returns["d60"], .16),
            "signals": [label for label, _ in market_signal(screen)],
        },
        "screen": screen,
        "sparkline": [round(row["close"], 3) for row in bars[-30:]],
    }
    recent = bars[-20:]
    detail = {
        **quote,
        "candles": {
            key: [{name: value for name, value in bar.items() if name != "change"} for bar in series]
            for key, series in candles.items()
        },
        "indicators": {key: rounded(value, 4) for key, value in latest.items()},
        "levels": {
            "support": lower,
            "resistance": upper,
            "high20": max(bar["high"] for bar in recent) if len(recent) == 20 else None,
            "low20": min(bar["low"] for bar in recent) if len(recent) == 20 else None,
        },
        "backtests": strategy_results(bars, indicator_rows),
        "news": news or [],
    }
    return quote, detail


def demo_dates():
    exclusions = {"2025-10-01", "2025-10-02", "2025-10-03", "2025-10-06", "2025-10-07", "2025-10-08",
                  "2026-01-01", "2026-01-02", "2026-02-16", "2026-02-17", "2026-02-18", "2026-02-19",
                  "2026-02-20", "2026-02-23", "2026-04-06", "2026-05-01", "2026-05-04", "2026-05-05",
                  "2026-06-19", "2026-09-25", "2026-10-01", "2026-10-02", "2026-10-05", "2026-10-06",
                  "2026-10-07"}
    days = []
    current = DEMO_DAY
    while len(days) < 340:
        if current.weekday() < 5 and current.isoformat() not in exclusions:
            days.append(current.isoformat())
        current -= timedelta(days=1)
    return days[::-1]


def demo_history(identity, days, market_moves, position):
    code, _, market, _, anchor, volume_base, *_ = identity
    generator = random.Random("A-share-research-2026:" + code)
    index = market == "指数"
    raw, adjusted = [], []
    close = anchor
    action_day = 190 + (position * 7) % 75
    adjustment = 1 if index else 0.94 + .025 * (position % 4)
    for i, day in enumerate(days):
        cycle = 0.0018 * sin(i / (10 + position % 5) + position * 0.7)
        shock = generator.gauss(0, 0.0045 if index else 0.013)
        daily_move = market_moves[i] * (0.72 + 0.06 * (position % 8)) + cycle + shock
        opening = close * (1 + generator.gauss(0, 0.003 if index else 0.006))
        close = close * (1 + daily_move)
        # Add a few strong sample sessions so existing technical filters have examples.
        if i == len(days) - 1 and position in (4, 8):
            close = max(close, max(bar["high"] for bar in adjusted[-20:]) * 1.018)
        high = max(opening, close) * (1 + abs(generator.gauss(.003, .003)))
        low = min(opening, close) * (1 - abs(generator.gauss(.003, .003)))
        volume = round(volume_base * generator.lognormvariate(0, .22) * (1 + abs(daily_move) * 9))
        if i == len(days) - 1 and position in (4, 8):
            volume *= 2
        factor = adjustment if i < action_day else 1
        traded_price = (opening + close) / 2 / factor
        amount = round(volume * traded_price) if not index else round(volume * (13 + position * 2.4))
        turnover = None if index else round(volume / (volume_base * (36 + position * 6)), 6)
        common = {"date": day, "volume": volume, "amount": amount, "turnover": turnover}
        keys = ("open", "high", "low", "close")
        prices = (opening, high, low, close)
        adjusted.append({**common, **{key: round(value, 2) for key, value in zip(keys, prices)}})
        raw.append({**common, **{key: round(value / factor, 2) for key, value in zip(keys, prices)}})
    return {"raw": raw, "qfq": adjusted}


def demo_snapshots(identities):
    shares = (1.255e9, 4.403e9, 25.22e9, 19.406e9, 3.881e9, 9.115e9, 15.784e9, 24.468e9,
              18.211e9, 26.54e9, 7.999e9, 1.118e9)
    days = demo_dates()
    rng = random.Random(1459)
    market_moves = [rng.gauss(.00018, .009) + .0013 * sin(i / 12) for i in range(len(days))]
    snapshots = {}
    for i, identity in enumerate((*INDICES, *identities)):
        code, _, market, _, _, _, pe, pb, yield_ = identity
        candles = demo_history(identity, days, market_moves, i)
        if market == "指数":
            fields = {}
        else:
            j = STOCKS.index(identity)
            latest = candles["raw"][-1]
            fields = {
                "marketCap": round(latest["close"] * shares[j]),
                "pe": pe,
                "pb": pb,
                "dividendYield": yield_,
                "growth": round((j - 3) * .027, 4),
                "netFlow": round(latest["amount"] * (.057 * sin(j * 1.8) + .008)),
            }
        snapshots[code] = stock_payload(identity, candles, fields)
    sectors = [
        {"name": name, "change": change, "amount": amount}
        for name, change, amount in (
            ("电子", .0248, 221_800_000_000), ("电力设备", .0172, 175_600_000_000),
            ("有色金属", .0136, 86_400_000_000), ("计算机", .0083, 98_600_000_000),
            ("汽车", .0059, 73_200_000_000), ("银行", -.0018, 53_600_000_000),
            ("非银金融", -.0045, 69_800_000_000), ("食品饮料", -.0092, 51_400_000_000),
        )
    ]
    return days[-1], snapshots, {
        "breadth": {"up": 3478, "down": 1692, "flat": 173, "limitUp": 72, "limitDown": 18},
        "turnover": 1_632_480_000_000,
        "turnoverChange": .0866,
        "northbound": 4_360_000_000,
        "netFlow": -8_740_000_000,
        "sentiment": "多数上涨",
        "sectors": sectors,
    }


def tencent_quotes(rows):
    """Adapt Tencent units to the same columns as the Eastmoney quote feed."""
    output = {}
    for row in rows or []:
        code = row.get("code") or ""
        kind = row.get("stock_type")
        if not re.fullmatch(r"(?:sh|sz|bj)[0-9]{6}", code):
            continue
        beijing = code.startswith("bj")
        if kind not in ("GP-A", "GP-A-CYB", "GP-A-KCB") and not (beijing and kind == "GP"):
            continue
        amount, cap, net_flow = (number(row.get(key)) for key in ("turnover", "zsz", "zljlr"))
        if beijing:
            net_flow = None  # The Tencent feed does not provide Beijing net-flow coverage.
        output[code[2:]] = {
            "名称": row.get("name"),
            "最新价": row.get("zxj"),
            "涨跌幅": row.get("zdf"),
            "成交额": amount * 10_000 if amount is not None else None,
            "总市值": cap * 100_000_000 if cap is not None else None,
            "市盈率-TTM": row.get("pe_ttm"),
            "市净率": row.get("pn"),
            "量比": row.get("lb"),
            "主力净流入-净额": net_flow * 10_000 if net_flow is not None else None,
        }
    return output


def market_breadth(spot):
    changes = [number(row.get("涨跌幅")) for row in spot.values()]
    valid = [value for value in changes if value is not None]
    if len(valid) < 4500:
        return {"up": None, "down": None, "flat": None}
    return {
        "up": sum(value > 0 for value in valid),
        "down": sum(value < 0 for value in valid),
        "flat": sum(value == 0 for value in valid),
    }


def exchange_turnover(provider, day):
    rows = provider.optional("沪深A股日度成交额", "exchange_a_share_turnover", limit=18, date=day)
    value = number(matching_row(rows, day).get("成交金额"))
    return value if value is not None and value > 0 else None


def market_totals(provider, trading_day, prior_day, spot, previous):
    previous = previous if previous and previous["meta"]["mode"] == "live" else {}
    previous_day = previous.get("meta", {}).get("tradingDate")
    previous_sources = previous.get("totalsSources", {})
    same_day = previous if previous_day == trading_day else {}
    sh_sz_spot = [row for code, row in spot.items() if code.startswith(("0", "3", "6"))]
    sources = {}

    turnover = exchange_turnover(provider, trading_day)
    turnover_change = None
    if turnover is not None:
        sources["turnover"] = EXCHANGE_TURNOVER_SOURCE
        prior_turnover = None
        if previous_sources.get("turnover") == EXCHANGE_TURNOVER_SOURCE:
            if previous_day == prior_day:
                prior_turnover = number(previous.get("turnover"))
            elif same_day.get("turnover") == turnover:
                turnover_change = number(same_day.get("turnoverChange"))
        if turnover_change is None:
            prior_turnover = prior_turnover or exchange_turnover(provider, prior_day)
            if prior_turnover:
                turnover_change = rounded(turnover / prior_turnover - 1)
    elif number(same_day.get("turnover")) is not None:
        turnover = number(same_day["turnover"])
        turnover_change = number(same_day.get("turnoverChange"))
        if previous_sources.get("turnover"):
            sources["turnover"] = previous_sources["turnover"]
    else:
        amounts = [number(row.get("成交额")) for row in sh_sz_spot]
        amounts = [amount for amount in amounts if amount is not None]
        if len(amounts) >= 4500:
            turnover = round(sum(amounts), 2)
            sources["turnover"] = "沪深A股个股成交额汇总"
        else:
            provider.warnings.append("缺少同日市场成交额")

    net = provider.optional("东方财富大盘资金流", "stock_fund_flow_market_em")
    net_flow = number(matching_row(net, trading_day).get("主力净流入-净额"))
    if net_flow is not None:
        sources["netFlow"] = EASTMONEY_FLOW_SOURCE
    elif number(same_day.get("netFlow")) is not None:
        net_flow = number(same_day["netFlow"])
        if previous_sources.get("netFlow"):
            sources["netFlow"] = previous_sources["netFlow"]
    else:
        stock_flows = [number(row.get("主力净流入-净额")) for row in sh_sz_spot]
        coverage = [value for value in stock_flows if value is not None]
        if len(coverage) >= 4500:
            net_flow = round(sum(coverage), 2)
            sources["netFlow"] = TENCENT_FLOW_SOURCE
        else:
            archive = provider.optional("大盘资金流历史归档", "archived_market_fund_flow", date=trading_day)
            net_flow = number(matching_row(archive, trading_day).get("主力净流入-净额"))
            if net_flow is not None:
                sources["netFlow"] = "QuantAgentChat历史归档"
            else:
                provider.warnings.append("大盘主力资金流暂无同日数据")

    return {"turnover": turnover, "turnoverChange": turnover_change, "netFlow": net_flow, "totalsSources": sources}


def live_market(provider, trading_day, prior_day, spot, previous, same_session):
    compact = trading_day.replace("-", "")
    same_day = (previous if previous and previous["meta"]["mode"] == "live"
                and previous["meta"]["tradingDate"] == trading_day else {})
    breadth = market_breadth(spot)
    activity_rows = provider.optional("乐咕乐股市场宽度", "stock_market_activity_legu")
    activity = {row["item"]: row["value"] for row in activity_rows or []}
    if str(activity.get("统计日期", ""))[:10] == trading_day:
        for key, item in (("up", "上涨"), ("down", "下跌"), ("flat", "平盘"),
                          ("limitUp", "涨停"), ("limitDown", "跌停")):
            value = number(activity.get(item))
            if value is not None:
                breadth[key] = round(value)
    for key, label, endpoint in (
        ("limitUp", "涨停家数", "stock_zt_pool_em"),
        ("limitDown", "跌停家数", "stock_zt_pool_dtgc_em"),
    ):
        if key not in breadth:
            rows = provider.optional(label, endpoint, allow_empty=True, date=compact)
            breadth[key] = len(rows) if rows is not None else None
    previous_breadth = same_day.get("breadth", {})
    for key, value in breadth.items():
        fallback = number(previous_breadth.get(key))
        if value is None and fallback is not None and fallback >= 0:
            breadth[key] = round(fallback)
    if breadth["up"] is None:
        provider.warnings.append("缺少同日市场涨跌家数")
    totals = market_totals(provider, trading_day, prior_day, spot, previous)

    sectors = []
    sector_source = None
    if same_session:
        for source, endpoint, params in (
            ("东方财富行业板块", "stock_board_industry_name_em", {"limit": 12}),
            ("新浪财经行业板块", "stock_sector_spot", {"indicator": "新浪行业"}),
        ):
            candidates = provider.optional(source, endpoint, **params)
            for row in candidates or []:
                name = row.get("板块名称") or row.get("板块")
                change = percent(row.get("涨跌幅"))
                if isinstance(name, str) and name.strip() and change is not None:
                    amount = number(row.get("成交额", row.get("总成交额")))
                    sectors.append({"name": name, "change": change, "amount": amount})
            if sectors:
                sector_source = source
                break
    if not sectors:
        sectors = [row for row in same_day.get("sectors", []) if number(row.get("change")) is not None]
        sector_source = same_day.get("sectorSource") if sectors else None
    if not sectors:
        provider.warnings.append("缺少同日行业涨跌榜")
    sentiment = None
    if all(breadth[key] is not None for key in ("up", "down", "flat")):
        up = breadth["up"] / max(1, breadth["up"] + breadth["down"] + breadth["flat"])
        sentiment = "多数上涨" if up >= .6 else "多数下跌" if up <= .4 else "涨跌分化"
    return {
        "breadth": breadth,
        **totals,
        "northbound": None,
        "sentiment": sentiment,
        "sectors": sorted(sectors, key=lambda row: row["change"], reverse=True),
        **({"sectorSource": sector_source} if sector_source else {}),
    }


def dividend_yield(rows, as_of, price):
    if not rows:
        return None
    dividends = []
    for row in rows:
        try:
            ex_date = date.fromisoformat(str(row.get("除权除息日"))[:10])
        except ValueError:
            continue
        paid = number(row.get("派息"))
        if paid is not None and as_of - timedelta(days=365) < ex_date <= as_of:
            dividends.append(paid / 10)  # Sina publishes cash paid per ten shares.
    return rounded(sum(dividends) / price)


def live_snapshots(identities, provider, previous):
    histories = {
        identity[0]: provider.history(identity[0], index=True, minimum_rows=260)
        for identity in INDICES
    }
    index_days = {history["raw"][-1]["date"] for history in histories.values()}
    if len(index_days) != 1:
        raise SourceError("主要指数的交易日不一致，已保留上次行情")
    trading_day = index_days.pop()
    day = date.fromisoformat(trading_day)
    calendar = provider.optional("市场交易日历", "calendar_trade_date_hist_sina")
    if calendar and str(calendar[-1].get("trade_date")) >= provider.end.isoformat():
        valid_days = (str(row.get("trade_date"))[:10] for row in reversed(calendar))
        expected = next((value for value in valid_days if value <= provider.end.isoformat()), trading_day)
        if trading_day < expected:
            raise SourceError(f"来源交易日 {trading_day} 未更新至最近交易日 {expected}，已保留上次行情")
    old_live = previous is not None and previous["meta"]["mode"] == "live"
    if old_live and trading_day < previous["meta"]["tradingDate"]:
        raise SourceError(f"来源交易日 {trading_day} 早于已发布快照，已保留上次行情")
    prior_day = histories[BENCHMARK]["raw"][-2]["date"]
    for identity in identities:
        code = identity[0]
        histories[code] = provider.history(market_symbol(identity), market_day=day)
        last_day = histories[code]["raw"][-1]["date"]
        if last_day < trading_day:
            provider.warnings.append(f"{code} 末条日线为 {last_day}")

    stock_spot = {}
    flows = {}
    # Undated feeds may reflect the next intraday session. Only use them after
    # the selected session's close, or before a new session starts.
    same_session = (
        provider.now.date() == day and provider.now.hour >= 16
        or provider.now.date() > day and (provider.now.hour < 9 or provider.now.weekday() >= 5)
    )
    if same_session:
        all_spot = tencent_quotes(provider.optional("腾讯沪深京全市场快照", "stock_zh_a_spot_tx", limit=35))
        if not all_spot:
            all_spot = data_by_code(provider.optional("东方财富备用全市场快照", "stock_zh_a_spot_em", limit=90))
        matches = 0
        compares = 0
        for identity in identities:
            code = identity[0]
            close = number(all_spot.get(code, {}).get("最新价"))
            raw = histories[code]["raw"][-1]
            if close is None or raw["date"] != trading_day:
                continue
            compares += 1
            matches += abs(close - raw["close"]) < .011
        if compares and matches / compares >= .8:
            stock_spot = all_spot
        elif all_spot:
            provider.warnings.append("市场即时报价与收盘日线不一致，已舍弃即时报价")
        if stock_spot and not any("主力净流入-净额" in row for row in stock_spot.values()):
            flows = data_by_code(provider.optional(
                "个股主力资金流", "stock_fund_flow_individual_rank_em", limit=15, indicator="今日"
            ))

    report_rows = provider.optional("净利润同比及行业", "stock_yjbb_em", limit=18,
                                    date=reports_date(day).strftime("%Y%m%d"))
    reports = data_by_code([
        row for row in (report_rows or [])
        if 10 <= len(str(row.get("最新公告日期") or "")) and str(row["最新公告日期"])[:10] <= trading_day
    ], "股票代码")
    market = live_market(provider, trading_day, prior_day, stock_spot, previous, same_session)
    previous_stocks = (data_by_code(previous.get("stocks"), "code")
                       if old_live and trading_day == previous["meta"]["tradingDate"] else {})

    snapshots = {
        identity[0]: stock_payload(identity, histories[identity[0]])
        for identity in INDICES
    }
    for identity in identities:
        code, name, _, industry, *_ = identity
        candles = histories[code]
        latest = candles["raw"][-1]
        stock_day = date.fromisoformat(latest["date"])
        spot = stock_spot.get(code, {}) if stock_day == day else {}
        spot_close = number(spot.get("最新价"))
        if spot_close is not None and abs(spot_close - latest["close"]) >= .011:
            provider.warnings.append(f"{code} 即时报价与收盘日线不一致")
            spot = {}
        stock_flow = flows.get(code, {}) if spot else {}
        report = reports.get(code, {})
        dividends = provider.optional(
            f"{code} 股息", "stock_history_dividend_detail", limit=6, allow_empty=True, symbol=code, indicator="分红"
        )
        if name == code and not spot.get("名称") and not report.get("股票简称"):
            metadata = provider.optional(f"{code} 股票名称", "stock_individual_info_em", symbol=code)
            items = {row.get("item"): row.get("value") for row in metadata or []}
            name, industry = items.get("股票简称") or name, items.get("行业") or industry
        fields = {
            "name": spot.get("名称") or report.get("股票简称") or name,
            "industry": report.get("所处行业") or industry,
            "marketCap": number(spot.get("总市值")),
            "pe": number(spot.get("市盈率-TTM")) if "市盈率-TTM" in spot else number(spot.get("市盈率-动态")),
            "pb": number(spot.get("市净率")),
            "change": percent(spot.get("涨跌幅")),
            "volumeRatio": number(spot.get("量比")),
            "netFlow": number(spot.get("主力净流入-净额")) if "主力净流入-净额" in spot
                       else number(stock_flow.get("今日主力净流入-净额")),
            "growth": percent(report.get("净利润-同比增长")),
            "dividendYield": dividend_yield(dividends, stock_day, latest["close"]),
        }
        previous_quote = previous_stocks.get(code, {})
        previous_price = number(previous_quote.get("price"))
        if stock_day == day and previous_price is not None and abs(previous_price - latest["close"]) < .011:
            for key in ("pe", "pb", "marketCap", "growth", "netFlow"):
                if fields[key] is None:
                    fields[key] = number(previous_quote.get(key))
        raw_news = provider.optional(f"{code} 新闻", "stock_news_em", limit=6, allow_empty=True, symbol=code)
        snapshots[code] = stock_payload(identity, candles, fields, news_items(raw_news, trading_day))
    return trading_day, snapshots, market


def build_overview(mode, data, now, warnings):
    trading_date, snapshots, market = data
    generated_at = DEMO_TIME if mode == "demo" else now.isoformat(timespec="seconds")
    meta = {
        "generatedAt": generated_at,
        "tradingDate": trading_date,
        "source": DEMO_SOURCE if mode == "demo" else SOURCE,
        "mode": mode,
        "degraded": bool(warnings) if mode == "live" else False,
        "disclaimer": DISCLAIMER,
        "snapshotId": f"{mode}:{generated_at}",
        "warnings": warnings,
    }
    indices, stocks = [], []
    signals, details = [], {}
    for code, (quote, detail) in snapshots.items():
        if quote["market"] == "指数":
            indices.append(quote)
        else:
            stocks.append(quote)
            signals.extend(
                {"code": code, "name": quote["name"], "label": label, "tone": tone}
                for label, tone in market_signal(quote["screen"])
            )
        detail["meta"] = {**meta, "tradingDate": detail["candles"]["raw"][-1]["date"]}
        details[code] = detail

    return {"meta": meta, "indices": indices, "stocks": stocks, **market, "signals": signals,
            "benchmark": BENCHMARK}, details


def read_previous(output):
    try:
        previous = json.loads((output / "market-overview.json").read_text(encoding="utf-8"))
        meta = previous["meta"]
        date.fromisoformat(meta["tradingDate"])
        if meta["mode"] not in ("demo", "live"):
            raise ValueError("invalid snapshot mode")
        return previous
    except FileNotFoundError:
        return None
    except (OSError, ValueError, TypeError, KeyError):
        raise SourceError("现有市场快照无法读取，已停止覆盖")


def write_json(path, payload):
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = tempfile.NamedTemporaryFile(
        mode="w", encoding="utf-8", dir=path.parent, prefix=f".{path.name}.", delete=False,
    )
    temp_path = Path(temporary.name)
    try:
        with temporary:
            json.dump(payload, temporary, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
            temporary.write("\n")
        temp_path.chmod(0o644)
        os.replace(temp_path, path)
    finally:
        temp_path.unlink(missing_ok=True)


def publish_snapshot(output, market, details, attempted):
    """Stage every payload before replacing files and restore backups on I/O errors."""
    output.mkdir(parents=True, exist_ok=True)
    meta = market["meta"]
    if meta["mode"] == "demo":
        status = {"attemptedAt": DEMO_TIME, "status": "success", "source": DEMO_SOURCE,
                  "message": "合成演示快照，无真实行情更新记录。"}
    else:
        status = {
            "attemptedAt": attempted.isoformat(timespec="seconds"),
            "status": "success",
            "source": meta["source"],
            "message": "日线快照已更新，部分补充字段暂缺。" if meta["degraded"] else "行情快照已更新。",
        }
    payloads = {
        **{Path("stocks") / f"{code}.json": detail for code, detail in details.items()},
        Path("market-overview.json"): market,
        Path("status.json"): status,
    }
    with tempfile.TemporaryDirectory(prefix=".snapshot-", dir=output) as directory:
        staging = Path(directory)
        backups = {}
        for filename, payload in payloads.items():
            target = output / filename
            write_json(staging / "new" / filename, payload)
            if target.is_file():
                backup = staging / "old" / filename
                backup.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(target, backup)
                backups[filename] = backup
        replaced = []
        try:
            for filename in payloads:
                target = output / filename
                target.parent.mkdir(parents=True, exist_ok=True)
                os.replace(staging / "new" / filename, target)
                replaced.append(filename)
        except OSError:
            for filename in reversed(replaced):
                target = output / filename
                if filename in backups:
                    os.replace(backups[filename], target)
                else:
                    target.unlink(missing_ok=True)
            raise



def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--mode", choices=("demo", "live"), required=True)
    parser.add_argument("--output", type=Path, default=OUTPUT, help="destination data directory")
    parser.add_argument("--codes", help="comma-delimited A-share ticker list, for example 600519,000001")
    args = parser.parse_args(argv)
    codes = list(STOCK_BY_CODE)
    if args.mode == "live":
        codes.extend(LIVE_ONLY_STOCKS)
    if args.codes is not None:
        codes = list(dict.fromkeys(code.strip() for code in args.codes.split(",")))
        if any(not re.fullmatch(r"[0-9]{6}", code) for code in codes):
            parser.error("--codes requires six-digit A-share codes")
        if args.mode == "demo" and any(code not in STOCK_BY_CODE for code in codes):
            parser.error("--mode demo only supports the included sample stocks")
    identities = [security_identity(code) for code in codes]
    attempted = utc_now()
    now = attempted.astimezone(ZoneInfo("Asia/Shanghai"))
    try:
        if args.mode == "demo":
            data = demo_snapshots(identities)
            warnings = ["价格、成交、资金流、财务数值和回测全部为合成样本。"]
        else:
            previous = read_previous(args.output)
            provider = AkshareSource(now)
            data = live_snapshots(identities, provider, previous)
            warnings = provider.warnings
        market, details = build_overview(args.mode, data, now, warnings)
        publish_snapshot(args.output, market, details, attempted)
    except (SourceError, OSError, ValueError) as error:
        if args.mode == "live":
            status = {"attemptedAt": attempted.isoformat(timespec="seconds"), "status": "failed",
                      "source": SOURCE, "message": str(error)}
            try:
                write_json(args.output / "status.json", status)
            except OSError as status_error:
                print(f"无法写入更新状态：{status_error}", file=sys.stderr)
        print(error, file=sys.stderr)
        return 1

    print(f"{args.mode}: {market['meta']['tradingDate']} / {len(market['stocks'])} stocks / {len(market['indices'])} indices")
    return 0


if __name__ == "__main__":
    sys.exit(main())
