import { analyseCandles, AnalysisCandle } from '../technical-analysis.service';

const makeCandles = (closes: number[]): AnalysisCandle[] =>
    closes.map((close, index) => ({
        epoch: index * 60,
        open: index === 0 ? close : closes[index - 1],
        high: Math.max(close, index === 0 ? close : closes[index - 1]) + 0.5,
        low: Math.min(close, index === 0 ? close : closes[index - 1]) - 0.5,
        close,
    }));

describe('analyseCandles', () => {
    it('returns a bullish bias for a persistent rising series', () => {
        const result = analyseCandles(makeCandles(Array.from({ length: 80 }, (_, index) => 100 + index)));
        expect(result.bias).toBe('bullish');
        expect(result.indicators.rsi.value).toBe(100);
        expect(result.indicators.ema.fast).toBeGreaterThan(result.indicators.ema.slow);
    });

    it('returns a bearish bias for a persistent falling series', () => {
        const result = analyseCandles(makeCandles(Array.from({ length: 80 }, (_, index) => 200 - index)));
        expect(result.bias).toBe('bearish');
        expect(result.indicators.rsi.value).toBe(0);
    });

    it('keeps a flat market neutral and avoids NaN RSI', () => {
        const result = analyseCandles(makeCandles(Array.from({ length: 80 }, () => 100)));
        expect(result.bias).toBe('neutral');
        expect(result.indicators.rsi.value).toBe(50);
        expect(Number.isFinite(result.indicators.atr)).toBe(true);
    });

    it('rejects insufficient history', () => {
        expect(() => analyseCandles(makeCandles(Array.from({ length: 20 }, (_, index) => index + 1)))).toThrow(
            'At least 35 candles'
        );
    });

    it('rejects malformed OHLC data', () => {
        const candles = makeCandles(Array.from({ length: 40 }, (_, index) => index + 1));
        candles[10] = { open: 10, high: 9, low: 8, close: 9 };
        expect(() => analyseCandles(candles)).toThrow('Invalid OHLC candle at index 10');
    });
});
