import contextlib
import io
import json
import tempfile
import unittest
import os
from datetime import date, datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from akshare_source import SourceError, candle_rows
from build_static_data import INDICES, STOCKS, dividend_yield, live_market, live_snapshots, main, publish_snapshot, tencent_quotes


class StaticDataTests(unittest.TestCase):
    def test_demo_payloads_have_deterministic_research_series(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            args = ["--mode", "demo", "--output", str(output)]
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(args), 0)
            file = output / "market-overview.json"
            first = file.read_bytes()
            overview = json.loads(first)
            self.assertEqual(len(overview["stocks"]), len(STOCKS))
            self.assertEqual(len(overview["indices"]), len(INDICES))
            self.assertEqual(overview["meta"]["mode"], "demo")
            self.assertIn("演示", overview["meta"]["source"])
            status_file = output / "status.json"
            status_bytes = status_file.read_bytes()
            status = json.loads(status_bytes)
            self.assertIn("无真实行情更新", status["message"])
            self.assertEqual(status["attemptedAt"], overview["meta"]["generatedAt"])
            for quote in overview["stocks"] + overview["indices"]:
                detail = json.loads((output / "stocks" / f"{quote['code']}.json").read_bytes())
                raw, adjusted = detail["candles"]["raw"], detail["candles"]["qfq"]
                self.assertGreaterEqual(len(raw), 300)
                self.assertEqual(raw[-1]["close"], quote["price"])
                dates = [bar["date"] for bar in raw]
                self.assertEqual(dates, [bar["date"] for bar in adjusted])
                self.assertEqual(dates, sorted(set(dates)))
                self.assertEqual(detail["meta"]["tradingDate"], dates[-1])
                self.assertEqual(detail["meta"]["snapshotId"], overview["meta"]["snapshotId"])
                self.assertEqual(len(detail["backtests"]), 5)
                for strategy in detail["backtests"]:
                    self.assertEqual([point["date"] for point in strategy["equity"]], dates)
                for bar in raw + adjusted:
                    self.assertGreater(bar["low"], 0)
                    self.assertLessEqual(bar["low"], min(bar["open"], bar["close"]))
                    self.assertGreaterEqual(bar["high"], max(bar["open"], bar["close"]))
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(main(args), 0)
            self.assertEqual(file.read_bytes(), first)
            self.assertEqual(status_file.read_bytes(), status_bytes)

    def test_source_failure_changes_only_status(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            prior = output / "market-overview.json"
            detail = output / "stocks" / "600519.json"
            detail.parent.mkdir()
            prior.write_bytes(b'{"meta":{"mode":"live","tradingDate":"2026-11-27"}}')
            detail.write_bytes(b'{"previous":"detail"}')
            before = {path: path.read_bytes() for path in (prior, detail)}
            with patch("build_static_data.AkshareSource") as source:
                source.return_value.history.side_effect = SourceError("上游超时")
                with contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(main(["--mode", "live", "--output", directory]), 1)
            for path, payload in before.items():
                self.assertEqual(path.read_bytes(), payload)
            status = json.loads((output / "status.json").read_bytes())
            self.assertEqual(status["status"], "failed")
            self.assertEqual(status["message"], "上游超时")

    def test_stale_index_date_is_rejected_before_publication(self):
        previous_day = "2026-11-26"
        provider = SimpleNamespace(
            end=date(2026, 11, 27),
            history=lambda *args, **kwargs: {"raw": [{"date": previous_day}]},
            optional=lambda *args, **kwargs: [
                {"trade_date": previous_day}, {"trade_date": "2026-11-27"},
            ],
        )
        with self.assertRaisesRegex(SourceError, "未更新至最近交易日 2026-11-27"):
            live_snapshots([], provider, None)

    def test_preopen_market_keeps_both_totals_on_the_selected_close_date(self):
        def market_data(label, endpoint, **params):
            if endpoint == "exchange_a_share_turnover":
                by_date = {"2026-12-01": 1_901_965_950_558.32, "2026-12-02": 1_820_122_339_540.75}
                day = params["date"]
                return [{"日期": day, "成交金额": by_date[day]}]
            if endpoint == "stock_fund_flow_market_em":
                return [
                    {"日期": "2026-12-02", "主力净流入-净额": 13_092_245_504},
                    {"日期": "2026-12-03", "主力净流入-净额": 123},
                ]
            return None

        provider = SimpleNamespace(optional=market_data, warnings=[])
        market = live_market(provider, "2026-12-02", "2026-12-01", {}, None, same_session=False)
        self.assertEqual(market["turnover"], 1_820_122_339_540.75)
        self.assertEqual(market["turnoverChange"], -.043031)
        self.assertEqual(market["netFlow"], 13_092_245_504)
        self.assertEqual(market["totalsSources"], {"turnover": "上交所、深交所日度统计", "netFlow": "东方财富Choice"})

    def test_missing_totals_keep_same_date_live_values_and_provenance(self):
        previous = {
            "meta": {"mode": "live", "tradingDate": "2026-12-02"},
            "turnover": 1_820_122_339_540.75, "turnoverChange": -.043031, "netFlow": 0,
            "totalsSources": {"turnover": "上交所、深交所日度统计", "netFlow": "东方财富Choice"},
        }
        provider = SimpleNamespace(optional=lambda *args, **params: None, warnings=[])
        market = live_market(provider, "2026-12-02", "2026-12-01", {}, previous, same_session=False)
        for key in ("turnover", "turnoverChange", "netFlow", "totalsSources"):
            self.assertEqual(market[key], previous[key])

    def test_missing_totals_never_copy_a_different_trade_date_or_demo(self):
        def market_data(label, endpoint, **params):
            if endpoint == "stock_fund_flow_market_em":
                return [{"日期": "2026-12-03", "主力净流入-净额": 123}]
            return None

        for mode, day in (("live", "2026-12-01"), ("demo", "2026-12-02")):
            with self.subTest(mode=mode, day=day):
                provider = SimpleNamespace(optional=market_data, warnings=[])
                previous = {"meta": {"mode": mode, "tradingDate": day}, "turnover": 900, "netFlow": 10}
                market = live_market(provider, "2026-12-02", "2026-12-01", {}, previous, same_session=False)
                self.assertIsNone(market["turnover"])
                self.assertIsNone(market["turnoverChange"])
                self.assertIsNone(market["netFlow"])

    def test_missing_breadth_preserves_same_session_and_keeps_fresh_limit_counts(self):
        previous = {
            "meta": {"mode": "live", "tradingDate": "2026-12-02"},
            "breadth": {"up": 3507, "down": 1540, "flat": 171, "limitUp": 87, "limitDown": 1},
        }

        def day_data(label, endpoint, **params):
            if endpoint == "stock_zt_pool_em":
                return [{}] * 85
            if endpoint == "stock_zt_pool_dtgc_em":
                return []
            return None

        provider = SimpleNamespace(optional=day_data, warnings=[])
        market = live_market(provider, "2026-12-02", "2026-12-01", {}, previous, same_session=False)
        self.assertEqual(market["breadth"], {"up": 3507, "down": 1540, "flat": 171, "limitUp": 85, "limitDown": 0})
        self.assertEqual(market["sentiment"], "多数上涨")
        other_day = live_market(provider, "2026-12-03", "2026-12-02", {}, previous, same_session=False)
        self.assertIsNone(other_day["breadth"]["up"])

    def test_industry_ranking_keeps_only_valid_same_day_data(self):
        previous = {
            "meta": {"mode": "live", "tradingDate": "2026-12-02"},
            "sectors": [{"name": "电子信息", "change": .0385, "amount": 47_158_276_253}],
            "sectorSource": "新浪财经行业板块",
        }

        def day_data(label, endpoint, **params):
            if endpoint == "stock_board_industry_name_em":
                return [{"板块名称": "无行情", "涨跌幅": "—"}]
            return None

        provider = SimpleNamespace(optional=day_data, warnings=[])
        saved = live_market(provider, "2026-12-02", "2026-12-01", {}, previous, same_session=True)
        self.assertEqual(saved["sectors"], previous["sectors"])
        self.assertEqual(saved["sectorSource"], "新浪财经行业板块")

        intraday = live_market(provider, "2026-12-02", "2026-12-01", {}, previous, same_session=False)
        self.assertEqual(intraday["sectors"], previous["sectors"])
        self.assertEqual(intraday["sectorSource"], previous["sectorSource"])

        unavailable = live_market(provider, "2026-12-03", "2026-12-02", {}, previous, same_session=False)
        self.assertEqual(unavailable["sectors"], [])
        self.assertIn("缺少同日行业涨跌榜", provider.warnings)

    def test_live_rebuild_recovers_same_date_stock_fields_without_overwriting_fresh_values(self):
        def history(symbol, index=False, **params):
            day = "2026-12-02" if symbol != "sz000001" else "2026-12-01"
            earlier = "2026-12-01" if day == "2026-12-02" else "2026-11-30"
            rows = [{"date": day, "open": 10, "close": 10, "low": 9, "high": 11,
                     "volume": 1000, "amount": 10000} for day in (earlier, day)]
            return {"raw": rows, "qfq": rows}

        def day_data(label, endpoint, **params):
            if endpoint == "stock_yjbb_em":
                return [{"股票代码": "600519", "最新公告日期": "2026-10-30", "净利润-同比增长": 0}]
            return None

        saved = {"pe": 25, "pb": 0, "marketCap": 80_000, "growth": .12, "netFlow": -100}
        previous = {"meta": {"mode": "live", "tradingDate": "2026-12-02"}, "stocks": [
            {"code": "600519", "price": 10, **saved},
            {"code": "300750", "price": 10.05, **saved},
            {"code": "000001", "price": 10, **saved},
        ]}
        provider = SimpleNamespace(end=date(2026, 12, 2), now=datetime(2026, 12, 3, 9, 31),
                                   history=history, optional=day_data, warnings=[])
        identities = [identity for identity in STOCKS if identity[0] in ("600519", "300750", "000001")]
        _, snapshots, _ = live_snapshots(identities, provider, previous)
        for output in snapshots["600519"]:
            self.assertEqual({key: output[key] for key in saved}, {**saved, "growth": 0})
        self.assertIsNone(snapshots["300750"][0]["pe"])
        self.assertIsNone(snapshots["000001"][0]["pe"])

        previous["meta"]["tradingDate"] = "2026-12-01"
        _, snapshots, _ = live_snapshots(identities, provider, previous)
        self.assertIsNone(snapshots["600519"][0]["pe"])

    def test_archived_close_flow_fills_missing_value_without_replacing_exact_value(self):
        def market_data(label, endpoint, **params):
            if endpoint == "archived_market_fund_flow":
                return [{"日期": params["date"], "主力净流入-净额": 13_092_000_000}]
            return None

        provider = SimpleNamespace(optional=market_data, warnings=[])
        market = live_market(provider, "2026-12-02", "2026-12-01", {}, None, same_session=False)
        self.assertEqual(market["netFlow"], 13_092_000_000)
        self.assertEqual(market["totalsSources"]["netFlow"], "QuantAgentChat历史归档")

        previous = {"meta": {"mode": "live", "tradingDate": "2026-12-02"},
                    "netFlow": 13_092_245_504, "totalsSources": {"netFlow": "东方财富Choice"}}
        market = live_market(provider, "2026-12-02", "2026-12-01", {}, previous, same_session=False)
        self.assertEqual(market["netFlow"], 13_092_245_504)
        self.assertEqual(market["totalsSources"]["netFlow"], "东方财富Choice")

    def test_file_update_rolls_back_if_replacing_manifest_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            detail = output / "stocks" / "600519.json"
            overview = output / "market-overview.json"
            detail.parent.mkdir()
            detail.write_bytes(b"old detail")
            overview.write_bytes(b"old manifest")
            real_replace = os.replace

            def fail_final_replace(source, destination):
                if Path(destination) == overview:
                    raise OSError("forced rename failure")
                return real_replace(source, destination)

            market = {"meta": {"mode": "live", "source": "AKShare", "degraded": False}}
            with patch("build_static_data.os.replace", side_effect=fail_final_replace):
                with self.assertRaises(OSError):
                    publish_snapshot(output, market, {"600519": {"new": "detail"}}, datetime.now(timezone.utc))
            self.assertEqual(detail.read_bytes(), b"old detail")
            self.assertEqual(overview.read_bytes(), b"old manifest")

    def test_live_publication_writes_success_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory)
            market = {"meta": {"mode": "live", "source": "AKShare", "degraded": True}}
            publish_snapshot(output, market, {"600519": {"new": "detail"}}, datetime.now(timezone.utc))
            status = json.loads((output / "status.json").read_bytes())
            self.assertEqual(status["status"], "success")
            self.assertIn("部分补充字段暂缺", status["message"])

    def test_normalization_converts_only_eastmoney_volume_and_percent(self):
        today = date(2026, 11, 27)
        eastmoney = {"日期": "2026-11-27", "开盘": 10, "收盘": 11, "最高": 12, "最低": 9,
                     "成交量": 10, "成交额": 11_000, "换手率": 2.5, "涨跌幅": 10}
        tencent = {"date": "2026-11-27", "open": 10, "close": 11, "high": 12, "low": 9,
                   "volume": 1_000, "amount": 11_000, "turnover": .025}
        em = candle_rows([eastmoney], today, today, "stock_zh_a_hist_em")[0]
        tx = candle_rows([tencent], today, today, "stock_zh_a_hist_tx")[0]
        self.assertEqual(em.pop("change"), .1)
        self.assertEqual(em, tx)
        self.assertEqual(em["volume"], 1_000)
        self.assertEqual(em["turnover"], .025)

    def test_tencent_quote_units_and_a_share_boards(self):
        common = {"turnover": 589756, "zsz": 18523.46, "zljlr": -16238.06}
        quotes = tencent_quotes([
            {**common, "code": "sh600519", "stock_type": "GP-A"},
            {**common, "code": "sz300750", "stock_type": "GP-A-CYB"},
            {**common, "code": "sh688981", "stock_type": "GP-A-KCB"},
            {**common, "code": "bj920185", "stock_type": "GP"},
            {**common, "code": "sz200002", "stock_type": "GP"},
        ])
        self.assertEqual(set(quotes), {"600519", "300750", "688981", "920185"})
        self.assertEqual(quotes["600519"]["成交额"], 5_897_560_000)
        self.assertEqual(quotes["600519"]["总市值"], 1_852_346_000_000)
        self.assertAlmostEqual(quotes["600519"]["主力净流入-净额"], -162_380_600)
        self.assertIsNone(quotes["920185"]["主力净流入-净额"])

    def test_dividend_yield_uses_effective_trailing_year_per_share_cash(self):
        rows = [
            {"除权除息日": "2026-07-10", "派息": 20},
            {"除权除息日": "2026-02-11", "派息": 10},
            {"除权除息日": "2026-12-10", "派息": 10},
            {"除权除息日": "2025-11-26", "派息": 10},
        ]
        self.assertEqual(dividend_yield(rows, date(2026, 11, 27), 100), .03)
        self.assertIsNone(dividend_yield(None, date(2026, 11, 27), 100))


if __name__ == "__main__":
    unittest.main()
