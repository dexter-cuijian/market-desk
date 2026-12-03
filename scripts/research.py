"""Causal end-of-day indicators and next-open research simulations."""

from math import sqrt
from statistics import fmean, pstdev


TRADING_DAYS_PER_YEAR = 252
COMMISSION = 0.0003
SLIPPAGE = 0.0005


def average(values, period):
    return fmean(values[-period:]) if len(values) >= period else None


def rounded(value, places=6):
    return round(value, places) if value is not None else None


def indicators(candles):
    closes, volumes, output = [], [], []
    ema12 = ema26 = dea = atr = None
    atr_seed = []
    rsi_state = {period: None for period in (6, 12, 24)}
    changes = []
    k = d = 50.0
    obv = 0

    for i, candle in enumerate(candles):
        close = candle["close"]
        previous_close = closes[-1] if closes else close
        change = close - previous_close
        closes.append(close)
        volumes.append(candle["volume"])

        ema12 = close if ema12 is None else ema12 + 2 / 13 * (close - ema12)
        ema26 = close if ema26 is None else ema26 + 2 / 27 * (close - ema26)
        dif = ema12 - ema26
        dea = dif if dea is None else dea + 2 / 10 * (dif - dea)

        if i:
            changes.append(change)
            obv += candle["volume"] * ((change > 0) - (change < 0))
        rsi_values = {}
        for period, state in rsi_state.items():
            if len(changes) == period:
                gain = fmean(max(step, 0) for step in changes)
                loss = fmean(max(-step, 0) for step in changes)
                rsi_state[period] = (gain, loss)
            elif state is not None:
                gain, loss = state
                gain = (gain * (period - 1) + max(change, 0)) / period
                loss = (loss * (period - 1) + max(-change, 0)) / period
                rsi_state[period] = (gain, loss)
            if rsi_state[period] is None:
                rsi_values[f"rsi{period}"] = None
            else:
                gain, loss = rsi_state[period]
                rsi_values[f"rsi{period}"] = 100 * gain / (gain + loss) if gain + loss else 50

        if i >= 8:
            recent = candles[i - 8:i + 1]
            highest = max(point["high"] for point in recent)
            lowest = min(point["low"] for point in recent)
            rsv = 100 * (close - lowest) / (highest - lowest) if highest > lowest else 50
            k = (2 * k + rsv) / 3
            d = (2 * d + k) / 3

        true_range = max(
            candle["high"] - candle["low"],
            abs(candle["high"] - previous_close),
            abs(candle["low"] - previous_close),
        )
        if atr is not None:
            atr = (13 * atr + true_range) / 14
        else:
            atr_seed.append(true_range)
            if len(atr_seed) == 14:
                atr = fmean(atr_seed)

        middle = average(closes, 20)
        deviation = pstdev(closes[-20:]) if middle is not None else None
        output.append({
            **{f"ma{period}": average(closes, period) for period in (5, 10, 20, 60)},
            "ema12": ema12,
            "ema26": ema26,
            "dif": dif,
            "dea": dea,
            "macd": 2 * (dif - dea),
            **rsi_values,
            "k": k if i >= 8 else None,
            "d": d if i >= 8 else None,
            "j": 3 * k - 2 * d if i >= 8 else None,
            "bollUpper": middle + 2 * deviation if middle is not None else None,
            "bollMiddle": middle,
            "bollLower": middle - 2 * deviation if middle is not None else None,
            "atr14": atr,
            "obv": obv,
            "volumeMa5": average(volumes, 5),
            "volumeMa20": average(volumes, 20),
        })
    return output


def simulate(candles, long_after_close, commission=COMMISSION, slippage=SLIPPAGE):
    """A signal at close t can only trade at t+1's open. Equity includes open positions."""
    capital, shares = 1.0, 0.0
    entry_capital = 0.0
    closed_trades, wins = 0, 0
    peak, drawdown = 1.0, 0.0
    previous_equity = 1.0
    equity, daily_returns = [], []

    for index, candle in enumerate(candles):
        if index and candle["volume"] > 0:
            target_long = long_after_close[index - 1]
            opening = candle["open"]
            if target_long and not shares:
                entry_capital = capital
                shares = capital / (opening * (1 + slippage) * (1 + commission))
                capital = 0.0
            elif not target_long and shares:
                capital = shares * opening * (1 - slippage) * (1 - commission)
                shares = 0.0
                closed_trades += 1
                wins += capital > entry_capital

        current = capital + shares * candle["close"]
        peak = max(peak, current)
        drawdown = max(drawdown, 1 - current / peak)
        equity.append({"date": candle["date"], "value": rounded(current)})
        if index:
            daily_returns.append(current / previous_equity - 1)
        previous_equity = current

    volatility = pstdev(daily_returns) if len(daily_returns) >= 2 else 0
    return {
        "equity": equity,
        "annualized": rounded(previous_equity ** (TRADING_DAYS_PER_YEAR / len(daily_returns)) - 1)
        if daily_returns else None,
        "maxDrawdown": rounded(drawdown) if equity else None,
        "winRate": rounded(wins / closed_trades) if closed_trades else None,
        "trades": closed_trades,
        "sharpe": rounded(fmean(daily_returns) / volatility * sqrt(TRADING_DAYS_PER_YEAR))
        if volatility else None,
    }


def strategy_results(candles, indicator_rows=None):
    indicator_rows = indicators(candles) if indicator_rows is None else indicator_rows
    configurations = (
        ("dual-ma", "双均线", "MA5 高于 MA20 时持有，否则空仓"),
        ("macd", "MACD", "DIF 高于 DEA 时持有，26 日预热期内空仓"),
        ("rsi", "RSI", "RSI(12) 低于 30 时买入，高于 70 时卖出"),
        ("boll", "布林带", "跌破下轨时买入，回到中轨时卖出"),
        ("breakout", "突破策略", "突破此前 20 日最高价时买入，跌破此前 10 日最低价时卖出"),
    )
    signals = {key: [] for key, _, _ in configurations}
    rsi_position = boll_position = breakout_position = False

    for i, (candle, row) in enumerate(zip(candles, indicator_rows)):
        close = candle["close"]
        signals["dual-ma"].append(row["ma20"] is not None and row["ma5"] > row["ma20"])
        signals["macd"].append(i >= 25 and row["dif"] > row["dea"])
        rsi = row["rsi12"]
        if rsi is not None:
            rsi_position = rsi < 30 or (rsi_position and rsi <= 70)
        signals["rsi"].append(rsi_position)
        if row["bollMiddle"] is not None:
            boll_position = close < row["bollLower"] or (boll_position and close < row["bollMiddle"])
        signals["boll"].append(boll_position)
        if i >= 20:
            high = max(point["high"] for point in candles[i - 20:i])
            low = min(point["low"] for point in candles[i - 10:i])
            breakout_position = close > high or (breakout_position and close >= low)
        signals["breakout"].append(breakout_position)

    return [
        {
            "id": key,
            "name": name,
            "parameters": {
                "rule": rule,
                "commission": COMMISSION,
                "slippage": SLIPPAGE,
                "execution": "信号日收盘计算，下一交易日开盘成交",
            },
            **simulate(candles, signals[key]),
        }
        for key, name, rule in configurations
    ]
