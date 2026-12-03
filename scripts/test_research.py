import unittest

from research import indicators, simulate, strategy_results


def candle(day, close, opening=None):
    opening = close if opening is None else opening
    return {
        "date": f"2024-01-{day:02d}",
        "open": opening,
        "close": close,
        "high": max(opening, close),
        "low": min(opening, close),
        "volume": 1000,
        "amount": 1000 * close,
        "turnoverRate": None,
    }


class ResearchTests(unittest.TestCase):
    def test_close_signal_uses_next_open(self):
        series = [candle(1, 10), candle(2, 20, 10), candle(3, 15, 25)]
        result = simulate(series, [False, True, False], commission=0, slippage=0)
        self.assertEqual([point["value"] for point in result["equity"]], [1, 1, 0.6])
        self.assertEqual(result["trades"], 0)

    def test_indicator_has_warmup_and_ignores_future_values(self):
        original = [candle(i, i) for i in range(1, 31)]
        longer = original + [candle(31, 1000)]
        observed = indicators(original)
        self.assertIsNone(observed[3]["ma5"])
        self.assertEqual(observed[4]["ma5"], 3)
        self.assertEqual(observed, indicators(longer)[:-1])

    def test_all_strategies_have_curve_metrics_and_execution_parameters(self):
        series = [candle(i, 12 + i / 2) for i in range(1, 31)]
        results = strategy_results(series)
        self.assertEqual(len(results), 5)
        for result in results:
            self.assertEqual(len(result["equity"]), len(series))
            self.assertIn("maxDrawdown", result)
            self.assertIn("parameters", result)


if __name__ == "__main__":
    unittest.main()
