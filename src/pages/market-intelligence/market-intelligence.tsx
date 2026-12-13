import { useEffect, useMemo, useRef, useState } from 'react';
import chart_api from '@/external/bot-skeleton/services/api/chart-api';
import { api_base } from '@/external/bot-skeleton/services/api/api-base';
import { useApiBase } from '@/hooks/useApiBase';
import {
    analyseEvenOdd,
    analyseDigitPatterns,
    analyseMatchesDiffers,
    analyseOverUnder,
    analyseRiseFall,
    digitDistribution,
    extractLastDigits,
    parseFreshDerivTick,
    type DerivLiveTickSnapshot,
} from '@/services/digit-analysis.service';
import { rankInstrumentCandidates } from '@/services/ai-scanner.service';
import {
    buildInstruments,
    migrateJournalEntries,
    readInstrumentSelection,
    storeInstrumentTicks,
    type Instrument,
    type TickHistoryBySymbol,
} from '@/services/instrument.service';
import {
    buildContractOptions,
    buildProposalRequest,
    evaluateTickContractOutcome,
    parseProposalQuote,
    type ContractOption,
    type DerivAvailableContract,
    type ProposalQuote,
    type SupportedContractType,
} from '@/services/deriv-options.service';
import './market-intelligence.scss';

type Section = 'Dashboard' | 'AI Mode' | 'Market Scanner' | 'Even / Odd' | 'Over / Under' | 'Rise / Fall' | 'Matches / Differs' | 'Market Intelligence' | 'Backtesting' | 'Risk Analysis' | 'Signal History' | 'Journal' | 'Trading' | 'Settings';
type TradingMode = 'Signal only' | 'Paper trading' | 'Assisted';

const navItems: Section[] = ['Dashboard', 'AI Mode', 'Market Scanner', 'Even / Odd', 'Over / Under', 'Rise / Fall', 'Matches / Differs', 'Market Intelligence', 'Backtesting', 'Risk Analysis', 'Signal History', 'Journal', 'Trading', 'Settings'];

const displayName = (symbol?: any) =>
    symbol?.underlying_symbol_name ||
    symbol?.display_name ||
    symbol?.display_name_full ||
    symbol?.name ||
    symbol?.symbol ||
    symbol?.underlying_symbol ||
    'Loading market';

const AiScanIcon = () => (
    <svg className='mi-ai-icon' viewBox='0 0 32 32' aria-hidden='true'>
        <circle className='mi-ai-icon__orbit' cx='16' cy='16' r='13' />
        <circle className='mi-ai-icon__core' cx='16' cy='16' r='3' />
        <path d='M12.2 9.1c-3.2.7-4.7 4.8-2.5 7.2-2 2.8.5 6.7 3.8 6.1 1.2 2.7 5.5 2.2 6.2-.7 3.4.3 5.2-3.8 2.8-6.1 1.7-3.1-1.3-6.7-4.4-5.7-1.2-2.4-4.8-2.9-5.9-.8Z' />
        <path d='M16 9v14M12 12l4 4-4 4M20 12l-4 4 4 4' />
    </svg>
);

const MarketIntelligence = () => {
    const { authData, isAuthorized, activeLoginid } = useApiBase();
    const [symbols, setSymbols] = useState<any[]>([]);
    const [section, setSection] = useState<Section>('Dashboard');
    const [instrumentSymbol, setInstrumentSymbol] = useState('');
    const [ticksBySymbol, setTicksBySymbol] = useState<TickHistoryBySymbol>({});
    const [liveTickBySymbol, setLiveTickBySymbol] = useState<Record<string, DerivLiveTickSnapshot>>({});
    const [liveConnected, setLiveConnected] = useState(false);
    const [liveTickError, setLiveTickError] = useState('');
    const lastLiveEpochBySymbol = useRef<Record<string, number>>({});
    const [modelStateBySymbol, setModelStateBySymbol] = useState<Record<string, Record<string, any>>>({});
    const [mobileInstrumentPickerOpen, setMobileInstrumentPickerOpen] = useState(false);
    const ticks = useMemo(() => ticksBySymbol[instrumentSymbol] || [], [ticksBySymbol, instrumentSymbol]);
    const [barrier, setBarrier] = useState(5);
    const [predictionDigit, setPredictionDigit] = useState(5);
    const [contractAvailability, setContractAvailability] = useState<DerivAvailableContract[]>([]);
    const [contractLoading, setContractLoading] = useState(false);
    const [contractError, setContractError] = useState('');
    const [contractType, setContractType] = useState<SupportedContractType>('DIGITEVEN');
    const [duration, setDuration] = useState(1);
    const [proposalQuote, setProposalQuote] = useState<ProposalQuote | null>(null);
    const [proposalError, setProposalError] = useState('');
    const [proposalLoading, setProposalLoading] = useState(false);
    const [favourites, setFavourites] = useState<string[]>(() => {
        try { return JSON.parse(localStorage.getItem('analysis-favourites') || '[]'); } catch { return []; }
    });
    const [scanning, setScanning] = useState(false);
    const [paused, setPaused] = useState(false);
    const [contractFamily, setContractFamily] = useState<'All' | 'Even / Odd' | 'Over / Under' | 'Rise / Fall' | 'Matches / Differs'>('All');
    const stopRequested = useRef(false);
    const pausedRef = useRef(false);
    const [scanProgress, setScanProgress] = useState({ done: 0, total: 0, round: 0 });
    const [scanRows, setScanRows] = useState<any[]>([]);
    const [scanMessage, setScanMessage] = useState('');
    const [scanLiveTick, setScanLiveTick] = useState<{ symbol: string; quote: number; digit: number; epoch: number } | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [stake, setStake] = useState(10);
    const [riskPercent, setRiskPercent] = useState(1);
    const [tradingMode, setTradingMode] = useState<TradingMode>('Signal only');
    const [accountEnvironment, setAccountEnvironment] = useState<'Demo' | 'Real'>('Demo');
    const [realConfirmation, setRealConfirmation] = useState('');
    const [tradeJournal, setTradeJournal] = useState<any[]>(() => {
        try { return migrateJournalEntries(JSON.parse(localStorage.getItem('analysis-trades') || '[]')); } catch { return []; }
    });
    const [tradingLocked, setTradingLocked] = useState(() => localStorage.getItem('analysis-trading-locked') === 'true');
    const [maxStake, setMaxStake] = useState(10);
    const [maxTradesPerDay, setMaxTradesPerDay] = useState(10);
    const [sessionLossLimit, setSessionLossLimit] = useState(20);
    const [dailyLossLimit, setDailyLossLimit] = useState(50);
    const [cooldownSeconds, setCooldownSeconds] = useState(60);
    const [cooldownUntil, setCooldownUntil] = useState(0);
    const [tradeBusy, setTradeBusy] = useState(false);
    const [tradeMessage, setTradeMessage] = useState('');
    const sessionStartedAt = useRef(Date.now()).current;
    const contractSubscriptions = useRef<Array<{ unsubscribe: () => void }>>([]);
    const paperTradeChecks = useRef(new Set<string>());
    const [signalHistory, setSignalHistory] = useState<any[]>(() => {
        try { return migrateJournalEntries(JSON.parse(localStorage.getItem('analysis-history') || '[]')); } catch { return []; }
    });

    useEffect(() => {
        let cancelled = false;
        const loadSymbols = async () => {
            try {
                if (!chart_api.api) await chart_api.init();
                const response = await chart_api.api.send({ active_symbols: 'full' });
                if (!cancelled) setSymbols(Array.isArray(response.active_symbols) ? response.active_symbols : []);
            } catch (caught) {
                if (!cancelled) setError(caught instanceof Error ? caught.message : 'Unable to load available instruments.');
            }
        };
        loadSymbols();
        return () => { cancelled = true; };
    }, []);

    const instruments = useMemo(() => buildInstruments(symbols), [symbols]);

    useEffect(() => {
        if (!instruments.length) return;
        const savedSelection = readInstrumentSelection(localStorage, instruments);
        setInstrumentSymbol(current => instruments.some(item => item.symbol === current) ? current : savedSelection);
    }, [instruments]);

    useEffect(() => {
        if (instrumentSymbol) localStorage.setItem('analysis-instrument-symbol', instrumentSymbol);
    }, [instrumentSymbol]);

    useEffect(() => {
        if (!instrumentSymbol) return;
        let cancelled = false;
        const loadContracts = async () => {
            setContractLoading(true);
            setContractError('');
            setContractAvailability([]);
            try {
                if (!chart_api.api) await chart_api.init();
                const response = await chart_api.api.send({ contracts_for: instrumentSymbol });
                if (response.error) throw new Error(response.error.message || 'Contract availability request failed.');
                if (!cancelled) {
                    setContractAvailability(Array.isArray(response.contracts_for?.available)
                        ? response.contracts_for.available
                        : []);
                }
            } catch (caught) {
                if (!cancelled) setContractError(caught instanceof Error ? caught.message : 'Unable to load contracts for this instrument.');
            } finally {
                if (!cancelled) setContractLoading(false);
            }
        };
        loadContracts();
        return () => { cancelled = true; };
    }, [instrumentSymbol]);

    const contractOptions = useMemo(() => buildContractOptions(contractAvailability), [contractAvailability]);
    const selectedContractOption = contractOptions.find(option => option.contractType === contractType);
    const currency = authData?.currency || '';
    const activeAccountIsDemo = authData?.is_virtual === 1 || /^(VRT|VRTC)/.test(activeLoginid);

    useEffect(() => {
        if (!contractOptions.length) return;
        if (!contractOptions.some(option => option.contractType === contractType && option.enabled)) {
            setContractType(contractOptions.find(option => option.enabled)?.contractType || 'DIGITEVEN');
        }
    }, [contractOptions, contractType]);

    useEffect(() => {
        if (!selectedContractOption?.enabled) return;
        if (!selectedContractOption.durations.includes(duration)) {
            setDuration(selectedContractOption.durations[0]);
        }
        if (selectedContractOption.barriers.length && !selectedContractOption.barriers.includes(barrier)) {
            setBarrier(selectedContractOption.barriers[0]);
        }
    }, [selectedContractOption, duration, barrier]);

    useEffect(() => {
        if (!instrumentSymbol || !currency || !selectedContractOption?.enabled || !selectedContractOption.durations.includes(duration)) {
            setProposalQuote(null);
            setProposalError(
                !currency ? 'Connect an account to quote in its settlement currency.' :
                    !selectedContractOption?.enabled ? 'The selected contract is unavailable for this instrument.' :
                        'Select an allowed tick duration.'
            );
            return;
        }

        let cancelled = false;
        let requestInProgress = false;
        const requestQuote = async () => {
            if (requestInProgress) return;
            requestInProgress = true;
            setProposalLoading(true);
            setProposalError('');
            try {
                if (!chart_api.api) await chart_api.init();
                const request = buildProposalRequest({
                    contractType,
                    currency,
                    instrumentSymbol,
                    duration,
                    barrier,
                    amount: Number(stake),
                    contractOption: selectedContractOption,
                });
                const response = await chart_api.api.send(request);
                if (response.error) throw new Error(response.error.message || 'Deriv proposal request failed.');
                const quote = parseProposalQuote(response.proposal, Number(stake));
                if (!cancelled) setProposalQuote(quote);
            } catch (caught) {
                if (!cancelled) {
                    setProposalQuote(null);
                    setProposalError(caught instanceof Error ? caught.message : 'Unable to retrieve a proposal quote.');
                }
            } finally {
                requestInProgress = false;
                if (!cancelled) setProposalLoading(false);
            }
        };
        requestQuote();
        const interval = window.setInterval(requestQuote, 15000);
        return () => {
            cancelled = true;
            window.clearInterval(interval);
        };
    }, [instrumentSymbol, currency, selectedContractOption, contractType, duration, barrier, stake]);

    useEffect(() => {
        localStorage.setItem('analysis-trades', JSON.stringify(tradeJournal));
    }, [tradeJournal]);

    useEffect(() => {
        localStorage.setItem('analysis-trading-locked', String(tradingLocked));
    }, [tradingLocked]);

    useEffect(() => () => {
        contractSubscriptions.current.forEach(subscription => subscription.unsubscribe());
        contractSubscriptions.current = [];
    }, []);

    useEffect(() => {
        if (!instrumentSymbol) return;
        let cancelled = false;
        const load = async () => {
            setLoading(true);
            setError('');
            try {
                if (!chart_api.api) await chart_api.init();
                const response = await chart_api.api.send({
                    ticks_history: instrumentSymbol,
                    style: 'ticks',
                    count: 500,
                    end: 'latest',
                    adjust_start_time: 1,
                });
                if (!cancelled) {
                    const history = (response.history?.prices || []).map((value: unknown) => Number(value)).filter(Number.isFinite);
                    setTicksBySymbol(current => storeInstrumentTicks(current, instrumentSymbol, history));
                }
            } catch (caught) {
                if (!cancelled) setError(caught instanceof Error ? caught.message : 'Market data is temporarily unavailable.');
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [instrumentSymbol]);

    const evenOdd = useMemo(() => analyseEvenOdd(ticks), [ticks]);
    const overUnder = useMemo(() => analyseOverUnder(ticks, barrier), [ticks, barrier]);
    const riseFall = useMemo(() => analyseRiseFall(ticks), [ticks]);
    const matchesDiffers = useMemo(() => analyseMatchesDiffers(ticks, predictionDigit), [ticks, predictionDigit]);
    const distribution = useMemo(() => digitDistribution(extractLastDigits(ticks)), [ticks]);
    const digitPatterns = useMemo(() => analyseDigitPatterns(extractLastDigits(ticks)), [ticks]);
    const selectedInstrument = instruments.find(item => item.symbol === instrumentSymbol);
    const selectedInstrumentModelState = modelStateBySymbol[instrumentSymbol] || {};
    const selectedSymbol = symbols.find((item: any) => (item.underlying_symbol || item.symbol) === instrumentSymbol);

    useEffect(() => {
        if (!instrumentSymbol) return;
        let cancelled = false;
        let subscriptionId = '';
        let messageSubscription: { unsubscribe: () => void } | undefined;
        const handleTick = (message: any) => {
            const data = message?.data || message;
            if (data?.msg_type !== 'tick' || !data.tick) return;
            const tickSymbol = data.tick.symbol || data.tick.underlying_symbol;
            if (tickSymbol && tickSymbol !== instrumentSymbol) return;
            try {
                const snapshot = parseFreshDerivTick(data.tick, selectedSymbol || { pip_size: selectedInstrument?.pipSize });
                if (snapshot.epoch <= (lastLiveEpochBySymbol.current[instrumentSymbol] || 0)) return;
                lastLiveEpochBySymbol.current[instrumentSymbol] = snapshot.epoch;
                setLiveTickBySymbol(current => ({ ...current, [instrumentSymbol]: snapshot }));
                setLiveTickError('');
                setTicksBySymbol(current => {
                    const history = current[instrumentSymbol] || [];
                    return storeInstrumentTicks(current, instrumentSymbol, [...history, snapshot.quote].slice(-1000));
                });
            } catch (caught) {
                setLiveTickError(caught instanceof Error ? caught.message : 'Unable to read the live Deriv tick.');
            }
        };
        const connectToLiveTicks = async () => {
            try {
                if (!chart_api.api) await chart_api.init();
                if (!chart_api.api) throw new Error('Deriv live market connection is unavailable.');
                messageSubscription = chart_api.api.onMessage().subscribe(handleTick);
                const response = await chart_api.api.send({ ticks: instrumentSymbol, subscribe: 1 });
                if (response.error) throw new Error(response.error.message || 'Live tick subscription failed.');
                subscriptionId = response.subscription?.id || '';
                if (response.tick) handleTick(response);
                if (!cancelled) {
                    setLiveConnected(true);
                    setLiveTickError('');
                }
            } catch (caught) {
                messageSubscription?.unsubscribe();
                if (!cancelled) {
                    setLiveConnected(false);
                    setLiveTickError(caught instanceof Error ? caught.message : 'Unable to subscribe to live Deriv ticks.');
                }
            }
        };
        setLiveConnected(false);
        setLiveTickError('');
        connectToLiveTicks();
        return () => {
            cancelled = true;
            messageSubscription?.unsubscribe();
            if (subscriptionId && chart_api.api) chart_api.api.send({ forget: subscriptionId });
            setLiveConnected(false);
        };
    }, [instrumentSymbol, selectedInstrument, selectedSymbol]);

    const todayKey = new Date().toISOString().slice(0, 10);
    const todayTradeEntries = tradeJournal.filter(entry =>
        entry.dateKey === todayKey || String(entry.time || '').startsWith(todayKey)
    );
    const sessionTradeEntries = tradeJournal.filter(entry => Number(entry.createdAt) >= sessionStartedAt);
    const realizedLossFor = (entries: any[]) => entries.reduce((sum, entry) =>
        sum + Math.max(0, -(Number(entry.profit) || 0)), 0
    );
    const openExposureFor = (entries: any[]) => entries
        .filter(entry => entry.status === 'open' || entry.status === 'paper-open')
        .reduce((sum, entry) => sum + (Number(entry.potentialLoss) || Number(entry.stake) || 0), 0);
    const dailyLoss = realizedLossFor(todayTradeEntries) + openExposureFor(todayTradeEntries);
    const sessionLoss = realizedLossFor(sessionTradeEntries) + openExposureFor(sessionTradeEntries);
    const activeLiveTick = liveTickBySymbol[instrumentSymbol];
    const activeLiveTickFresh = !!activeLiveTick && Date.now() / 1000 - activeLiveTick.epoch <= 60;
    const quoteIsFresh = !!proposalQuote && Date.now() - proposalQuote.quotedAt <= 30000;
    const tradingBlockReason = tradingMode === 'Signal only'
        ? 'Signal only is enabled. Choose Paper trading or Assisted to place a confirmed order.'
        : tradingLocked
            ? 'Trading is locked. Use Manual restart after reviewing the session.'
            : Number(stake) > maxStake
                ? 'Stake exceeds the configured maximum.'
                : todayTradeEntries.length >= maxTradesPerDay
                    ? 'Maximum trades for today reached.'
                    : dailyLoss + (proposalQuote?.potentialLoss || Number(stake)) > dailyLossLimit
                        ? 'This order would exceed the daily loss limit.'
                        : sessionLoss + (proposalQuote?.potentialLoss || Number(stake)) > sessionLossLimit
                            ? 'This order would exceed the session loss limit.'
                            : Date.now() < cooldownUntil
                                ? 'Cooling down after a loss.'
                                : !quoteIsFresh || !proposalQuote || !!proposalError || !activeLiveTickFresh
                                    ? 'A fresh live tick and proposal quote are required.'
                                    : tradingMode === 'Assisted' && !isAuthorized
                                        ? 'Assisted trading requires an authorized account.'
                                        : tradingMode === 'Assisted' && accountEnvironment === 'Demo' && !activeAccountIsDemo
                                            ? 'Switch to an active demo account before using Demo assisted trading.'
                                            : tradingMode === 'Assisted' && accountEnvironment === 'Real' && activeAccountIsDemo
                                                ? 'Switch to an active real account before using Real assisted trading.'
                                                : tradingMode === 'Assisted' && accountEnvironment === 'Real' && realConfirmation !== 'TRADE REAL'
                                                    ? 'Type TRADE REAL to enable real-account orders.'
                                                    : '';

    useEffect(() => {
        if (todayTradeEntries.length >= maxTradesPerDay ||
            dailyLoss >= dailyLossLimit ||
            sessionLoss >= sessionLossLimit) {
            setTradingLocked(true);
        }
    }, [todayTradeEntries.length, maxTradesPerDay, dailyLoss, dailyLossLimit, sessionLoss, sessionLossLimit]);

    useEffect(() => {
        const openPaperTrades = tradeJournal.filter(entry => entry.status === 'paper-open');
        if (!openPaperTrades.length) return;
        const paperTickInterval = openPaperTrades.every(trade =>
            instruments.find(instrument => instrument.symbol === trade.instrumentSymbol)?.isOneSecond
        ) ? 1000 : 2000;
        let cancelled = false;
        const settlePaperTrades = async () => {
            for (const trade of openPaperTrades) {
                if (cancelled || paperTradeChecks.current.has(trade.id)) continue;
                paperTradeChecks.current.add(trade.id);
                try {
                    if (!chart_api.api) await chart_api.init();
                    const response = await chart_api.api.send({
                        ticks_history: trade.instrumentSymbol,
                        style: 'ticks',
                        start: Number(trade.entryEpoch),
                        end: 'latest',
                        adjust_start_time: 1,
                    });
                    if (response.error) throw new Error(response.error.message || 'Paper settlement history request failed.');
                    if (cancelled) continue;
                    const prices: number[] = response.history?.prices || [];
                    const times: number[] = response.history?.times || [];
                    const followingTicks = prices.map((quote, index) => ({ quote: Number(quote), epoch: Number(times[index]) }))
                        .filter(tick => Number.isFinite(tick.quote) && Number.isFinite(tick.epoch) && tick.epoch > Number(trade.entryEpoch));
                    if (followingTicks.length < Number(trade.duration)) continue;
                    const finalTick = followingTicks[Number(trade.duration) - 1];
                    const market = symbols.find(item => (item.underlying_symbol || item.symbol) === trade.instrumentSymbol);
                    if (!market) throw new Error(`Precision data is unavailable for ${trade.instrumentSymbol}.`);
                    const finalSnapshot = parseFreshDerivTick({
                        quote: finalTick.quote,
                        epoch: finalTick.epoch,
                        pip_size: market.pip_size,
                    }, market);
                    const won = evaluateTickContractOutcome(
                        trade.contractType,
                        finalSnapshot.digit,
                        Number(trade.barrier),
                        Number(trade.entrySpot),
                        finalSnapshot.quote
                    );
                    const profit = won ? Number(trade.payout) - Number(trade.potentialLoss) : -Number(trade.potentialLoss);
                    setTradeJournal(current => current.map(entry => entry.id === trade.id
                        ? {
                            ...entry,
                            status: won ? 'won' : 'lost',
                            profit,
                            finalSpot: finalSnapshot.quote,
                            finalDigit: finalSnapshot.digit,
                            settledAt: Date.now(),
                        }
                        : entry
                    ));
                    if (!won) setCooldownUntil(Date.now() + cooldownSeconds * 1000);
                    if (!won && (dailyLoss + Number(trade.potentialLoss) >= dailyLossLimit ||
                        sessionLoss + Number(trade.potentialLoss) >= sessionLossLimit)) {
                        setTradingLocked(true);
                    }
                    setTradeMessage(`Paper trade for ${trade.instrumentSymbol} settled ${won ? 'WIN' : 'LOSS'} after ${trade.duration} tick(s). No order was sent to Deriv.`);
                } catch (caught) {
                    if (!cancelled) setTradeMessage(caught instanceof Error ? caught.message : 'Unable to settle the paper trade.');
                } finally {
                    paperTradeChecks.current.delete(trade.id);
                }
            }
        };
        settlePaperTrades();
        const interval = window.setInterval(settlePaperTrades, paperTickInterval);
        return () => {
            cancelled = true;
            window.clearInterval(interval);
        };
    }, [tradeJournal, symbols, instruments, cooldownSeconds, dailyLoss, dailyLossLimit, sessionLoss, sessionLossLimit]);
    const latest = activeLiveTickFresh ? activeLiveTick.quote : ticks[ticks.length - 1];
    const latestDigit = activeLiveTickFresh
        ? activeLiveTick.digit
        : ticks.length
            ? extractLastDigits([ticks[ticks.length - 1]])[0]
            : null;
    const returns = ticks.slice(1).map((value, index) => (value - ticks[index]) / ticks[index]);
    const volatility = returns.length
        ? Math.sqrt(returns.reduce((sum, value) => sum + value * value, 0) / returns.length)
        : 0;
    const volatilityLabel = volatility < 0.0001 ? 'Low volatility' : volatility < 0.001 ? 'Normal volatility' : volatility < 0.01 ? 'High volatility' : 'Extreme volatility';

    const toggleFavourite = (marketSymbol: string) => {
        const next = favourites.includes(marketSymbol)
            ? favourites.filter(value => value !== marketSymbol)
            : [...favourites, marketSymbol];
        setFavourites(next);
        localStorage.setItem('analysis-favourites', JSON.stringify(next));
    };

    const saveSignal = () => {
        if (!ticks.length) return;
        const record = {
            id: Date.now(),
            time: new Date().toISOString(),
            market: displayName(selectedSymbol),
            symbol: instrumentSymbol,
            instrument: { symbol: instrumentSymbol, displayName: selectedInstrument?.displayName || displayName(selectedSymbol) },
            instrumentSymbol,
            instrumentDisplayName: selectedInstrument?.displayName || displayName(selectedSymbol),
            evenOdd: evenOdd.assessment,
            overUnder: overUnder.assessment,
            riseFall: riseFall.assessment,
        };
        const next = [record, ...signalHistory].slice(0, 50);
        setSignalHistory(next);
        localStorage.setItem('analysis-history', JSON.stringify(next));
    };

    const exportJournalCsv = () => {
        const records = [...tradeJournal, ...signalHistory];
        const columns = ['time', 'instrumentSymbol', 'instrumentDisplayName', 'mode', 'contractType', 'duration', 'stake', 'payout', 'potentialLoss', 'status', 'profit'];
        const quoteCell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;
        const rows = records.map(entry => {
            const instrument = entry.instrument || {};
            const record = {
                ...entry,
                instrumentSymbol: entry.instrumentSymbol || instrument.symbol || entry.symbol,
                instrumentDisplayName: entry.instrumentDisplayName || instrument.displayName || entry.market,
            };
            return columns.map(column => quoteCell(record[column])).join(',');
        });
        const blob = new Blob([[columns.join(','), ...rows].join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'instrument-journal.csv';
        link.click();
        URL.revokeObjectURL(url);
    };

    const placeTrade = async () => {
        if (tradingBlockReason) {
            setTradeMessage(tradingBlockReason);
            return;
        }
        if (!selectedInstrument || !selectedContractOption || !proposalQuote) {
            setTradeMessage('A selected instrument, available contract, and current proposal are required.');
            return;
        }
        const confirmed = window.confirm(
            `${tradingMode === 'Paper trading' ? 'Create paper trade' : 'Buy contract'}: ${selectedInstrument.displayName} (${selectedInstrument.symbol}), ${contractType}, ${duration} tick(s), stake ${stake} ${currency}?`
        );
        if (!confirmed) return;

        setTradeBusy(true);
        setTradeMessage('');
        try {
            const createdAt = Date.now();
            const baseEntry = {
                id: `${tradingMode === 'Paper trading' ? 'paper' : 'deriv'}-${createdAt}`,
                time: new Date(createdAt).toISOString(),
                dateKey: todayKey,
                createdAt,
                sessionStartedAt,
                instrument: { symbol: selectedInstrument.symbol, displayName: selectedInstrument.displayName },
                instrumentSymbol: selectedInstrument.symbol,
                instrumentDisplayName: selectedInstrument.displayName,
                contractType,
                duration,
                barrier,
                stake: Number(stake),
                potentialLoss: proposalQuote.potentialLoss,
                payout: proposalQuote.payout,
                entrySpot: activeLiveTick?.quote ?? proposalQuote.spot,
                entryEpoch: activeLiveTick?.epoch ?? proposalQuote.spotTime,
                currency,
            };

            if (tradingMode === 'Paper trading') {
                const paperEntry = { ...baseEntry, mode: 'Paper trading', status: 'paper-open', profit: null };
                setTradeJournal(current => [paperEntry, ...current]);
                if (todayTradeEntries.length + 1 >= maxTradesPerDay ||
                    dailyLoss + proposalQuote.potentialLoss >= dailyLossLimit ||
                    sessionLoss + proposalQuote.potentialLoss >= sessionLossLimit) {
                    setTradingLocked(true);
                }
                setTradeMessage(`Paper trade recorded for ${selectedInstrument.symbol}; no order was sent to Deriv. It will settle after ${duration} new tick(s).`);
                return;
            }

            if (!api_base.api || !chart_api.api) throw new Error('The authorized Deriv trading connection is unavailable.');
            if (Array.isArray(authData?.scopes) && !authData.scopes.includes('trade')) {
                throw new Error('The active authorization does not include the required Trade scope.');
            }
            const buyResponse = await chart_api.api.send({ buy: proposalQuote.id, price: proposalQuote.askPrice });
            if (buyResponse.error) throw new Error(buyResponse.error.message || 'Deriv rejected the buy request.');
            const receipt = buyResponse.buy;
            if (!receipt || !Number.isFinite(Number(receipt.contract_id))) {
                throw new Error('Deriv did not return a valid contract receipt.');
            }
            const tradeId = String(receipt.contract_id);
            const tradeEntry = {
                ...baseEntry,
                id: `deriv-${tradeId}`,
                mode: 'Assisted',
                status: 'open',
                tradeId,
                contractId: Number(receipt.contract_id),
                actualBuyPrice: Number(receipt.buy_price),
                potentialLoss: Number(receipt.buy_price),
                balanceAfter: Number(receipt.balance_after),
                payout: Number(receipt.payout),
                longcode: String(receipt.longcode || ''),
                profit: null,
            };
            setTradeJournal(current => [tradeEntry, ...current]);
            if (todayTradeEntries.length + 1 >= maxTradesPerDay ||
                dailyLoss + tradeEntry.potentialLoss >= dailyLossLimit ||
                sessionLoss + tradeEntry.potentialLoss >= sessionLossLimit) {
                setTradingLocked(true);
            }
            setTradeMessage(`Demo/real trade submitted to Deriv. Contract ${tradeId} is being monitored.`);

            let contractSubscription: { unsubscribe: () => void } | undefined;
            const onContractUpdate = (message: any) => {
                const data = message?.data || message;
                const contract = data?.proposal_open_contract;
                if (!contract || String(contract.contract_id) !== tradeId) return;
                const isClosed = contract.is_sold === 1 || ['won', 'lost', 'sold', 'expired'].includes(contract.contract_status);
                if (!isClosed) return;
                const profit = Number(contract.profit) || 0;
                const nextStatus = profit < 0 ? 'lost' : 'won';
                setTradeJournal(current => current.map(entry => entry.id === tradeEntry.id
                    ? { ...entry, status: nextStatus, profit, closedAt: Date.now() }
                    : entry
                ));
                if (profit < 0) setCooldownUntil(Date.now() + cooldownSeconds * 1000);
                if (dailyLoss + Math.max(0, -profit) >= dailyLossLimit ||
                    sessionLoss + Math.max(0, -profit) >= sessionLossLimit) {
                    setTradingLocked(true);
                }
                setTradeMessage(`Contract ${tradeId} closed with ${nextStatus.toUpperCase()} (${profit.toFixed(2)} ${currency}).`);
                contractSubscription?.unsubscribe();
                contractSubscriptions.current = contractSubscriptions.current.filter(value => value !== contractSubscription);
            };
            contractSubscription = api_base.api.onMessage().subscribe(onContractUpdate);
            contractSubscriptions.current.push(contractSubscription);
            const monitorResponse = await chart_api.api.send({
                proposal_open_contract: 1,
                contract_id: Number(receipt.contract_id),
                subscribe: 1,
            });
            if (monitorResponse.error) {
                contractSubscription?.unsubscribe();
                contractSubscriptions.current = contractSubscriptions.current.filter(value => value !== contractSubscription);
                setTradeMessage(`Contract ${tradeId} was purchased, but outcome monitoring failed: ${monitorResponse.error.message || 'unknown Deriv error'}`);
            } else if (monitorResponse.proposal_open_contract) {
                onContractUpdate(monitorResponse);
            }
        } catch (caught) {
            setTradeMessage(caught instanceof Error ? caught.message : 'Unable to place the requested trade.');
        } finally {
            setTradeBusy(false);
        }
    };

    const stopAllTrading = () => {
        if (scanning) stopScan();
        setTradingMode('Signal only');
        setTradingLocked(true);
        setTradeMessage('STOP ALL is active: scanning stopped and new trades are blocked. Existing Deriv contracts are not automatically closed.');
    };

    const setPauseState = () => {
        const next = !paused;
        pausedRef.current = next;
        setPaused(next);
    };

    const stopScan = () => {
        stopRequested.current = true;
        pausedRef.current = false;
        setPaused(false);
        setScanMessage('Stopping scanner after current data requests finish…');
    };

    const scanMarkets = async () => {
        if (scanning) return;
        stopRequested.current = false;
        pausedRef.current = false;
        setPaused(false);
        const eligible = instruments;
        if (!eligible.length) {
            setScanMessage('No available volatility instruments were returned by Deriv.');
            return;
        }
        setScanning(true);
        setScanMessage('');
        setScanRows([]);
        setScanLiveTick(null);
        let round = 0;
        try {
            while (!stopRequested.current) {
                round += 1;
                let failedRequests = 0;
                let cursor = 0;
                const rows: any[] = [];
                const familiesToTest = contractFamily === 'All' ? 4 : 1;
                const testCount = eligible.length * familiesToTest;
                let foundWeakEvidence = false;
                setScanProgress({ done: 0, total: eligible.length, round });
                const worker = async () => {
                    while (cursor < eligible.length && !stopRequested.current) {
                        while (pausedRef.current && !stopRequested.current) {
                            await new Promise(resolve => setTimeout(resolve, 150));
                        }
                        if (stopRequested.current) break;
                        const instrument = eligible[cursor++];
                        const marketSymbol = instrument.symbol;
                        const marketRecord = symbols.find((item: any) =>
                            (item.underlying_symbol || item.symbol) === marketSymbol
                        );
                        try {
                            if (!chart_api.api) await chart_api.init();
                            const response = await chart_api.api.send({
                                ticks_history: marketSymbol,
                                style: 'ticks',
                                count: 500,
                                end: 'latest',
                                adjust_start_time: 1,
                            });
                            if (response.error) throw new Error(response.error.message || 'Market history request failed.');
                            const liveResponse = await chart_api.api.send({ ticks: marketSymbol });
                            if (liveResponse.error) throw new Error(liveResponse.error.message || 'Live tick request failed.');
                            const liveTick = parseFreshDerivTick(liveResponse.tick, marketRecord || instrument);
                            const { quote: liveQuote, digit: liveDigit, epoch: liveEpoch, decimalPlaces, formattedQuote } = liveTick;
                            setScanLiveTick({ symbol: marketSymbol, quote: liveQuote, digit: liveDigit, epoch: liveEpoch });
                            const marketTicks = (response.history?.prices || [])
                                .map((value: unknown) => Number(value))
                                .filter(Number.isFinite);
                            const digitTicks = marketTicks.map(value => value.toFixed(decimalPlaces));
                            if (marketTicks.length) {
                                marketTicks[marketTicks.length - 1] = liveQuote;
                                digitTicks[digitTicks.length - 1] = formattedQuote;
                            } else {
                                marketTicks.push(liveQuote);
                                digitTicks.push(formattedQuote);
                            }
                            setTicksBySymbol(current => storeInstrumentTicks(current, marketSymbol, marketTicks));
                            const candidates = rankInstrumentCandidates(
                                marketTicks,
                                digitTicks,
                                barrier,
                                predictionDigit,
                                testCount,
                                liveQuote,
                                decimalPlaces,
                                contractFamily
                            );

                            const best = candidates[0];
                            if (best) {
                                setModelStateBySymbol(current => ({
                                    ...current,
                                    [marketSymbol]: Object.fromEntries(candidates.map(candidate => [
                                        candidate.contract,
                                        {
                                            sampleSize: candidate.sampleSize,
                                            correct: candidate.correct,
                                            baselineCorrect: candidate.baselineCorrect,
                                            updatedAt: liveEpoch,
                                        },
                                    ])),
                                }));
                                rows.push({
                                    symbol: marketSymbol,
                                    name: instrument.displayName,
                                    contract: best.contract,
                                    assessment: best.assessment,
                                    evidence: best.evidence,
                                    modelAccuracy: best.modelAccuracy,
                                    baselineAccuracy: best.baselineAccuracy,
                                    adjustedPValue: best.adjustedPValue,
                                    entryPoint: best.entryPoint,
                                    sampleSize: best.sampleSize,
                                    sampleSeconds: best.sampleSize * (instrument.isOneSecond ? 1 : 2),
                                    tickRate: instrument.isOneSecond ? 'about 1 tick/second' : 'about 1 tick/2 seconds',
                                    sampledPrice: liveQuote,
                                    liveDigit,
                                    liveTickEpoch: liveEpoch,
                                });
                                if (best.evidence === 'Weak evidence') foundWeakEvidence = true;
                            }
                        } catch (caught) {
                            failedRequests += 1;
                            console.error(`AI scanner could not load tick history for ${marketSymbol}.`, caught);
                        } finally {
                            setScanProgress(previous => ({ ...previous, done: previous.done + 1 }));
                        }
                    }
                };
                await Promise.all(Array.from({ length: Math.min(3, eligible.length) }, () => worker()));
                setScanRows(rows.sort((a, b) =>
                    Number(b.evidence === 'Weak evidence') - Number(a.evidence === 'Weak evidence') ||
                    a.adjustedPValue - b.adjustedPValue
                ));
                if (foundWeakEvidence) {
                    setScanMessage('Weak evidence found after sequential evaluation and multiple-test correction. This is not a prediction guarantee or trade instruction.');
                    break;
                }
                if (failedRequests === eligible.length) {
                    setScanMessage('Scanning stopped because fresh live ticks or history could not be retrieved for any available instrument.');
                    break;
                }
                if (stopRequested.current) {
                    setScanMessage('Scan stopped. No qualifying market was found.');
                    break;
                }
                const delayMs = eligible.every(instrument => instrument.isOneSecond) ? 5000 : 10000;
                setScanMessage(`No reliable edge. No trade. The scanner will retest after ${delayMs / 1000} seconds.`);
                for (let wait = 0; wait < delayMs / 100 && !stopRequested.current; wait += 1) {
                    while (pausedRef.current && !stopRequested.current) {
                        await new Promise(resolve => setTimeout(resolve, 150));
                    }
                    await new Promise(resolve => setTimeout(resolve, 100));
                }
            }
        } finally {
            setScanning(false);
            setPaused(false);
            pausedRef.current = false;
            if (stopRequested.current) setScanMessage('Scan stopped. No reliable edge was found.');
        }
    };

    const spark = ticks.slice(-40).map((value, index, array) => {
        const min = Math.min(...array);
        const max = Math.max(...array);
        const height = max === min ? 20 : 45 - ((value - min) / (max - min)) * 40;
        return `${index * 7},${height}`;
    }).join(' ');

    const renderEvidenceCards = () => (
        <div className='mi-grid mi-grid--three'>
            <article className='mi-card'>
                <span className='mi-label'>EVEN / ODD</span>
                <strong className='mi-result'>{evenOdd.assessment}</strong>
                <p>{evenOdd.evidence}</p>
                <small>{(evenOdd.evenPercentage * 100).toFixed(1).replace(/\.0$/, '')}% even · {(evenOdd.oddPercentage * 100).toFixed(1).replace(/\.0$/, '')}% odd</small>
            </article>
            <article className='mi-card'>
                <span className='mi-label'>OVER / UNDER</span>
                <strong className='mi-result'>{overUnder.assessment}</strong>
                <p>{overUnder.evidence}</p>
                <small>Barrier {barrier} · {Math.round(overUnder.overProbability * 100)}% over</small>
            </article>
            <article className='mi-card'>
                <span className='mi-label'>RISE / FALL</span>
                <strong className='mi-result'>{riseFall.assessment}</strong>
                <p>{riseFall.evidence}</p>
                <small>{Math.round(riseFall.riseProbability * 100)}% rise · {riseFall.reversals} reversals</small>
            </article>
        </div>
    );

    const renderSection = () => {
        if (section === 'Market Scanner') {
            return (
                <section className='mi-card'>
                    <span className='mi-eyebrow'>SCANNING IS IN AI MODE</span>
                    <h2>Find qualifying volatility markets</h2>
                    <p>AI MODE scans available volatility indices until a market meets your selected historical threshold or you stop the scan.</p>
                    <button className='mi-primary' type='button' onClick={() => setSection('AI Mode')}>Open AI MODE</button>
                </section>
            );
        }
        if (section === 'AI Mode') {
            return (
                <section>
                    <div className='mi-section-head'>
                        <div><span className='mi-eyebrow'>AI MARKET SCANNER</span><h2>{section === 'AI Mode' ? 'Intelligent opportunity scan' : 'Available market scan'}</h2></div>
                        <div className='mi-scanner-actions'>
                            <button className='mi-primary' type='button' onClick={scanMarkets} disabled={scanning || !instruments.length}>{scanning ? 'Scanning…' : 'Start scanning'}</button>
                            {scanning && <button className='mi-secondary' type='button' onClick={setPauseState}>{paused ? 'Resume' : 'Pause'}</button>}
                            {scanning && <button className='mi-danger' type='button' onClick={stopScan}>Stop</button>}
                        </div>
                    </div>
                    {section === 'AI Mode' && (
                        <div className='mi-scanner-controls'>
                            <label>Contract family
                                <select value={contractFamily} disabled={scanning} onChange={event => setContractFamily(event.target.value as typeof contractFamily)}>
                                    <option>All</option>
                                    <option>Even / Odd</option>
                                    <option>Over / Under</option>
                                    <option>Rise / Fall</option>
                                    <option>Matches / Differs</option>
                                </select>
                            </label>
                            {(contractFamily === 'All' || contractFamily === 'Over / Under') && (
                                <label>Under / Over barrier
                                    <select value={barrier} disabled={scanning} onChange={event => setBarrier(Number(event.target.value))}>
                                        {Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}
                                    </select>
                                </label>
                            )}
                            {(contractFamily === 'All' || contractFamily === 'Matches / Differs') && (
                                <label>Matches / Differs digit
                                    <select value={predictionDigit} disabled={scanning} onChange={event => setPredictionDigit(Number(event.target.value))}>
                                        {Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}
                                    </select>
                                </label>
                            )}
                        </div>
                    )}
                    {scanning && <div className='mi-progress'><span style={{ width: `${scanProgress.total ? scanProgress.done / scanProgress.total * 100 : 0}%` }} /></div>}
                    {scanning && <p className='mi-muted'>{paused ? 'Scan paused. ' : ''}Pass {scanProgress.round}: checked {scanProgress.done} of {scanProgress.total} volatility indices.</p>}
                    {scanning && scanLiveTick && (
                        <p className='mi-live-tick' aria-live='polite'>
                            Latest live Deriv tick: {scanLiveTick.symbol} · {scanLiveTick.quote.toLocaleString(undefined, { maximumFractionDigits: 10 })} · digit {scanLiveTick.digit} · {new Date(scanLiveTick.epoch * 1000).toLocaleTimeString()}
                        </p>
                    )}
                    {scanMessage && <p className='mi-muted' aria-live='polite'>{scanMessage}</p>}
                    {Object.keys(selectedInstrumentModelState).length > 0 && (
                        <p className='mi-muted'>Cached online-model state for {instrumentSymbol}: {Object.keys(selectedInstrumentModelState).length} tested contract families.</p>
                    )}
                    <p className='mi-muted'>This scanner checks every currently available volatility instrument. The shared Instrument selector controls analysis, trading, and journal context; scan results can be selected to switch the shared instrument.</p>
                    <div className='mi-table-wrap'>
                        <table className='mi-table'>
                    <thead><tr><th>Instrument</th><th>Contract</th><th>Candidate / entry</th><th>Model vs baseline</th><th>Evidence</th><th>Sample / tick rate</th></tr></thead>
                            <tbody>{scanRows.map(row => (
                        <tr key={row.symbol} onClick={() => setInstrumentSymbol(row.symbol)} className='mi-clickable-row'>
                                    <td><strong>{row.name}</strong><small>{row.symbol}</small></td>
                                    <td>{row.contract}</td>
                                    <td><span className='mi-pill'>{row.entryPoint}</span></td>
                            <td><strong>{(row.modelAccuracy * 100).toFixed(1)}%</strong><small>Simple guess {(row.baselineAccuracy * 100).toFixed(1)}%</small></td>
                            <td>{row.evidence}<small>Adjusted p: {row.adjustedPValue.toExponential(2)}</small></td>
                            <td>{row.sampleSize} ticks · ~{row.sampleSeconds}s<small>{row.tickRate}; live: {Number(row.sampledPrice).toLocaleString(undefined, { maximumFractionDigits: 6 })} · digit {row.liveDigit} · {new Date(row.liveTickEpoch * 1000).toLocaleTimeString()}</small></td>
                                </tr>
                            ))}</tbody>
                        </table>
                        {!scanRows.length && !scanning && <p className='mi-empty'>No reliable edge. No trade is a normal result.</p>}
                    </div>
                    <p className='mi-warning'>Model evaluations predict each sample before learning it and compare with a simple-guess baseline. Evidence is adjusted across instruments and contract families. Historical data is not predictive certainty or a trade instruction.</p>
                </section>
            );
        }
        if (section === 'Risk Analysis') {
            const bankroll = Number(stake) / (Number(riskPercent) / 100 || 1);
            return (
                <section className='mi-card mi-risk'>
                    <div className='mi-section-head'><div><span className='mi-eyebrow'>RISK ENGINE</span><h2>Position and exposure</h2></div></div>
                    <label>Stake<input type='number' min='0.1' value={stake} onChange={event => setStake(Number(event.target.value))} /></label>
                    <label>Percentage risk<input type='number' min='0.1' max='100' value={riskPercent} onChange={event => setRiskPercent(Number(event.target.value))} /></label>
                    <div className='mi-risk-total'><span>Implied bankroll reference</span><strong>{bankroll.toFixed(2)}</strong></div>
                    <p className='mi-warning'>No Martingale or stake-doubling recovery model is provided. This tool does not calculate a guaranteed safe position size.</p>
                </section>
            );
        }
        if (section === 'Backtesting') {
            const winCount = ticks.slice(1).filter((value, index) => value > ticks[index]).length;
            const wins = ticks.length > 1 ? winCount / (ticks.length - 1) : 0;
            return (
                <section>
                    <div className='mi-section-head'><div><span className='mi-eyebrow'>HISTORICAL RESEARCH</span><h2>Simple rise/fall replay</h2></div></div>
                    <div className='mi-grid mi-grid--three'>
                        <article className='mi-card'><span>Observed rise rate</span><strong>{(wins * 100).toFixed(1)}%</strong></article>
                        <article className='mi-card'><span>Replay trades</span><strong>{Math.max(0, ticks.length - 1)}</strong></article>
                        <article className='mi-card'><span>Maximum sample</span><strong>{ticks.length}</strong></article>
                    </div>
                    <p className='mi-warning'>This is a descriptive in-sample replay, not an out-of-sample backtest or measured profitability.</p>
                </section>
            );
        }
        if (section === 'Signal History') {
            return (
                <section>
                    <div className='mi-section-head'><div><span className='mi-eyebrow'>LOCAL RECORD</span><h2>Signal history</h2></div><button className='mi-primary' type='button' onClick={saveSignal}>Save current assessment</button></div>
                    <div className='mi-table-wrap'><table className='mi-table'><thead><tr><th>Time</th><th>Market</th><th>Even/Odd</th><th>Over/Under</th><th>Rise/Fall</th></tr></thead><tbody>
                        {signalHistory.map(record => <tr key={record.id}><td>{new Date(record.time).toLocaleString()}</td><td>{record.market}</td><td>{record.evenOdd}</td><td>{record.overUnder}</td><td>{record.riseFall}</td></tr>)}
                    </tbody></table>{!signalHistory.length && <p className='mi-empty'>No assessments saved yet.</p>}</div>
                </section>
            );
        }
        if (section === 'Journal') {
            const journalEntries = [...tradeJournal, ...signalHistory].sort((left, right) =>
                String(right.time || '').localeCompare(String(left.time || ''))
            );
            return (
                <section>
                    <div className='mi-section-head'>
                        <div><span className='mi-eyebrow'>INSTRUMENT JOURNAL</span><h2>Trade and signal records</h2></div>
                        <button className='mi-primary' type='button' onClick={exportJournalCsv} disabled={!journalEntries.length}>Export CSV</button>
                    </div>
                    <div className='mi-table-wrap'>
                        <table className='mi-table'>
                            <thead><tr><th>Time</th><th>Instrument</th><th>Type</th><th>Contract</th><th>Stake / payout</th><th>Status / result</th></tr></thead>
                            <tbody>{journalEntries.map((entry, index) => {
                                const instrument = entry.instrument || {};
                                const symbolValue = entry.instrumentSymbol || instrument.symbol || entry.symbol || '—';
                                const nameValue = entry.instrumentDisplayName || instrument.displayName || entry.market || 'Unknown instrument';
                                return (
                                    <tr key={entry.id || `${symbolValue}-${index}`}>
                                        <td>{entry.time ? new Date(entry.time).toLocaleString() : '—'}</td>
                                        <td><strong>{nameValue}</strong><small>{symbolValue}</small></td>
                                        <td>{entry.mode || 'Signal'}</td>
                                        <td>{entry.contractType || entry.evenOdd || entry.overUnder || entry.riseFall || 'Assessment'}</td>
                                        <td>{entry.stake ?? '—'} / {entry.payout ?? '—'}</td>
                                        <td>{entry.status || 'Saved'}{Number.isFinite(Number(entry.profit)) ? <small>{Number(entry.profit).toFixed(2)} {entry.currency || ''}</small> : null}</td>
                                    </tr>
                                );
                            })}</tbody>
                        </table>
                        {!journalEntries.length && <p className='mi-empty'>No journal entries yet.</p>}
                    </div>
                    <p className='mi-warning'>CSV exports contain journal data only, including instrument symbol and display name. No account tokens or credentials are exported.</p>
                </section>
            );
        }
        if (section === 'Trading') {
            const accountLabel = !isAuthorized ? 'Not connected' : activeAccountIsDemo ? 'Demo account' : 'Real account';
            const canSubmit = !tradingBlockReason && !proposalLoading && !contractLoading && !tradeBusy;
            return (
                <section className='mi-trading-panel'>
                    <div className='mi-section-head'>
                        <div><span className='mi-eyebrow'>VOLATILITY OPTIONS</span><h2>{selectedInstrument?.displayName || 'Select an instrument'}</h2></div>
                        <button className='mi-danger' type='button' onClick={stopAllTrading}>STOP ALL</button>
                    </div>
                    <p className='mi-muted'>Instrument: <strong>{instrumentSymbol || '—'}</strong> · Account: {accountLabel} · Trade mode defaults to Signal only.</p>
                    {contractError && <p className='mi-error' role='alert'>{contractError}</p>}
                    {contractLoading && <p className='mi-muted'>Checking Deriv contract availability…</p>}
                    <div className='mi-trading-controls'>
                        <label>Contract type
                            <select value={contractType} onChange={event => setContractType(event.target.value as SupportedContractType)}>
                                {contractOptions.map(option => (
                                    <option key={option.contractType} value={option.contractType} disabled={!option.enabled}>
                                        {option.label}{option.enabled ? '' : ' — unavailable'}
                                    </option>
                                ))}
                            </select>
                        </label>
                        <label>Duration (ticks)
                            <select value={duration} disabled={!selectedContractOption?.enabled} onChange={event => setDuration(Number(event.target.value))}>
                                {(selectedContractOption?.durations || []).map(value => <option key={value} value={value}>{value} tick(s)</option>)}
                                {!selectedContractOption?.durations.length && <option value={duration}>No tick duration available</option>}
                            </select>
                        </label>
                        {!!selectedContractOption?.barriers.length && (
                            <label>Barrier / digit
                                <select value={barrier} onChange={event => setBarrier(Number(event.target.value))}>
                                    {selectedContractOption.barriers.map(value => <option key={value} value={value}>{value}</option>)}
                                </select>
                            </label>
                        )}
                        <label>Fixed stake ({currency || 'account currency'})
                            <input type='number' min='0.01' step='0.01' value={stake} onChange={event => setStake(Number(event.target.value))} />
                        </label>
                        <label>Trading mode
                            <select value={tradingMode} onChange={event => setTradingMode(event.target.value as TradingMode)}>
                                <option>Signal only</option>
                                <option>Paper trading</option>
                                <option>Assisted</option>
                            </select>
                        </label>
                        {tradingMode === 'Assisted' && (
                            <label>Target account
                                <select value={accountEnvironment} onChange={event => { setAccountEnvironment(event.target.value as 'Demo' | 'Real'); setRealConfirmation(''); }}>
                                    <option>Demo</option>
                                    <option>Real</option>
                                </select>
                            </label>
                        )}
                        {tradingMode === 'Assisted' && accountEnvironment === 'Real' && (
                            <label>Type TRADE REAL to confirm
                                <input value={realConfirmation} onChange={event => setRealConfirmation(event.target.value)} autoComplete='off' />
                            </label>
                        )}
                    </div>
                    <div className='mi-grid mi-grid--three'>
                        <article className='mi-card'><span>Exact payout</span><strong>{proposalQuote ? `${proposalQuote.payout.toFixed(2)} ${currency}` : '—'}</strong></article>
                        <article className='mi-card'><span>Break-even win rate</span><strong>{proposalQuote ? `${(proposalQuote.breakEvenRate * 100).toFixed(2)}%` : '—'}</strong><small>Stake ÷ quoted payout</small></article>
                        <article className='mi-card'><span>Potential loss</span><strong>{proposalQuote ? `${proposalQuote.potentialLoss.toFixed(2)} ${currency}` : '—'}</strong></article>
                    </div>
                    {proposalLoading && <p className='mi-muted'>Refreshing proposal quote…</p>}
                    {proposalQuote && <p className='mi-muted'>{proposalQuote.longcode} · Quote at {new Date(proposalQuote.quotedAt).toLocaleTimeString()}</p>}
                    {proposalError && <p className='mi-error' role='alert'>{proposalError}</p>}
                    <div className='mi-trading-actions'>
                        <button className='mi-primary' type='button' onClick={placeTrade} disabled={!canSubmit}>
                            {tradeBusy ? 'Submitting…' : tradingMode === 'Paper trading' ? 'Confirm paper trade' : tradingMode === 'Assisted' ? 'Confirm and Buy' : 'Signal only'}
                        </button>
                        <span className='mi-muted'>{tradingBlockReason}</span>
                    </div>
                    {tradeMessage && <p className='mi-muted' aria-live='polite'>{tradeMessage}</p>}
                    <div className='mi-trading-limits'>
                        <label>Maximum stake<input type='number' min='0.01' step='0.01' value={maxStake} onChange={event => setMaxStake(Number(event.target.value))} /></label>
                        <label>Maximum trades / day<input type='number' min='1' step='1' value={maxTradesPerDay} onChange={event => setMaxTradesPerDay(Number(event.target.value))} /></label>
                        <label>Session loss limit<input type='number' min='0.01' step='0.01' value={sessionLossLimit} onChange={event => setSessionLossLimit(Number(event.target.value))} /></label>
                        <label>Daily loss limit<input type='number' min='0.01' step='0.01' value={dailyLossLimit} onChange={event => setDailyLossLimit(Number(event.target.value))} /></label>
                        <label>Loss cooldown (seconds)<input type='number' min='0' step='1' value={cooldownSeconds} onChange={event => setCooldownSeconds(Number(event.target.value))} /></label>
                    </div>
                    <div className='mi-risk-total'><span>Today's trades / daily loss · session loss</span><strong>{todayTradeEntries.length} / {dailyLoss.toFixed(2)} · {sessionLoss.toFixed(2)}</strong></div>
                    {tradingLocked && <p className='mi-error' role='alert'>Auto-lock active. New trades are blocked until manual restart and all limits are within bounds.</p>}
                    <button className='mi-secondary' type='button' onClick={() => { setTradingLocked(false); setTradeMessage('Manual restart selected. Daily and session limits still apply.'); }}>Manual restart</button>
                    <p className='mi-warning'>Fixed stake only; no Martingale. Assisted trades are sent only after this per-trade confirmation. Real orders require an active real account and the exact typed confirmation. STOP ALL blocks new trades and stops scanning; it does not automatically close existing contracts.</p>
                </section>
            );
        }
        if (section === 'Market Intelligence') {
            return (
                <section>
                    <div className='mi-section-head'>
                        <div><span className='mi-eyebrow'>PER-INSTRUMENT STATISTICS</span><h2>{selectedInstrument?.displayName || 'Instrument analysis'}</h2></div>
                        <span className='mi-pill'>{ticks.length} ticks</span>
                    </div>
                    <div className='mi-grid mi-grid--three'>
                        <article className='mi-card'>
                            <span>Latest digit streak</span>
                            <strong>{digitPatterns.latestStreak.length} × {digitPatterns.latestStreak.digit ?? '—'}</strong>
                            <small>Consecutive latest digit observations</small>
                        </article>
                        <article className='mi-card'>
                            <span>Recent window</span>
                            <strong>{digitPatterns.recentWindow.sampleSize} ticks</strong>
                            <small>Compared with the preceding {digitPatterns.previousWindow.sampleSize}-tick window</small>
                        </article>
                        <article className='mi-card'>
                            <span>Quote precision</span>
                            <strong>{selectedInstrument?.pipSize ?? '—'}</strong>
                            <small>Deriv pip_size from active_symbols</small>
                        </article>
                    </div>
                    <div className='mi-table-wrap'>
                        <table className='mi-table'>
                            <thead><tr><th>Digit</th><th>Recent share</th><th>Previous share</th><th>Ticks since</th></tr></thead>
                            <tbody>{distribution.percentages.map((percentage, digit) => (
                                <tr key={digit}>
                                    <td>{digit}</td>
                                    <td>{(digitPatterns.recentWindow.percentages[digit] * 100).toFixed(1)}%</td>
                                    <td>{(digitPatterns.previousWindow.percentages[digit] * 100).toFixed(1)}%</td>
                                    <td>{digitPatterns.ticksSinceDigit[digit] ?? 'Not observed'}</td>
                                </tr>
                            ))}</tbody>
                        </table>
                    </div>
                    <details className='mi-card mi-transition-details'>
                        <summary>Transition matrix (previous digit → next digit)</summary>
                        <div className='mi-table-wrap'>
                            <table className='mi-table mi-transition-table'>
                                <thead><tr><th>From / to</th>{Array.from({ length: 10 }, (_, digit) => <th key={digit}>{digit}</th>)}</tr></thead>
                                <tbody>{digitPatterns.transitionMatrix.map((row, fromDigit) => (
                                    <tr key={fromDigit}><th>{fromDigit}</th>{row.map((count, toDigit) => <td key={toDigit}>{count}</td>)}</tr>
                                ))}</tbody>
                            </table>
                        </div>
                    </details>
                    <p className='mi-warning'>Confidence intervals and frequencies describe this instrument’s observed history only; they do not establish future outcomes.</p>
                </section>
            );
        }
        if (section === 'Settings') {
            return (
                <section className='mi-card'>
                    <span className='mi-eyebrow'>CONFIGURATION</span><h2>Analysis settings</h2>
                    <label>Over / Under barrier<select value={barrier} onChange={event => setBarrier(Number(event.target.value))}>{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>
                    <label>Matches / Differs digit<select value={predictionDigit} onChange={event => setPredictionDigit(Number(event.target.value))}>{Array.from({ length: 10 }, (_, digit) => <option key={digit} value={digit}>{digit}</option>)}</select></label>
                </section>
            );
        }

        const detail = section === 'Even / Odd'
            ? <div className='mi-grid mi-grid--three'><article className='mi-card'><span>Even</span><strong>{(evenOdd.evenPercentage * 100).toFixed(1)}%</strong><small>{evenOdd.evenCount} samples</small></article><article className='mi-card'><span>Odd</span><strong>{(evenOdd.oddPercentage * 100).toFixed(1)}%</strong><small>{evenOdd.oddCount} samples</small></article><article className='mi-card'><span>95% even interval</span><strong>{(evenOdd.evenInterval.low * 100).toFixed(1)}–{(evenOdd.evenInterval.high * 100).toFixed(1)}%</strong></article></div>
            : section === 'Over / Under'
                ? <div className='mi-grid mi-grid--three'><article className='mi-card'><span>Barrier</span><strong>{barrier}</strong><small>Over uses digits greater than the barrier</small></article><article className='mi-card'><span>Over probability</span><strong>{(overUnder.overProbability * 100).toFixed(1)}%</strong></article><article className='mi-card'><span>Under probability</span><strong>{(overUnder.underProbability * 100).toFixed(1)}%</strong></article></div>
                : section === 'Rise / Fall'
                    ? <div className='mi-grid mi-grid--three'><article className='mi-card'><span>Rise</span><strong>{(riseFall.riseProbability * 100).toFixed(1)}%</strong></article><article className='mi-card'><span>Fall</span><strong>{(riseFall.fallProbability * 100).toFixed(1)}%</strong></article><article className='mi-card'><span>Longest streak</span><strong>{Math.max(riseFall.consecutiveRise, riseFall.consecutiveFall)}</strong></article></div>
                    : section === 'Matches / Differs'
                        ? <div className='mi-grid mi-grid--three'><article className='mi-card'><span>Prediction digit</span><strong>{predictionDigit}</strong></article><article className='mi-card'><span>Matches</span><strong>{(matchesDiffers.matchProbability * 100).toFixed(1)}%</strong></article><article className='mi-card'><span>Differs</span><strong>{(matchesDiffers.differProbability * 100).toFixed(1)}%</strong></article></div>
                        : <></>;
        return (
            <section>
                <div className='mi-section-head'><div><span className='mi-eyebrow'>CONTRACT ANALYSIS</span><h2>{section}</h2></div><span className='mi-pill'>{evenOdd.assessment}</span></div>
                {detail}
                <article className='mi-card mi-digit-card'><span className='mi-label'>10-digit distribution</span><div className='mi-bars'>{distribution.percentages.map((percentage, digit) => <div key={digit}><span>{digit}</span><i style={{ height: `${Math.max(8, percentage * 280)}px` }} /><small>{(percentage * 100).toFixed(1)}%</small></div>)}</div></article>
            </section>
        );
    };

    return (
        <div className='market-intelligence'>
            <aside className='mi-sidebar'>
                <div className='mi-brand'><span>DX</span><div><strong>Deriv Intelligence</strong><small>Market Analysis</small></div></div>
                <nav>{navItems.map(item => (
                    <button
                        key={item}
                        type='button'
                        className={`${section === item ? 'active' : ''}${item === 'AI Mode' ? ' mi-ai-nav' : ''}`}
                        onClick={() => {
                            if (item !== 'AI Mode' && scanning) stopScan();
                            setSection(item);
                        }}
                        title={item === 'AI Mode' ? 'Open AI Market Scanner' : item}
                    >
                        {item === 'AI Mode' ? <AiScanIcon /> : null}
                        <span>{item}</span>
                    </button>
                ))}</nav>
            </aside>
            <main className='mi-main'>
                <header className='mi-topbar'>
                    <div><span className={`mi-live-dot${liveConnected ? '' : ' mi-live-dot--offline'}`} />
                        {error || liveTickError
                            ? 'Live data unavailable'
                            : liveConnected
                                ? 'Deriv live tick stream'
                                : loading
                                    ? 'Synchronising market data'
                                    : 'Connecting to Deriv'}
                    </div>
                    <div className='mi-topbar-actions'>
                        <button
                            type='button'
                            className='mi-ai-mode-button'
                            onClick={() => setSection('AI Mode')}
                            aria-label='Open AI Mode market scanner'
                        >
                            <AiScanIcon />
                            <span>AI MODE</span>
                        </button>
                        <label className='mi-market-select mi-market-select--desktop'>Instrument<select value={instrumentSymbol} disabled={!instruments.length} onChange={event => setInstrumentSymbol(event.target.value)}>
                            {!instruments.length && <option value=''>No volatility instruments available</option>}
                            {instruments.map(instrument => <option key={instrument.symbol} value={instrument.symbol}>{instrument.displayName} · {instrument.symbol}</option>)}
                        </select></label>
                        <button className='mi-mobile-instrument-button' type='button' onClick={() => setMobileInstrumentPickerOpen(true)}>
                            {selectedInstrument?.displayName || 'Select instrument'}
                        </button>
                    </div>
                </header>
                <div className='mi-toolbar'>
                    {instrumentSymbol && <button type='button' className='mi-favourite' onClick={() => toggleFavourite(instrumentSymbol)}>{favourites.includes(instrumentSymbol) ? '★ Favourite' : '☆ Favourite'}</button>}
                    <span className='mi-muted'>{selectedInstrument?.symbol || 'Loading instrument'} · {selectedInstrument?.isOneSecond ? 'about 1 tick/second' : 'about 1 tick/2 seconds'}</span>
                </div>
                {error && <p className='mi-error' role='alert'>{error}</p>}
                {section === 'Dashboard' ? (
                    <>
                        <section className='mi-overview'>
                            <div>
                                <span className='mi-eyebrow'>LIVE MARKET</span>
                                <h1>{selectedInstrument?.displayName || displayName(selectedSymbol)}</h1>
                                <strong>{latest !== undefined ? latest.toLocaleString(undefined, { maximumFractionDigits: 10 }) : '—'}</strong>
                                <p aria-live='polite'>Latest live digit: <b>{latestDigit ?? '—'}</b></p>
                                <small>{activeLiveTickFresh ? `Deriv tick at ${new Date(activeLiveTick.epoch * 1000).toLocaleTimeString()}` : liveTickError || 'Waiting for the next Deriv tick'}</small>
                            </div>
                            <div className='mi-chart'><svg viewBox='0 0 280 50' preserveAspectRatio='none'><polyline points={spark} fill='none' stroke='#4ea1ff' strokeWidth='2' /></svg></div>
                        </section>
                        {renderEvidenceCards()}
                        <div className='mi-grid mi-grid--two'>
                            <article className='mi-card'><span className='mi-label'>MARKET CONDITION</span><strong>{volatilityLabel}</strong><small>Historical tick volatility: {(volatility * 100).toFixed(3)}%</small></article>
                            <article className='mi-card'><span className='mi-label'>DATA QUALITY</span><strong>{ticks.length >= 500 ? 'HIGH SAMPLE COVERAGE' : ticks.length >= 100 ? 'MODERATE COVERAGE' : 'INSUFFICIENT DATA'}</strong><small>{ticks.length} valid ticks analysed</small></article>
                        </div>
                    </>
                ) : renderSection()}
            </main>
            {mobileInstrumentPickerOpen && (
                <div className='mi-instrument-sheet-backdrop' onClick={() => setMobileInstrumentPickerOpen(false)}>
                    <section
                        className='mi-instrument-sheet'
                        role='dialog'
                        aria-modal='true'
                        aria-label='Select instrument'
                        onClick={event => event.stopPropagation()}
                    >
                        <div className='mi-instrument-sheet__heading'>
                            <strong>Select instrument</strong>
                            <button type='button' onClick={() => setMobileInstrumentPickerOpen(false)} aria-label='Close instrument selector'>Close</button>
                        </div>
                        {instruments.map((instrument: Instrument) => (
                            <button
                                type='button'
                                key={instrument.symbol}
                                className={instrument.symbol === instrumentSymbol ? 'active' : ''}
                                onClick={() => {
                                    setInstrumentSymbol(instrument.symbol);
                                    setMobileInstrumentPickerOpen(false);
                                }}
                            >
                                <span>{instrument.displayName}</span>
                                <small>{instrument.symbol} · {instrument.isOneSecond ? '1s' : 'standard'}</small>
                            </button>
                        ))}
                    </section>
                </div>
            )}
        </div>
    );
};

export default MarketIntelligence;
