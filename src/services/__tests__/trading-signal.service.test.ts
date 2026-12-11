import { analyseCandles } from '../technical-analysis.service';
import { assessTradingSignal } from '../trading-signal.service';

const candles = (closes: number[]) => closes.map((close, index) => ({
    open: index ? closes[index - 1] : close,
    high: Math.max(close, index ? closes[index - 1] : close) + 0.5,
    low: Math.min(close, index ? closes[index - 1] : close) - 0.5,
    close,
}));

describe('assessTradingSignal', () => {
    it('confirms a bullish trend with aligned momentum that is not overbought', () => {
        const series = Array.from({ length: 100 }, (_, i) => 100 + i * 0.2 + 2 * Math.sin(i * 0.8 + 4));
        const result = assessTradingSignal(analyseCandles(candles(series)));
        expect(result.signal).toBe('BUY');
        expect(result.strength).toBe('strong');
        expect(result.reasons.length).toBeGreaterThan(0);
    });

    it('confirms a bearish trend with aligned momentum that is not oversold', () => {
        const series = Array.from({ length: 100 }, (_, i) => 200 - i * 0.2 - 2 * Math.sin(i * 0.8 + 4));
        const result = assessTradingSignal(analyseCandles(candles(series)));
        expect(result.signal).toBe('SELL');
        expect(result.strength).toBe('strong');
    });

    it('returns WAIT when market conditions are flat', () => {
        const result = assessTradingSignal(analyseCandles(candles(Array.from({ length: 100 }, () => 100))));
        expect(result.signal).toBe('WAIT');
    });

    it('does not chase an overbought rising market', () => {
        const series = Array.from({ length: 100 }, (_, i) => 100 + i);
        const result = assessTradingSignal(analyseCandles(candles(series)));
        expect(result.signal).toBe('WAIT');
        expect(result.riskNotes.some(note => note.toLowerCase().includes('overbought'))).toBe(true);
    });
});
