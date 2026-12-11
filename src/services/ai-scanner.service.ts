import { extractLastDigits } from './digit-analysis.service';

export interface OnlineModelResult {
    sampleSize: number;
    correct: number;
    baselineCorrect: number;
    modelAccuracy: number;
    baselineAccuracy: number;
    adjustedPValue: number;
    prediction: boolean;
}

export interface ScannerCandidate extends OnlineModelResult {
    contract: string;
    assessment: string;
    evidence: 'No reliable edge' | 'Weak evidence' | 'Retest';
    entryPoint: string;
}

const majority = (counts: [number, number]) => counts[1] > counts[0];

const logCombination = (n: number, k: number) => {
    let result = 0;
    for (let index = 1; index <= k; index += 1) {
        result += Math.log(n - k + index) - Math.log(index);
    }
    return result;
};

const binomialUpperTail = (successes: number, trials: number) => {
    if (!trials || successes <= trials / 2) return 1;
    const logs = Array.from({ length: trials - successes + 1 }, (_, index) => {
        const k = successes + index;
        return logCombination(trials, k) - trials * Math.log(2);
    });
    const maxLog = Math.max(...logs);
    return Math.min(1, Math.exp(maxLog) * logs.reduce((sum, value) => sum + Math.exp(value - maxLog), 0));
};

export const evaluateOnlineBinaryModel = (
    outcomes: Array<boolean | null>,
    contexts: string[],
    nextContext: string,
    testCount = 1
): OnlineModelResult => {
    const globalCounts: [number, number] = [0, 0];
    const contextCounts = new Map<string, [number, number]>();
    let correct = 0;
    let baselineCorrect = 0;
    let modelOnlyCorrect = 0;
    let baselineOnlyCorrect = 0;
    let sampleSize = 0;

    outcomes.forEach((outcome, index) => {
        if (outcome === null) return;
        const context = contexts[index] || '';
        const localCounts = contextCounts.get(context) || [0, 0];
        const modelGuess = localCounts[0] + localCounts[1] > 0 ? majority(localCounts) : majority(globalCounts);
        const baselineGuess = majority(globalCounts);
        const modelWasCorrect = modelGuess === outcome;
        const baselineWasCorrect = baselineGuess === outcome;
        if (modelWasCorrect) correct += 1;
        if (baselineWasCorrect) baselineCorrect += 1;
        if (modelWasCorrect && !baselineWasCorrect) modelOnlyCorrect += 1;
        if (baselineWasCorrect && !modelWasCorrect) baselineOnlyCorrect += 1;
        sampleSize += 1;

        globalCounts[Number(outcome)] += 1;
        localCounts[Number(outcome)] += 1;
        contextCounts.set(context, localCounts);
    });

    const localCounts = contextCounts.get(nextContext);
    const prediction = localCounts && localCounts[0] + localCounts[1] > 0
        ? majority(localCounts)
        : majority(globalCounts);
    const discordant = modelOnlyCorrect + baselineOnlyCorrect;
    const rawPValue = binomialUpperTail(modelOnlyCorrect, discordant);
    return {
        sampleSize,
        correct,
        baselineCorrect,
        modelAccuracy: sampleSize ? correct / sampleSize : 0,
        baselineAccuracy: sampleSize ? baselineCorrect / sampleSize : 0,
        adjustedPValue: Math.min(1, rawPValue * Math.max(1, testCount)),
        prediction,
    };
};

export const rateScannerCandidate = (
    result: OnlineModelResult,
    contract: string,
    assessment: string,
    entryPoint: string
): ScannerCandidate => {
    const evidence = result.sampleSize < 100 || result.modelAccuracy <= result.baselineAccuracy
        ? 'No reliable edge'
        : result.adjustedPValue < 0.05
            ? 'Weak evidence'
            : 'Retest';
    return { ...result, contract, assessment, evidence, entryPoint };
};

export const rankInstrumentCandidates = (
    prices: number[],
    precisionDigits: Array<number | string>,
    barrier: number,
    predictionDigit: number,
    testCount: number,
    liveQuote: number,
    decimalPlaces: number,
    selectedFamily: 'All' | 'Even / Odd' | 'Over / Under' | 'Rise / Fall' | 'Matches / Differs'
): ScannerCandidate[] => {
    const digits = extractLastDigits(precisionDigits);
    const previousDigitContexts = digits.map((_, index) => String(digits[Math.max(0, index - 1)] ?? ''));
    const nextDigitContext = String(digits[digits.length - 1] ?? '');
    const candidates: ScannerCandidate[] = [];
    const addCandidate = (
        family: typeof selectedFamily,
        contract: string,
        outcomes: Array<boolean | null>,
        contexts: string[],
        nextContext: string,
        sides: [string, string],
        details: string
    ) => {
        if (selectedFamily !== 'All' && selectedFamily !== family) return;
        const result = evaluateOnlineBinaryModel(outcomes, contexts, nextContext, testCount);
        const assessment = result.prediction ? sides[1] : sides[0];
        candidates.push(rateScannerCandidate(
            result,
            contract,
            assessment,
            `No trade — review ${assessment.toLowerCase()} at ${liveQuote.toFixed(decimalPlaces)}${details}`
        ));
    };

    addCandidate(
        'Even / Odd',
        'EVEN / ODD',
        digits.map(digit => digit % 2 === 0),
        previousDigitContexts,
        nextDigitContext,
        ['ODD', 'EVEN'],
        ''
    );
    addCandidate(
        'Over / Under',
        'OVER / UNDER',
        digits.map(digit => digit === barrier ? null : digit > barrier),
        previousDigitContexts,
        nextDigitContext,
        [`UNDER ${barrier}`, `OVER ${barrier}`],
        `, barrier ${barrier}`
    );
    const directions = prices.slice(1).map((price, index) =>
        price > prices[index] ? 1 : price < prices[index] ? -1 : 0
    );
    addCandidate(
        'Rise / Fall',
        'RISE / FALL',
        directions.map(direction => direction === 0 ? null : direction === 1),
        directions.map((_, index) => String(directions[Math.max(0, index - 1)] || 0)),
        String(directions[directions.length - 1] || 0),
        ['FALL', 'RISE'],
        ''
    );
    addCandidate(
        'Matches / Differs',
        'MATCHES / DIFFERS',
        digits.map(digit => digit === predictionDigit),
        previousDigitContexts,
        nextDigitContext,
        [`DIFFERS ${predictionDigit}`, `MATCHES ${predictionDigit}`],
        `, digit ${predictionDigit}`
    );

    return candidates.sort((left, right) =>
        Number(right.evidence === 'Weak evidence') - Number(left.evidence === 'Weak evidence') ||
        left.adjustedPValue - right.adjustedPValue ||
        (right.modelAccuracy - right.baselineAccuracy) - (left.modelAccuracy - left.baselineAccuracy)
    );
};

