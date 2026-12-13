export interface Instrument {
    symbol: string;
    displayName: string;
    family: 'volatility';
    isOneSecond: boolean;
    pipSize: number;
    available: boolean;
}

export interface ActiveSymbolRecord {
    symbol?: unknown;
    underlying_symbol?: unknown;
    display_name?: unknown;
    underlying_symbol_name?: unknown;
    name?: unknown;
    market?: unknown;
    submarket?: unknown;
    pip_size?: unknown;
    exchange_is_open?: unknown;
    is_trading_suspended?: unknown;
}

export type TickHistoryBySymbol = Record<string, number[]>;

const INSTRUMENT_SYMBOL_KEY = 'analysis-instrument-symbol';
const LEGACY_INSTRUMENT_KEYS = ['analysis-volatility-symbol', 'volatilitySymbol', 'volatility'];

const getSymbol = (record: ActiveSymbolRecord) =>
    String(record.underlying_symbol || record.symbol || '');

const isVolatilitySymbol = (symbol: string) => /^(?:R_\d+|1HZ\d+V?)$/i.test(symbol);

const fallbackDisplayName = (symbol: string) => {
    const match = symbol.match(/^(?:R_|1HZ)(\d+)V?$/i);
    if (!match) return symbol;
    const isOneSecond = /^1HZ/i.test(symbol);
    return `Volatility ${match[1]}${isOneSecond ? ' (1s)' : ''} Index`;
};

const isUnavailableFlag = (value: unknown) => value === false || value === 0 || value === '0';
const isEnabledFlag = (value: unknown) => value === true || value === 1 || value === '1';

export const buildInstruments = (activeSymbols: ActiveSymbolRecord[]): Instrument[] =>
    activeSymbols
        .map(record => {
            const symbol = getSymbol(record);
            if (!symbol || !isVolatilitySymbol(symbol)) return null;

            const rawName = record.underlying_symbol_name || record.display_name || record.name;
            const displayName = typeof rawName === 'string' && rawName !== symbol
                ? rawName
                : fallbackDisplayName(symbol);
            const pipSize = Number(record.pip_size);
            return {
                symbol,
                displayName,
                family: 'volatility' as const,
                isOneSecond: /^1HZ/i.test(symbol),
                pipSize: Number.isFinite(pipSize) ? pipSize : 0,
                available: !isEnabledFlag(record.is_trading_suspended) &&
                    !isUnavailableFlag(record.exchange_is_open),
            };
        })
        .filter((instrument): instrument is Instrument => instrument !== null)
        .filter(instrument => instrument.available)
        .sort((left, right) => {
            const leftNumber = Number(left.symbol.match(/(?:R_|1HZ)(\d+)/i)?.[1] || 0);
            const rightNumber = Number(right.symbol.match(/(?:R_|1HZ)(\d+)/i)?.[1] || 0);
            return leftNumber - rightNumber || left.symbol.localeCompare(right.symbol);
        });

export const readInstrumentSelection = (
    storage: Pick<Storage, 'getItem' | 'setItem'>,
    instruments: Instrument[]
) => {
    const availableSymbols = new Set(instruments.map(instrument => instrument.symbol));
    const current = storage.getItem(INSTRUMENT_SYMBOL_KEY);
    if (current && availableSymbols.has(current)) return current;

    let legacySelection = LEGACY_INSTRUMENT_KEYS
        .map(key => storage.getItem(key))
        .find((value): value is string => !!value && availableSymbols.has(value));

    for (const key of ['analysis-settings', 'volatility-settings']) {
        if (legacySelection) break;
        const saved = storage.getItem(key);
        if (!saved) continue;
        try {
            const settings = JSON.parse(saved);
            const candidate = settings.instrumentSymbol || settings.volatilitySymbol || settings.volatility;
            if (typeof candidate === 'string' && availableSymbols.has(candidate)) legacySelection = candidate;
        } catch {
            // Invalid legacy settings are left untouched and ignored.
        }
    }

    const selection = legacySelection || instruments[0]?.symbol || '';
    if (selection) storage.setItem(INSTRUMENT_SYMBOL_KEY, selection);
    return selection;
};

export const migrateJournalEntries = (value: unknown): Array<Record<string, unknown>> => {
    if (!Array.isArray(value)) return [];
    return value.filter(entry => !!entry && typeof entry === 'object').map(entry => {
        const record = entry as Record<string, unknown>;
        const legacyInstrument = record.volatility && typeof record.volatility === 'object'
            ? record.volatility as Record<string, unknown>
            : {};
        const currentInstrument = record.instrument && typeof record.instrument === 'object'
            ? record.instrument as Record<string, unknown>
            : {};
        const legacyInstrumentSymbol = typeof record.volatility === 'string' ? record.volatility : '';
        const symbol = String(
            currentInstrument.symbol ||
            record.instrumentSymbol ||
            record.symbol ||
            legacyInstrumentSymbol ||
            legacyInstrument.symbol ||
            record.volatilitySymbol ||
            ''
        );
        const displayName = String(
            currentInstrument.displayName ||
            currentInstrument.display_name ||
            record.instrumentDisplayName ||
            record.market ||
            legacyInstrument.displayName ||
            legacyInstrument.display_name ||
            (symbol ? fallbackDisplayName(symbol) : 'Unknown instrument')
        );
        return {
            ...record,
            instrument: { ...legacyInstrument, ...currentInstrument, symbol, displayName },
            instrumentSymbol: symbol,
            instrumentDisplayName: displayName,
        };
    });
};

export const storeInstrumentTicks = (
    current: TickHistoryBySymbol,
    symbol: string,
    ticks: number[]
): TickHistoryBySymbol => ({ ...current, [symbol]: ticks });

export const updateBotXmlInstrument = (xml: Element, selectedSymbol: string) => {
    if (!selectedSymbol) return xml;
    const marketBlock = xml.querySelector('block[type="trade_definition_market"], shadow[type="trade_definition_market"]');
    const symbolField = marketBlock?.querySelector('field[name="SYMBOL_LIST"]');
    if (symbolField) symbolField.textContent = selectedSymbol;
    return xml;
};
