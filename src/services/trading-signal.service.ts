import type { TechnicalAnalysisSnapshot, MarketBias } from './technical-analysis.service';

export type TradingSignal = 'BUY' | 'SELL' | 'WAIT';

export interface SignalAssessment {
    signal: TradingSignal;
    strength: 'low' | 'moderate' | 'strong';
    alignment: number;
    reasons: string[];
    riskNotes: string[];
    disclaimer: string;
}

/**
 * Converts indicator agreement into a conservative research signal.
 * Strength is indicator agreement, NOT a probability of profit or win rate.
 */
export const assessTradingSignal = (analysis: TechnicalAnalysisSnapshot): SignalAssessment => {
    const { rsi, ema, macd, bollinger } = analysis.indicators;
    const directions: MarketBias[] = [rsi.signal, ema.signal, macd.bias];
    const bullish = directions.filter(value => value === 'bullish').length;
    const bearish = directions.filter(value => value === 'bearish').length;

    const reasons: string[] = [];
    const riskNotes: string[] = [];

    if (ema.signal === 'bullish') reasons.push('EMA 9 is above EMA 21.');
    if (ema.signal === 'bearish') reasons.push('EMA 9 is below EMA 21.');
    if (macd.bias === 'bullish') reasons.push('MACD histogram is positive.');
    if (macd.bias === 'bearish') reasons.push('MACD histogram is negative.');
    if (rsi.signal === 'bullish') reasons.push(`RSI momentum is positive at ${rsi.value.toFixed(2)}.`);
    if (rsi.signal === 'bearish') reasons.push(`RSI momentum is negative at ${rsi.value.toFixed(2)}.`);

    let signal: TradingSignal = 'WAIT';
    let strength: SignalAssessment['strength'] = 'low';

    // Require both trend and momentum confirmation; avoid chasing stretched RSI.
    if (ema.signal === 'bullish' && macd.bias === 'bullish' && rsi.value >= 50 && rsi.value < 70) {
        signal = 'BUY';
        strength = bullish === 3 ? 'strong' : 'moderate';
    } else if (ema.signal === 'bearish' && macd.bias === 'bearish' && rsi.value <= 50 && rsi.value > 30) {
        signal = 'SELL';
        strength = bearish === 3 ? 'strong' : 'moderate';
    } else {
        reasons.push('Trend and momentum conditions do not meet the confirmation rules.');
    }

    if (rsi.value >= 70) riskNotes.push('RSI is overbought; avoid treating momentum as a fresh entry confirmation.');
    if (rsi.value <= 30) riskNotes.push('RSI is oversold; avoid treating momentum as a fresh entry confirmation.');
    if (bollinger.position !== 'inside') riskNotes.push(`Price is ${bollinger.position} the Bollinger Bands; volatility may be elevated.`);
    if (signal === 'WAIT') riskNotes.push('Wait for clearer trend and momentum alignment.');
    if (analysis.cautions.length) riskNotes.push(...analysis.cautions);

    return {
        signal,
        strength,
        alignment: Math.max(bullish, bearish),
        reasons,
        riskNotes: [...new Set(riskNotes)],
        disclaimer: 'Research signal only. Not a guaranteed prediction or an instruction to place a trade.',
    };
};
