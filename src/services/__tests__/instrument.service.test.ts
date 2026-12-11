import {
    buildInstruments,
    migrateJournalEntries,
    readInstrumentSelection,
    storeInstrumentTicks,
    updateBotXmlInstrument,
} from '../instrument.service';

describe('instrument service', () => {
    it('builds available volatility instruments only from active_symbols', () => {
        const instruments = buildInstruments([
            {
                underlying_symbol: 'R_50',
                underlying_symbol_name: 'Volatility 50 Index',
                market: 'synthetic_index',
                pip_size: 2,
                exchange_is_open: 1,
                is_trading_suspended: 0,
            },
            {
                underlying_symbol: '1HZ250V',
                market: 'synthetic_index',
                pip_size: 2,
                exchange_is_open: 1,
                is_trading_suspended: 0,
            },
            { underlying_symbol: 'frxEURUSD', market: 'forex', exchange_is_open: 1, is_trading_suspended: 0 },
            { underlying_symbol: 'R_75', market: 'synthetic_index', exchange_is_open: 0, is_trading_suspended: 0 },
        ]);

        expect(instruments.map(instrument => instrument.symbol)).toEqual(['R_50', '1HZ250V']);
        expect(instruments[0]).toMatchObject({
            family: 'volatility',
            displayName: 'Volatility 50 Index',
            isOneSecond: false,
            pipSize: 2,
            available: true,
        });
        expect(instruments[1]).toMatchObject({
            displayName: 'Volatility 250 (1s) Index',
            isOneSecond: true,
        });
    });

    it('migrates the last legacy volatility selection without deleting the old setting', () => {
        const values = new Map<string, string>([['analysis-volatility-symbol', '1HZ50V']]);
        const storage = {
            getItem: (key: string) => values.get(key) || null,
            setItem: (key: string, value: string) => values.set(key, value),
        };
        const instruments = buildInstruments([
            { symbol: '1HZ50V', market: 'synthetic_index', exchange_is_open: 1, is_trading_suspended: 0 },
        ]);

        expect(readInstrumentSelection(storage, instruments)).toBe('1HZ50V');
        expect(values.get('analysis-instrument-symbol')).toBe('1HZ50V');
        expect(values.get('analysis-volatility-symbol')).toBe('1HZ50V');
    });

    it('migrates legacy journal data to instrument metadata while retaining original fields', () => {
        const migrated = migrateJournalEntries([
            { id: 1, volatility: { symbol: 'R_50', display_name: 'Volatility 50 Index' }, result: 'WIN' },
            { id: 2, volatility: '1HZ50V', result: 'LOSS' },
        ]);

        expect(migrated[0]).toMatchObject({
            id: 1,
            result: 'WIN',
            instrument: { symbol: 'R_50', displayName: 'Volatility 50 Index' },
            instrumentSymbol: 'R_50',
            instrumentDisplayName: 'Volatility 50 Index',
        });
        expect(migrated[1]).toMatchObject({
            id: 2,
            result: 'LOSS',
            instrument: { symbol: '1HZ50V', displayName: 'Volatility 50 (1s) Index' },
            instrumentSymbol: '1HZ50V',
        });
    });

    it('keeps tick history isolated by symbol', () => {
        const initial = { R_50: [1, 2] };
        const next = storeInstrumentTicks(initial, '1HZ50V', [9, 8]);

        expect(next.R_50).toEqual([1, 2]);
        expect(next['1HZ50V']).toEqual([9, 8]);
        expect(initial['1HZ50V']).toBeUndefined();
    });

    it('exports the selected builder symbol in a bot market block', () => {
        const xml = new DOMParser().parseFromString(
            '<xml><block type="trade_definition_market"><field name="SYMBOL_LIST">R_10</field></block></xml>',
            'application/xml'
        ).documentElement;

        updateBotXmlInstrument(xml, '1HZ50V');

        expect(xml.querySelector('field[name="SYMBOL_LIST"]')?.textContent).toBe('1HZ50V');
    });
});
