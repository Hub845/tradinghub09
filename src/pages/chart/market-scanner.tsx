import { useState } from 'react';
import type { ActiveSymbol, TGranularity } from '@/types/smartchart.types';
import { analyseCandles, type AnalysisCandle } from '@/services/technical-analysis.service';
import { assessTradingSignal, type SignalAssessment } from '@/services/trading-signal.service';

interface MarketScannerProps {
    symbols: ActiveSymbol[];
    granularity: TGranularity;
    getQuotes: (params: { symbol: string; granularity: TGranularity; count: number; end: 'latest' }) => Promise<any>;
}

interface ScanRow {
    symbol: string;
    name: string;
    market: string;
    signal: SignalAssessment['signal'];
    strength: SignalAssessment['strength'];
    bias: string;
    rsi: number;
}

const MarketScanner = ({ symbols, granularity, getQuotes }: MarketScannerProps) => {
    const [scanning, setScanning] = useState(false);
    const [progress, setProgress] = useState({ completed: 0, total: 0 });
    const [results, setResults] = useState<ScanRow[]>([]);
    const [errors, setErrors] = useState(0);

    const scanAllMarkets = async () => {
        if (scanning || !symbols.length) return;
        const eligible = symbols.filter(item => item.symbol && !item.is_trading_suspended);
        const interval = granularity === 0 ? 60 : granularity;
        const rows: ScanRow[] = [];
        let completed = 0;
        let failed = 0;

        setScanning(true);
        setResults([]);
        setErrors(0);
        setProgress({ completed: 0, total: eligible.length });

        // Small worker pool limits simultaneous Deriv history requests.
        let cursor = 0;
        const worker = async () => {
            while (cursor < eligible.length) {
                const index = cursor++;
                const item = eligible[index];
                try {
                    const response = await getQuotes({
                        symbol: item.symbol,
                        granularity: interval as TGranularity,
                        count: 60,
                        end: 'latest',
                    });
                    const candles: AnalysisCandle[] = (response?.candles || []).map((candle: any) => ({
                        epoch: candle.epoch,
                        open: Number(candle.open),
                        high: Number(candle.high),
                        low: Number(candle.low),
                        close: Number(candle.close),
                    }));
                    const analysis = analyseCandles(candles);
                    const assessment = assessTradingSignal(analysis);
                    rows.push({
                        symbol: item.symbol,
                        name: item.display_name || item.symbol,
                        market: item.market_display_name || item.market || 'Other',
                        signal: assessment.signal,
                        strength: assessment.strength,
                        bias: analysis.bias,
                        rsi: analysis.indicators.rsi.value,
                    });
                } catch {
                    failed += 1;
                } finally {
                    completed += 1;
                    setProgress({ completed, total: eligible.length });
                }
            }
        };

        try {
            await Promise.all(Array.from({ length: Math.min(3, eligible.length) }, () => worker()));
            rows.sort((a, b) => {
                const rank = (signal: ScanRow['signal']) => signal === 'BUY' || signal === 'SELL' ? 0 : 1;
                return rank(a.signal) - rank(b.signal) || a.name.localeCompare(b.name);
            });
            setResults(rows);
            setErrors(failed);
        } finally {
            setScanning(false);
        }
    };

    return (
        <section className='market-analysis market-analysis__scanner' aria-label='Deriv market scanner'>
            <div className='market-analysis__header'>
                <div>
                    <h2>All-market scanner</h2>
                    <p>Scan active, non-suspended instruments available to this Deriv account.</p>
                </div>
                <button type='button' onClick={scanAllMarkets} disabled={scanning || !symbols.length}>
                    {scanning ? 'Scanning…' : 'Scan all markets'}
                </button>
            </div>
            {scanning && (
                <p className='market-analysis__message' aria-live='polite'>
                    Analysed {progress.completed} of {progress.total} instruments. Requests are limited to three at a time.
                </p>
            )}
            {!scanning && results.length > 0 && (
                <>
                    <p className='market-analysis__message'>
                        {results.length} markets analysed successfully{errors ? `; ${errors} unavailable or insufficient-history results skipped` : ''}.
                    </p>
                    <div className='market-analysis__table-wrap'>
                        <table className='market-analysis__table'>
                            <thead><tr><th>Market</th><th>Instrument</th><th>Signal</th><th>Strength</th><th>Bias</th><th>RSI</th></tr></thead>
                            <tbody>
                                {results.map(row => (
                                    <tr key={row.symbol}>
                                        <td>{row.market}</td>
                                        <td>{row.name}</td>
                                        <td><strong className={`market-analysis__signal--${row.signal.toLowerCase()}`}>{row.signal}</strong></td>
                                        <td>{row.strength}</td>
                                        <td>{row.bias}</td>
                                        <td>{row.rsi.toFixed(1)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
            {!scanning && !results.length && (
                <p className='market-analysis__message'>No scan results yet. Start a scan to evaluate the available markets.</p>
            )}
            <p className='market-analysis__disclaimer'>The scanner reports indicator conditions only. Results are not predictions or trade instructions.</p>
        </section>
    );
};

export default MarketScanner;
