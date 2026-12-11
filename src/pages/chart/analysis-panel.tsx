import { useEffect, useMemo, useState } from 'react';
import type { TGranularity } from '@/types/smartchart.types';
import { analyseCandles, type AnalysisCandle, type TechnicalAnalysisSnapshot } from '@/services/technical-analysis.service';
import { assessTradingSignal, type SignalAssessment } from '@/services/trading-signal.service';

interface AnalysisPanelProps {
    symbol: string;
    granularity: TGranularity;
    getQuotes: (params: { symbol: string; granularity: TGranularity; count: number; end: 'latest' }) => Promise<any>;
}

const timeframeLabel = (seconds: number) => {
    if (seconds < 3600) return `${seconds / 60}m`;
    if (seconds < 86400) return `${seconds / 3600}h`;
    return '1D';
};

const AnalysisPanel = ({ symbol, granularity, getQuotes }: AnalysisPanelProps) => {
    const analysisGranularity = granularity === 0 ? 60 : granularity;
    const [analysis, setAnalysis] = useState<TechnicalAnalysisSnapshot | null>(null);
    const [signal, setSignal] = useState<SignalAssessment | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setLoading(true);
            setError(null);
            setAnalysis(null);
            setSignal(null);
            try {
                const response = await getQuotes({
                    symbol,
                    granularity: analysisGranularity as TGranularity,
                    count: 150,
                    end: 'latest',
                });
                if (cancelled) return;

                const candles: AnalysisCandle[] = (response?.candles || []).map((candle: any) => ({
                    epoch: candle.epoch,
                    open: Number(candle.open),
                    high: Number(candle.high),
                    low: Number(candle.low),
                    close: Number(candle.close),
                }));

                const snapshot = analyseCandles(candles);
                if (!cancelled) {
                    setAnalysis(snapshot);
                    setSignal(assessTradingSignal(snapshot));
                }
            } catch (caught) {
                if (!cancelled) {
                    setError(caught instanceof Error ? caught.message : 'Unable to analyse this market right now.');
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [symbol, analysisGranularity, getQuotes]);

    const price = useMemo(
        () => analysis?.latestPrice.toLocaleString(undefined, { maximumFractionDigits: 6 }),
        [analysis]
    );

    return (
        <section className='market-analysis' aria-label='Technical market analysis'>
            <div className='market-analysis__header'>
                <div>
                    <h2>Market analysis</h2>
                    <p>{symbol} · {timeframeLabel(analysisGranularity)} candles · 150-candle history request</p>
                </div>
                <span className={`market-analysis__status ${loading ? 'is-loading' : ''}`}>
                    {loading ? 'Analysing…' : error ? 'Unavailable' : analysis ? 'Updated' : 'Waiting'}
                </span>
            </div>

            {loading && <p className='market-analysis__message'>Loading historical candles and calculating indicators…</p>}
            {error && <p className='market-analysis__error' role='alert'>{error}</p>}

            {analysis && signal && (
                <>
                    <div className='market-analysis__signal-row'>
                        <div>
                            <span className='market-analysis__eyebrow'>Research signal</span>
                            <strong className={`market-analysis__signal market-analysis__signal--${signal.signal.toLowerCase()}`}>
                                {signal.signal}
                            </strong>
                            <span className='market-analysis__muted'>{signal.strength} indicator agreement</span>
                        </div>
                        <div className='market-analysis__price'>
                            <span className='market-analysis__eyebrow'>Latest close</span>
                            <strong>{price}</strong>
                            <span className='market-analysis__muted'>{analysis.bias} market bias</span>
                        </div>
                    </div>

                    <div className='market-analysis__grid'>
                        <article><span>RSI (14)</span><strong>{analysis.indicators.rsi.value.toFixed(2)}</strong><small>{analysis.indicators.rsi.signal}</small></article>
                        <article><span>EMA (9 / 21)</span><strong>{analysis.indicators.ema.fast.toLocaleString()} / {analysis.indicators.ema.slow.toLocaleString()}</strong><small>{analysis.indicators.ema.signal}</small></article>
                        <article><span>MACD histogram</span><strong>{analysis.indicators.macd.histogram.toLocaleString()}</strong><small>{analysis.indicators.macd.bias}</small></article>
                        <article><span>Bollinger Bands</span><strong>{analysis.indicators.bollinger.position}</strong><small>{analysis.indicators.bollinger.lower.toLocaleString()} – {analysis.indicators.bollinger.upper.toLocaleString()}</small></article>
                        <article><span>ATR (14)</span><strong>{analysis.indicators.atr.toLocaleString()}</strong><small>volatility measure</small></article>
                        <article><span>Sample size</span><strong>{analysis.sampleSize}</strong><small>valid candles analysed</small></article>
                    </div>

                    <div className='market-analysis__details'>
                        <div>
                            <h3>Why this signal?</h3>
                            <ul>{signal.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
                        </div>
                        <div>
                            <h3>Risk notes</h3>
                            {signal.riskNotes.length ? (
                                <ul>{signal.riskNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>
                            ) : <p>No additional indicator warnings.</p>}
                        </div>
                    </div>
                    <p className='market-analysis__disclaimer'>{signal.disclaimer} Signal strength measures indicator agreement, not probability of profit.</p>
                </>
            )}
        </section>
    );
};

export default AnalysisPanel;
