import {
    buildContractOptions,
    buildProposalRequest,
    evaluateTickContractOutcome,
    parseProposalQuote,
} from '../deriv-options.service';

describe('Deriv options service', () => {
    it('enables only contract types, tick durations, and barriers reported by contracts_for', () => {
        const options = buildContractOptions([
            {
                contract_type: 'DIGITOVER',
                expiry_type: 'tick',
                min_contract_duration: '1',
                max_contract_duration: '3',
                last_digit_range: [0, 9],
            },
            {
                contract_type: 'CALL',
                expiry_type: 'intraday',
                min_contract_duration: '1',
                max_contract_duration: '5',
            },
        ]);

        expect(options.find(option => option.contractType === 'DIGITOVER')).toMatchObject({
            enabled: true,
            durations: [1, 2, 3],
            barriers: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        });
        expect(options.find(option => option.contractType === 'CALL')).toMatchObject({ enabled: false, durations: [] });
        expect(options.find(option => option.contractType === 'DIGITMATCH')?.enabled).toBe(false);
    });

    it('builds a proposal request with the selected symbol, ticks, and allowed barrier', () => {
        const option = buildContractOptions([{
            contract_type: 'DIGITMATCH',
            expiry_type: 'tick',
            min_contract_duration: '1t',
            max_contract_duration: '5t',
            available_barriers: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
        }]).find(value => value.contractType === 'DIGITMATCH')!;

        expect(buildProposalRequest({
            contractType: 'DIGITMATCH',
            currency: 'USD',
            instrumentSymbol: '1HZ50V',
            duration: 2,
            barrier: 7,
            amount: 1,
            contractOption: option,
        })).toEqual({
            proposal: 1,
            amount: 1,
            basis: 'stake',
            contract_type: 'DIGITMATCH',
            currency: 'USD',
            duration: 2,
            duration_unit: 't',
            underlying_symbol: '1HZ50V',
            barrier: '7',
        });
    });

    it('calculates quote metrics and rejects incomplete proposal data', () => {
        expect(parseProposalQuote({
            id: 'proposal-id',
            ask_price: 2,
            payout: 4,
            longcode: 'Win if...',
            spot: 100,
            spot_time: 123,
        }, 2))
            .toMatchObject({ askPrice: 2, payout: 4, breakEvenRate: 0.5, potentialLoss: 2 });
        expect(() => parseProposalQuote({ id: '', ask_price: 2, payout: 0, spot: 1, spot_time: 1 }, 2)).toThrow('valid proposal quote');
    });

    it('evaluates paper outcomes using the selected contract rules', () => {
        expect(evaluateTickContractOutcome('DIGITOVER', 8, 7, 100, 101)).toBe(true);
        expect(evaluateTickContractOutcome('DIGITMATCH', 8, 7, 100, 101)).toBe(false);
        expect(evaluateTickContractOutcome('CALL', 8, 7, 100, 101)).toBe(true);
        expect(evaluateTickContractOutcome('PUT', 8, 7, 100, 101)).toBe(false);
    });
});
