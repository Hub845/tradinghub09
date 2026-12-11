import { analyseCandles } from '../technical-analysis.service';
import { assessTradingSignal } from '../trading-signal.service';

const candles = (closes: number[]) => closes.map((close, index) => ({
    open: index ? closes[index - 1] : close,
    high: Math.max(close, index ? closes[index - 1] : close) + 0.5,
    low: Math.min(close, index ? closes[index - 1] : close) - 0.5,
    close,
}));

describe('assessTradingSignal', () => {
    it('confirms a bullish trend with aligned momentum', () => {
        const result = assessTradingSignal(analyseCandles(candles(Array.from({ length: 100 }, (_, i) => 100 + i))));
        expect(result.signal).toBe('BUY');
        expect(result.strength).toBe('strong');
    });

    it('confirms a bearish trend with aligned momentum', () => {
        const result = assessTradingSignal(analyseCandles(candles(Array.from({ length: 100 }, (_, i) => 200 - i))));
        expect(result.signal).toBe('SELL');
        expect(result.strength).toBe('strong');
    });

    it('returns WAIT when market conditions are flat', () => {
        const result = assessTradingSignal(analyseCandles(candles(Array.from({ length: 100 }, () => 100))));
        expect(result.signal).toBe('WAIT');
    });
});
