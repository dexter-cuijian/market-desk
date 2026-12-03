"""Bounded AKShare access. Imported lazily so demo builds need no dependencies."""

import json
import math
import re
import subprocess
import sys
import time
from datetime import date, timedelta
from io import BytesIO
from pathlib import Path
from urllib.parse import urlsplit


SOURCE = "AKShare（东方财富、腾讯证券、新浪财经、乐咕乐股）"


class SourceError(RuntimeError):
    pass


def number(value):
    try:
        result = float(value)
        return result if math.isfinite(result) else None
    except (TypeError, ValueError):
        return None


def percent(value):
    parsed = number(value)
    return parsed / 100 if parsed is not None else None


def candle_rows(rows, start, end, endpoint):
    """Normalize documented units and reject malformed or nonpositive trading bars."""
    output = {}
    chinese = endpoint == "stock_zh_a_hist_em"
    em = endpoint.endswith("_em")
    for source in rows:
        try:
            day = date.fromisoformat(str(source.get("日期" if chinese else "date"))[:10])
        except ValueError:
            continue
        if not start <= day <= end:
            continue
        open_, high, low, close = (
            number(source.get(key)) for key in (
                ("开盘", "最高", "最低", "收盘") if chinese else ("open", "high", "low", "close")
            )
        )
        volume = number(source.get("成交量" if chinese else "volume"))
        if None in (open_, high, low, close, volume):
            continue
        if low <= 0 or not low <= min(open_, close) <= max(open_, close) <= high or volume < 0:
            continue
        output[day] = {
            "date": day.isoformat(),
            "open": open_,
            "high": high,
            "low": low,
            "close": close,
            "volume": round(volume * (100 if em else 1)),
            "amount": number(source.get("成交额" if chinese else "amount")),
            "turnover": percent(source.get("换手率")) if chinese else number(source.get("turnover")),
            **({"change": percent(source.get("涨跌幅"))} if chinese else {}),
        }
    return [output[day] for day in sorted(output)]


class AkshareSource:
    def __init__(self, now):
        self.now = now
        self.deadline = time.monotonic() + 600
        self.warnings = []
        self.end = now.date()
        if now.hour < 16:
            self.end -= timedelta(days=1)
        self.start = self.end - timedelta(days=555)

    def request(self, function, limit=12, attempts=2, **params):
        args = [sys.executable, str(Path(__file__).resolve()), function, json.dumps(params)]
        for attempt in range(attempts):
            remaining = self.deadline - time.monotonic()
            if remaining <= 0:
                raise SourceError("行情更新超过 10 分钟")
            try:
                run = subprocess.run(
                    args, capture_output=True, text=True, encoding="utf-8",
                    timeout=min(limit, remaining), check=False,
                )
                if run.returncode == 3:
                    raise SourceError("缺少 AKShare 依赖，请用 Python 3.12 安装 scripts/requirements.txt")
                if run.returncode:
                    failure = run.stderr.strip().splitlines()
                    reason = failure[-1] if failure else "无响应"
                    if reason == "Push2RateLimitError":
                        break
                else:
                    return json.loads(run.stdout)
            except subprocess.TimeoutExpired:
                reason = f"请求超过 {limit} 秒"
            except (ValueError, OSError) as error:
                reason = type(error).__name__
            if attempt + 1 < attempts:
                time.sleep(0.4)
        raise SourceError(f"{function}：{reason}")

    def optional(self, label, function, limit=8, allow_empty=False, **params):
        try:
            rows = self.request(function, limit=limit, attempts=1, **params)
            if rows or allow_empty:
                return rows
            self.warnings.append(f"{label}暂无数据")
        except SourceError:
            self.warnings.append(f"{label}暂不可用")
        return None

    def history(self, symbol, index=False, market_day=None, minimum_rows=2):
        start = self.start.strftime("%Y%m%d")
        end = (market_day or self.end).strftime("%Y%m%d")
        prices = {"start_date": start, "end_date": end}
        candidates = (
            [("index_zh_daily_tx", symbol), ("index_zh_daily_em", symbol)]
            if index else [
                ("stock_zh_a_hist_tx", symbol),
                ("stock_zh_a_hist_em", symbol[2:]),
            ]
        )
        failures = []
        for endpoint, provider_symbol in candidates:
            try:
                raw = self.request(
                    endpoint, symbol=provider_symbol, **prices, **({} if index else {"adjust": ""})
                )
                raw = candle_rows(raw, self.start, market_day or self.end, endpoint)
                if len(raw) < minimum_rows:
                    raise SourceError("有效日线数量不足")
                latest = date.fromisoformat(raw[-1]["date"])
                if index and latest < self.end - timedelta(days=12):
                    raise SourceError(f"最新日线 {latest} 过旧")
                if market_day and latest < market_day - timedelta(days=30):
                    raise SourceError(f"最新日线 {latest} 过旧")
                if index:
                    adjusted = raw
                else:
                    adjusted = self.request(endpoint, symbol=provider_symbol, **prices, adjust="qfq")
                    adjusted = candle_rows(adjusted, self.start, market_day or self.end, endpoint)
                    if [row["date"] for row in raw] != [row["date"] for row in adjusted]:
                        raise SourceError("前复权与不复权交易日不一致")
                if failures:
                    self.warnings.append(f"{symbol} 使用备用日线来源")
                return {"raw": raw, "qfq": adjusted}
            except SourceError as error:
                if "缺少 AKShare" in str(error):
                    raise
                failures.append(f"{endpoint}（{error}）")
        raise SourceError(f"{symbol} 日线更新失败：{'；'.join(failures)}")


def data_by_code(rows, code_column="代码"):
    return {str(row[code_column]).zfill(6): row for row in (rows or []) if code_column in row}


def matching_row(rows, day, column="日期"):
    return next((row for row in reversed(rows or []) if str(row.get(column))[:10] == day), {})


def exchange_a_share_turnover(date):
    """Read the four A-share boards from the exchanges' dated daily reports."""
    from akshare.utils import http
    from openpyxl import load_workbook

    # Shanghai publishes both boards in 亿元. https://www.sse.com.cn/market/stockdata/overview/day/
    shanghai = http.get(
        "https://query.sse.com.cn/commonQuery.do",
        params={"sqlId": "COMMON_SSE_SJ_GPSJ_CJGK_MRGK_C", "PRODUCT_CODE": "01,03",
                "type": "inParams", "SEARCH_DATE": date},
        headers={"Referer": "https://www.sse.com.cn/", "User-Agent": "Mozilla/5.0"},
        timeout=6,
    )
    shanghai.raise_for_status()
    shanghai_amounts = {
        row["PRODUCT_CODE"]: number(row.get("TRADE_AMT"))
        for row in shanghai.json()["result"]
        if row.get("TRADE_DATE") == date.replace("-", "")
    }
    main_sh, star = (shanghai_amounts.get(code) for code in ("01", "03"))
    if not all(value is not None and value > 0 for value in (main_sh, star)):
        return []

    # Shenzhen publishes yuan and returns an empty sheet for dates with no session.
    # https://www.szse.cn/market/overview/index.html
    shenzhen = http.get(
        "https://www.szse.cn/api/report/ShowReport",
        params={"SHOWTYPE": "xlsx", "CATALOGID": "1803_sczm", "TABKEY": "tab1", "txtQueryDate": date,
                "random": "0.39339437497296137"},
        timeout=6,
    )
    shenzhen.raise_for_status()
    workbook = load_workbook(BytesIO(shenzhen.content), read_only=True, data_only=True)
    try:
        # The exchange's generated workbook reports an A1 sheet dimension even when it has rows.
        sheet = workbook.active
        sheet.reset_dimensions()
        rows = sheet.iter_rows(values_only=True)
        header = next(rows, ())
        if "证券类别" not in header or "成交金额(元)" not in header:
            return []
        category, amount = header.index("证券类别"), header.index("成交金额(元)")
        shenzhen_amounts = {
            str(row[category]).strip(): number(str(row[amount]).replace(",", ""))
            for row in rows if len(row) > max(category, amount)
        }
    finally:
        workbook.close()
    main_sz, chinext = (shenzhen_amounts.get(board) for board in ("主板A股", "创业板A股"))
    if not all(value is not None and value > 0 for value in (main_sz, chinext)):
        return []
    return [{"日期": date, "成交金额": round((main_sh + star) * 100_000_000 + main_sz + chinext, 2)}]


def archived_market_fund_flow(date):
    """Read the dated daily aggregate when the direct market feed is unavailable."""
    from akshare.utils import http

    response = http.get(f"https://quantagent.chat/market/moneyflow/{date}", timeout=6)
    response.raise_for_status()
    summary = re.search(
        r'<p class="seo-lead">\s*(\d{4}-\d{2}-\d{2}) A股主力资金净额 ([+-]?\d+(?:\.\d+)?)亿元[，。]',
        response.content.decode("utf-8"),
    )
    if not summary or summary[1] != date:
        return []
    return [{"日期": date, "主力净流入-净额": round(float(summary[2]) * 100_000_000, 2)}]


def reports_date(day):
    cutoff_days = {(12, 31): 120, (3, 31): 30, (6, 30): 60, (9, 30): 30}
    ended = (
        date(year, month, day_of_month)
        for year in (day.year - 1, day.year)
        for month, day_of_month in cutoff_days
    )
    return max(end for end in ended if day >= end + timedelta(days=cutoff_days[(end.month, end.day)]))


def news_items(rows, day):
    result = []
    for row in rows or []:
        title = row.get("新闻标题")
        url = row.get("新闻链接")
        published = str(row.get("发布时间", ""))[:10]
        if not isinstance(title, str) or not isinstance(url, str) or not published or published > day:
            continue
        try:
            date.fromisoformat(published)
            parsed = urlsplit(url)
            if parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username:
                continue
        except ValueError:
            continue
        result.append({"title": title, "url": url, "date": published})
        if len(result) == 5:
            break
    return result


def main():
    from contextlib import redirect_stdout
    import warnings

    function, params = sys.argv[1:]
    try:
        with redirect_stdout(sys.stderr), warnings.catch_warnings():
            warnings.simplefilter("ignore")
            import akshare as ak
            ak.set_timeout(8)
            extra_sources = {
                "exchange_a_share_turnover": exchange_a_share_turnover,
                "archived_market_fund_flow": archived_market_fund_flow,
            }
            if function in extra_sources:
                data = json.dumps(extra_sources[function](**json.loads(params)), ensure_ascii=False)
            else:
                items = getattr(ak, function)(**json.loads(params))
                data = items.to_json(orient="records", date_format="iso", force_ascii=False)
        print(data)
    except ModuleNotFoundError:
        return 3
    except Exception as error:
        print(type(error).__name__, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main())
