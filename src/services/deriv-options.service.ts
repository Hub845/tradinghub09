export type SupportedContractType =
    | 'DIGITEVEN'
    | 'DIGITODD'
    | 'DIGITOVER'
    | 'DIGITUNDER'
    | 'DIGITMATCH'
    | 'DIGITDIFF'
    | 'CALL'
    | 'PUT';

export interface DerivAvailableContract {
    contract_type?: unknown;
    expiry_type?: unknown;
    min_contract_duration?: unknown;
    max_contract_duration?: unknown;
    available_barriers?: unknown;
    last_digit_range?: unknown;
}

export interface ContractOption {
    contractType: SupportedContractType;
    label: string;
    enabled: boolean;
    durations: number[];
    barriers: number[];
}

export interface ProposalQuote {
    id: string;
    askPrice: number;
    payout: number;
    spot: number;
    spotTime: number;
    breakEvenRate: number;
    potentialLoss: number;
    longcode: string;
    quotedAt: number;
}

const CONTRACT_LABELS: Array<{ contractType: SupportedContractType; label: string; needsBarrier: boolean }> = [
    { contractType: 'DIGITEVEN', label: 'Even', needsBarrier: false },
    { contractType: 'DIGITODD', label: 'Odd', needsBarrier: false },
    { contractType: 'DIGITOVER', label: 'Over', needsBarrier: true },
    { contractType: 'DIGITUNDER', label: 'Under', needsBarrier: true },
    { contractType: 'DIGITMATCH', label: 'Matches', needsBarrier: true },
    { contractType: 'DIGITDIFF', label: 'Differs', needsBarrier: true },
    { contractType: 'CALL', label: 'Rise', needsBarrier: false },
    { contractType: 'PUT', label: 'Fall', needsBarrier: false },
];

const parseDuration = (value: unknown) => {
    const match = String(value ?? '').match(/\d+/);
    return match ? Number(match[0]) : NaN;
};

const allowedTickDurations = (contract: DerivAvailableContract) => {
    if (String(contract.expiry_type || '').toLowerCase() !== 'tick') return [];
    const minimum = parseDuration(contract.min_contract_duration);
    const maximum = parseDuration(contract.max_contract_duration);
    if (!Number.isInteger(minimum) || !Number.isInteger(maximum) || minimum < 1 || maximum < minimum) return [];
    if (maximum - minimum <= 500) {
        return Array.from({ length: maximum - minimum + 1 }, (_, index) => minimum + index);
    }
    return Array.from(new Set([
        minimum,
        ...[1, 2, 3, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]
            .map(value => value + minimum - 1)
            .filter(value => value <= maximum),
        maximum,
    ])).sort((left, right) => left - right);
};

const parseBarriers = (contract: DerivAvailableContract) => {
    const values = Array.isArray(contract.available_barriers)
        ? contract.available_barriers
        : Array.isArray(contract.last_digit_range)
            ? contract.last_digit_range
            : [];
    const numericValues = values.map(Number).filter(value => Number.isInteger(value) && value >= 0 && value <= 9);
    if (numericValues.length === 2 && numericValues[0] <= numericValues[1]) {
        return Array.from({ length: numericValues[1] - numericValues[0] + 1 }, (_, index) => numericValues[0] + index);
    }
    return [...new Set(numericValues)].sort((left, right) => left - right);
};

export const buildContractOptions = (available: DerivAvailableContract[]): ContractOption[] =>
    CONTRACT_LABELS.map(({ contractType, label, needsBarrier }) => {
        const contract = available.find(item => item.contract_type === contractType);
        const durations = contract ? allowedTickDurations(contract) : [];
        const barriers = contract && needsBarrier ? parseBarriers(contract) : [];
        return {
            contractType,
            label,
            enabled: !!contract && durations.length > 0 && (!needsBarrier || barriers.length > 0),
            durations,
            barriers,
        };
    });

export const buildProposalRequest = ({
    contractType,
    currency,
    instrumentSymbol,
    duration,
    barrier,
    amount,
    contractOption,
}: {
    contractType: SupportedContractType;
    currency: string;
    instrumentSymbol: string;
    duration: number;
    barrier?: number;
    amount: number;
    contractOption: ContractOption;
}) => {
    if (!currency || !instrumentSymbol || !Number.isFinite(amount) || amount <= 0) {
        throw new Error('A connected account currency, instrument, and positive stake are required for a proposal.');
    }
    if (!contractOption.enabled || !contractOption.durations.includes(duration)) {
        throw new Error('This contract duration is not available for the selected instrument.');
    }
    if (contractOption.barriers.length && (!Number.isInteger(barrier) || !contractOption.barriers.includes(barrier as number))) {
        throw new Error('This barrier is not available for the selected contract and instrument.');
    }
    return {
        proposal: 1,
        amount,
        basis: 'stake',
        contract_type: contractType,
        currency,
        duration,
        duration_unit: 't',
        underlying_symbol: instrumentSymbol,
        ...(contractOption.barriers.length ? { barrier: String(barrier) } : {}),
    };
};

export const parseProposalQuote = (
    proposal: { id?: unknown; ask_price?: unknown; payout?: unknown; longcode?: unknown; spot?: unknown; spot_time?: unknown },
    stake: number,
    quotedAt = Date.now()
): ProposalQuote => {
    const id = typeof proposal.id === 'string' ? proposal.id : '';
    const askPrice = Number(proposal.ask_price);
    const payout = Number(proposal.payout);
    const spot = Number(proposal.spot);
    const spotTime = Number(proposal.spot_time);
    if (!id || !Number.isFinite(askPrice) || askPrice <= 0 || !Number.isFinite(payout) || payout <= 0) {
        throw new Error('Deriv did not return a valid proposal quote.');
    }
    if (!Number.isFinite(spot) || !Number.isFinite(spotTime)) throw new Error('Deriv did not return a valid entry spot and time.');
    if (!Number.isFinite(stake) || stake <= 0) throw new Error('Stake must be greater than zero.');
    return {
        id,
        askPrice,
        payout,
        spot,
        spotTime,
        breakEvenRate: stake / payout,
        potentialLoss: askPrice,
        longcode: typeof proposal.longcode === 'string' ? proposal.longcode : '',
        quotedAt,
    };
};

export const evaluateTickContractOutcome = (
    contractType: SupportedContractType,
    digit: number,
    barrier: number,
    entrySpot: number,
    finalSpot: number
) => {
    switch (contractType) {
        case 'DIGITEVEN': return digit % 2 === 0;
        case 'DIGITODD': return digit % 2 === 1;
        case 'DIGITOVER': return digit > barrier;
        case 'DIGITUNDER': return digit < barrier;
        case 'DIGITMATCH': return digit === barrier;
        case 'DIGITDIFF': return digit !== barrier;
        case 'CALL': return finalSpot > entrySpot;
        case 'PUT': return finalSpot < entrySpot;
    }
};
