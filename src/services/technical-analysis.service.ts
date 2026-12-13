/**
 * Deterministic technical-analysis snapshot for Deriv candle history.
 *
 * This service describes indicator conditions; it does not predict prices or
 * guarantee trade outcomes. Input candles must be ordered oldest -> newest.
 */

export interface AnalysisCandle {
    epoch?: number;
    open: number;
    high: number;
    low: number;
    close: number;
}

export type MarketBias = 'bullish' | 'bearish' | 'neutral';

export interface IndicatorReading {
    value: number;
    signal: MarketBias;
}

export interface TechnicalAnalysisSnapshot {
    bias: MarketBias;
    score: number;
    summary: string;
    sampleSize: number;
    latestPrice: number;
    indicators: {
        rsi: IndicatorReading;
        ema: { fast: number; slow: number; signal: MarketBias };
        macd: { macd: number; signal: number; histogram: number; bias: MarketBias };
        bollinger: { upper: number; middle: number; lower: number; position: 'above' | 'inside' | 'below' };
        atr: number;
    };
    cautions: string[];
}

const isFiniteNumber = (value: unknown): value is number =>
    typeof value === 'number' && Number.isFinite(value);

const mean = (values: number[]): number =>
    values.reduce((total, value) => total + value, 0) / values.length;

const emaSeries = (values: number[], period: number): number[] => {
    if (values.length < period) return [];
    const multiplier = 2 / (period + 1);
    const output = new Array<number>(values.length).fill(NaN);
    let current = mean(values.slice(0, period));
    output[period - 1] = current;

    for (let index = period; index < values.length; index += 1) {
        current = (values[index] - current) * multiplier + current;
        output[index] = current;
    }
    return output;
};

const rsi = (values: number[], period = 14): number => {
    if (values.length <= period) return 50;
    let gains = 0;
    let losses = 0;

    for (let index = 1; index <= period; index += 1) {
        const change = values[index] - values[index - 1];
        gains += Math.max(change, 0);
        losses += Math.max(-change, 0);
    }

    let averageGain = gains / period;
    let averageLoss = losses / period;

    for (let index = period + 1; index < values.length; index += 1) {
        const change = values[index] - values[index - 1];
        averageGain = (averageGain * (period - 1) + Math.max(change, 0)) / period;
        averageLoss = (averageLoss * (period - 1) + Math.max(-change, 0)) / period;
    }

    if (averageGain === 0 && averageLoss === 0) return 50;
    if (averageLoss === 0) return 100;
    if (averageGain === 0) return 0;
    return 100 - 100 / (1 + averageGain / averageLoss);
};

const averageTrueRange = (candles: AnalysisCandle[], period = 14): number => {
    const ranges = candles.slice(1).map((candle, index) => {
        const previousClose = candles[index].close;
        return Math.max(
            candle.high - candle.low,
            Math.abs(candle.high - previousClose),
            Math.abs(candle.low - previousClose)
        );
    });
    if (ranges.length === 0) return 0;
    const seed = ranges.slice(0, period);
    let current = mean(seed);
    for (let index = period; index < ranges.length; index += 1) {
        current = (current * (period - 1) + ranges[index]) / period;
    }
    return current;
};

const round = (value: number, digits = 6): number => Number(value.toFixed(digits));

/**
 * Analyse the latest candle series using RSI(14), EMA(9/21), MACD(12/26/9),
 * Bollinger Bands(20, 2) and ATR(14).
 */
export const analyseCandles = (candles: AnalysisCandle[]): TechnicalAnalysisSnapshot => {
    if (!Array.isArray(candles) || candles.length < 35) {
        throw new Error('At least 35 candles are required for technical analysis.');
    }

    candles.forEach((candle, index) => {
        if (
            !candle ||
            !isFiniteNumber(candle.open) ||
            !isFiniteNumber(candle.high) ||
            !isFiniteNumber(candle.low) ||
            !isFiniteNumber(candle.close) ||
            candle.high < candle.low ||
            candle.high < Math.max(candle.open, candle.close) ||
            candle.low > Math.min(candle.open, candle.close)
        ) {
            throw new Error(`Invalid OHLC candle at index ${index}.`);
        }
    });

    const closes = candles.map(candle => candle.close);
    const latestPrice = closes[closes.length - 1];
    const fastEmaSeries = emaSeries(closes, 9);
    const slowEmaSeries = emaSeries(closes, 21);
    const fastEma = fastEmaSeries[fastEmaSeries.length - 1];
    const slowEma = slowEmaSeries[slowEmaSeries.length - 1];

    const macdFastSeries = emaSeries(closes, 12);
    const macdSlowSeries = emaSeries(closes, 26);
    const macdLine = macdFastSeries.map((value, index) => value - macdSlowSeries[index]);
    const validMacd = macdLine.filter(Number.isFinite);
    const signalSeries = emaSeries(validMacd, 9);
    const macdValue = validMacd[validMacd.length - 1];
    const signalValue = signalSeries[signalSeries.length - 1];
    const histogram = macdValue - signalValue;

    const rsiValue = rsi(closes);
    const recentCloses = closes.slice(-20);
    const middle = mean(recentCloses);
    const deviation = Math.sqrt(mean(recentCloses.map(value => (value - middle) ** 2)));
    const upper = middle + 2 * deviation;
    const lower = middle - 2 * deviation;

    const rsiSignal: MarketBias = rsiValue >= 55 ? 'bullish' : rsiValue <= 45 ? 'bearish' : 'neutral';
    const emaSignal: MarketBias = fastEma > slowEma ? 'bullish' : fastEma < slowEma ? 'bearish' : 'neutral';
    const macdBias: MarketBias = histogram > 0 ? 'bullish' : histogram < 0 ? 'bearish' : 'neutral';
    const priceVsMean: MarketBias = latestPrice > middle ? 'bullish' : latestPrice < middle ? 'bearish' : 'neutral';

    const score = [
        rsiSignal === 'bullish' ? 1 : rsiSignal === 'bearish' ? -1 : 0,
        emaSignal === 'bullish' ? 2 : emaSignal === 'bearish' ? -2 : 0,
        macdBias === 'bullish' ? 2 : macdBias === 'bearish' ? -2 : 0,
        priceVsMean === 'bullish' ? 1 : priceVsMean === 'bearish' ? -1 : 0,
    ].reduce((total, value) => total + value, 0);

    const bias: MarketBias = score >= 3 ? 'bullish' : score <= -3 ? 'bearish' : 'neutral';
    const cautions: string[] = [];

    if (rsiValue >= 70) cautions.push('RSI is overbought; momentum may be stretched.');
    if (rsiValue <= 30) cautions.push('RSI is oversold; downside momentum may be stretched.');
    if (Math.abs(score) < 3) cautions.push('Indicator agreement is weak; conditions are mixed.');
    if (candles.length < 60) cautions.push('A short history window can make indicator readings less stable.');

    return {
        bias,
        score,
        summary:
            bias === 'bullish'
                ? 'The selected indicators show a bullish bias, not a guaranteed upward move.'
                : bias === 'bearish'
                  ? 'The selected indicators show a bearish bias, not a guaranteed downward move.'
                  : 'The selected indicators are mixed or neutral; there is no clear directional bias.',
        sampleSize: candles.length,
        latestPrice: round(latestPrice),
        indicators: {
            rsi: { value: round(rsiValue, 2), signal: rsiSignal },
            ema: { fast: round(fastEma), slow: round(slowEma), signal: emaSignal },
            macd: { macd: round(macdValue), signal: round(signalValue), histogram: round(histogram), bias: macdBias },
            bollinger: {
                upper: round(upper),
                middle: round(middle),
                lower: round(lower),
                position: latestPrice > upper ? 'above' : latestPrice < lower ? 'below' : 'inside',
            },
            atr: round(averageTrueRange(candles)),
        },
        cautions,
    };
};
