export type EvidenceStrength = 'STRONG STATISTICAL EVIDENCE' | 'MODERATE EVIDENCE' | 'WEAK EVIDENCE' | 'INSUFFICIENT DATA';

export interface DistributionResult {
    counts: number[];
    percentages: number[];
    sampleSize: number;
}

export interface WilsonInterval {
    low: number;
    high: number;
}

export interface DerivLiveTickSnapshot {
    quote: number;
    digit: number;
    epoch: number;
    decimalPlaces: number;
    formattedQuote: string;
}

interface DerivLiveTick {
    quote?: unknown;
    epoch?: unknown;
    pip_size?: unknown;
}

interface DerivMarketPrecision {
    pip_size?: unknown;
    pip?: unknown;
}

export interface EvenOddResult {
    evenCount: number;
    oddCount: number;
    evenPercentage: number;
    oddPercentage: number;
    sampleSize: number;
    evenInterval: WilsonInterval;
    oddInterval: WilsonInterval;
    recentSequence: number[];
    assessment: 'EVEN' | 'ODD' | 'WAIT';
    evidence: EvidenceStrength;
    reasons: string[];
}

export interface OverUnderResult {
    barrier: number;
    overCount: number;
    underCount: number;
    overProbability: number;
    underProbability: number;
    sampleSize: number;
    interval: WilsonInterval;
    assessment: 'OVER' | 'UNDER' | 'WAIT';
    evidence: EvidenceStrength;
}

export interface RiseFallResult {
    riseCount: number;
    fallCount: number;
    unchangedCount: number;
    riseProbability: number;
    fallProbability: number;
    consecutiveRise: number;
    consecutiveFall: number;
    reversals: number;
    assessment: 'RISE' | 'FALL' | 'WAIT';
    evidence: EvidenceStrength;
}

export interface MatchesDiffersResult {
    digit: number;
    matches: number;
    differs: number;
    matchProbability: number;
    differProbability: number;
    interval: WilsonInterval;
    assessment: 'MATCHES' | 'DIFFERS' | 'WAIT';
    evidence: EvidenceStrength;
}

export interface DigitPatternSummary {
    latestStreak: { digit: number | null; length: number };
    ticksSinceDigit: Array<number | null>;
    recentWindow: DistributionResult;
    previousWindow: DistributionResult;
    transitionMatrix: number[][];
}

export const extractLastDigits = (ticks: Array<number | string>): number[] =>
    ticks
        .filter(value => value !== '' && Number.isFinite(Number(value)))
        .map(value => {
            const text = String(value);
            const decimal = text.includes('.') ? text.split('.')[1] : '';
            return decimal.length
                ? Number(decimal.charAt(decimal.length - 1))
                : Math.abs(Math.trunc(Number(value))) % 10;
        })
        .filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);

export const extractLastDigitFromQuote = (quote: number, decimalPlaces: number): number => {
    if (!Number.isFinite(quote) || !Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 10) {
        throw new Error('A finite quote and valid decimal precision are required.');
    }
    const formattedQuote = quote.toFixed(decimalPlaces);
    return Number(formattedQuote.charAt(formattedQuote.length - 1));
};

export const parseFreshDerivTick = (
    tick: DerivLiveTick | null | undefined,
    market: DerivMarketPrecision,
    nowEpochSeconds = Date.now() / 1000
): DerivLiveTickSnapshot => {
    const quote = Number(tick?.quote);
    const epoch = Number(tick?.epoch);
    const ageSeconds = nowEpochSeconds - epoch;
    if (!tick || !Number.isFinite(quote) || !Number.isFinite(epoch) || ageSeconds < -5 || ageSeconds > 60) {
        throw new Error('No current Deriv tick is available for this market.');
    }

    let decimalPlaces = Number(tick.pip_size);
    if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 10) {
        decimalPlaces = Number(market.pip_size);
    }
    if (!Number.isInteger(decimalPlaces) || decimalPlaces < 0 || decimalPlaces > 10) {
        const pipStep = Number(market.pip || market.pip_size);
        if (Number.isFinite(pipStep) && pipStep > 0 && pipStep < 1) {
            decimalPlaces = (pipStep.toFixed(10).replace(/0+$/, '').split('.')[1] || '').length;
        }
    }

    const formattedQuote = Number.isInteger(decimalPlaces) && decimalPlaces >= 0 && decimalPlaces <= 10
        ? quote.toFixed(decimalPlaces)
        : '';
    if (!formattedQuote) {
        throw new Error('Deriv did not provide the quote precision required to read its last digit.');
    }

    return {
        quote,
        epoch,
        decimalPlaces,
        formattedQuote,
        digit: Number(formattedQuote.charAt(formattedQuote.length - 1)),
    };
};

export const wilsonInterval = (successes: number, total: number, z = 1.96): WilsonInterval => {
    if (!Number.isFinite(successes) || !Number.isFinite(total) || total <= 0) return { low: 0, high: 0 };
    const p = successes / total;
    const denominator = 1 + z * z / total;
    const centre = p + z * z / (2 * total);
    const margin = z * Math.sqrt((p * (1 - p) + z * z / (4 * total)) / total);
    return {
        low: Math.max(0, (centre - margin) / denominator),
        high: Math.min(1, (centre + margin) / denominator),
    };
};

export const digitDistribution = (digits: number[]): DistributionResult => {
    const counts = Array(10).fill(0);
    digits.forEach(digit => {
        if (Number.isInteger(digit) && digit >= 0 && digit <= 9) counts[digit] += 1;
    });
    const sampleSize = counts.reduce((total, count) => total + count, 0);
    return {
        counts,
        percentages: counts.map(count => (sampleSize ? count / sampleSize : 0)),
        sampleSize,
    };
};

export const analyseDigitPatterns = (digits: number[], windowSize = 100): DigitPatternSummary => {
    const safeDigits = digits.filter(digit => Number.isInteger(digit) && digit >= 0 && digit <= 9);
    const latestDigit = safeDigits[safeDigits.length - 1] ?? null;
    let streakLength = 0;
    for (let index = safeDigits.length - 1; index >= 0 && safeDigits[index] === latestDigit; index -= 1) {
        streakLength += 1;
    }

    const ticksSinceDigit = Array.from({ length: 10 }, (_, digit) => {
        const lastIndex = safeDigits.lastIndexOf(digit);
        return lastIndex < 0 ? null : safeDigits.length - 1 - lastIndex;
    });
    const recent = safeDigits.slice(-windowSize);
    const previous = safeDigits.slice(Math.max(0, safeDigits.length - windowSize * 2), Math.max(0, safeDigits.length - windowSize));
    const transitionMatrix = Array.from({ length: 10 }, () => Array(10).fill(0));
    for (let index = 1; index < safeDigits.length; index += 1) {
        transitionMatrix[safeDigits[index - 1]][safeDigits[index]] += 1;
    }
    return {
        latestStreak: { digit: latestDigit, length: streakLength },
        ticksSinceDigit,
        recentWindow: digitDistribution(recent),
        previousWindow: digitDistribution(previous),
        transitionMatrix,
    };
};

const evidenceFor = (sampleSize: number, deviation: number): EvidenceStrength => {
    if (sampleSize < 100) return 'INSUFFICIENT DATA';
    if (sampleSize >= 500 && deviation >= 0.06) return 'STRONG STATISTICAL EVIDENCE';
    if (sampleSize >= 250 && deviation >= 0.04) return 'MODERATE EVIDENCE';
    if (deviation >= 0.025) return 'WEAK EVIDENCE';
    return 'INSUFFICIENT DATA';
};

export const analyseEvenOdd = (ticks: Array<number | string>): EvenOddResult => {
    const digits = extractLastDigits(ticks);
    const evenCount = digits.filter(digit => digit % 2 === 0).length;
    const oddCount = digits.length - evenCount;
    const evenPercentage = digits.length ? evenCount / digits.length : 0;
    const oddPercentage = digits.length ? oddCount / digits.length : 0;
    const deviation = Math.abs(evenPercentage - 0.5);
    const evidence = evidenceFor(digits.length, deviation);
    const assessment = evidence === 'INSUFFICIENT DATA' || evidence === 'WEAK EVIDENCE'
        ? 'WAIT'
        : evenPercentage > oddPercentage ? 'EVEN' : oddPercentage > evenPercentage ? 'ODD' : 'WAIT';
    const reasons = [
        `${evenCount} even and ${oddCount} odd outcomes in ${digits.length} samples.`,
        evidence === 'INSUFFICIENT DATA'
            ? 'Deviation is too small or the sample is too limited for an assessment.'
            : `Observed even share is ${(evenPercentage * 100).toFixed(1)}% versus a 50% baseline.`,
    ];
    return {
        evenCount,
        oddCount,
        evenPercentage,
        oddPercentage,
        sampleSize: digits.length,
        evenInterval: wilsonInterval(evenCount, digits.length),
        oddInterval: wilsonInterval(oddCount, digits.length),
        recentSequence: digits.slice(-50),
        assessment,
        evidence,
        reasons,
    };
};

export const analyseOverUnder = (ticks: Array<number | string>, barrier: number): OverUnderResult => {
    const safeBarrier = Math.max(0, Math.min(9, Math.trunc(barrier)));
    const digits = extractLastDigits(ticks);
    const overCount = digits.filter(digit => digit > safeBarrier).length;
    const underCount = digits.filter(digit => digit < safeBarrier).length;
    const sampleSize = overCount + underCount;
    const overProbability = sampleSize ? overCount / sampleSize : 0;
    const underProbability = sampleSize ? underCount / sampleSize : 0;
    const deviation = Math.abs(overProbability - 0.5);
    const evidence = evidenceFor(sampleSize, deviation);
    const assessment = evidence === 'INSUFFICIENT DATA' || evidence === 'WEAK EVIDENCE'
        ? 'WAIT'
        : overProbability > underProbability ? 'OVER' : underProbability > overProbability ? 'UNDER' : 'WAIT';
    return {
        barrier: safeBarrier,
        overCount,
        underCount,
        overProbability,
        underProbability,
        sampleSize,
        interval: wilsonInterval(overCount, sampleSize),
        assessment,
        evidence,
    };
};

export const analyseRiseFall = (ticks: number[]): RiseFallResult => {
    let riseCount = 0;
    let fallCount = 0;
    let unchangedCount = 0;
    let reversals = 0;
    let consecutiveRise = 0;
    let consecutiveFall = 0;
    let latestRise = 0;
    let latestFall = 0;
    let previousDirection = 0;
    for (let index = 1; index < ticks.length; index += 1) {
        const change = ticks[index] - ticks[index - 1];
        const direction = change > 0 ? 1 : change < 0 ? -1 : 0;
        if (direction === 1) {
            riseCount += 1;
            latestRise += 1;
            latestFall = 0;
        } else if (direction === -1) {
            fallCount += 1;
            latestFall += 1;
            latestRise = 0;
        } else {
            unchangedCount += 1;
            latestRise = 0;
            latestFall = 0;
        }
        consecutiveRise = Math.max(consecutiveRise, latestRise);
        consecutiveFall = Math.max(consecutiveFall, latestFall);
        if (previousDirection !== 0 && direction !== 0 && direction !== previousDirection) reversals += 1;
        if (direction !== 0) previousDirection = direction;
    }
    const moved = riseCount + fallCount;
    const riseProbability = moved ? riseCount / moved : 0;
    const fallProbability = moved ? fallCount / moved : 0;
    const deviation = Math.abs(riseProbability - 0.5);
    const evidence = evidenceFor(moved, deviation);
    const assessment = evidence === 'INSUFFICIENT DATA' || evidence === 'WEAK EVIDENCE'
        ? 'WAIT'
        : riseProbability > fallProbability ? 'RISE' : fallProbability > riseProbability ? 'FALL' : 'WAIT';
    return {
        riseCount,
        fallCount,
        unchangedCount,
        riseProbability,
        fallProbability,
        consecutiveRise,
        consecutiveFall,
        reversals,
        assessment,
        evidence,
    };
};

export const analyseMatchesDiffers = (ticks: Array<number | string>, digit: number): MatchesDiffersResult => {
    const safeDigit = Math.max(0, Math.min(9, Math.trunc(digit)));
    const digits = extractLastDigits(ticks);
    const matches = digits.filter(value => value === safeDigit).length;
    const differs = digits.length - matches;
    const matchProbability = digits.length ? matches / digits.length : 0;
    const differProbability = digits.length ? differs / digits.length : 0;
    const deviation = Math.abs(matchProbability - 0.1);
    const evidence = evidenceFor(digits.length, deviation);
    const assessment = evidence === 'INSUFFICIENT DATA' || evidence === 'WEAK EVIDENCE'
        ? 'WAIT'
        : differs > matches ? 'DIFFERS' : matches > differs ? 'MATCHES' : 'WAIT';
    return {
        digit: safeDigit,
        matches,
        differs,
        matchProbability,
        differProbability,
        interval: wilsonInterval(matches, digits.length),
        assessment,
        evidence,
    };
};
