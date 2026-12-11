import {
    analyseEvenOdd,
    analyseDigitPatterns,
    analyseMatchesDiffers,
    analyseOverUnder,
    analyseRiseFall,
    digitDistribution,
    extractLastDigitFromQuote,
    extractLastDigits,
    parseFreshDerivTick,
    wilsonInterval,
} from '../digit-analysis.service';

describe('digit analysis', () => {
    it('extracts the last digit deterministically', () => {
        expect(extractLastDigits([1.23, 45.67, 8])).toEqual([3, 7, 8]);
    });

    it('uses Deriv quote precision to preserve trailing-zero digits', () => {
        expect(extractLastDigitFromQuote(123.4, 2)).toBe(0);
        expect(extractLastDigitFromQuote(123.45, 2)).toBe(5);
        const analysis = analyseEvenOdd(Array.from({ length: 600 }, () => '123.40'));
        expect(analysis.evenCount).toBe(600);
        expect(analysis.assessment).toBe('EVEN');
    });

    it('accepts a fresh Deriv tick and extracts its live digit', () => {
        expect(parseFreshDerivTick(
            { quote: 123.4, epoch: 1000, pip_size: 2 },
            { pip_size: 0.01 },
            1001
        )).toMatchObject({ quote: 123.4, digit: 0, decimalPlaces: 2, formattedQuote: '123.40' });
    });

    it('rejects stale Deriv ticks instead of treating history as live', () => {
        expect(() => parseFreshDerivTick(
            { quote: 123.45, epoch: 900, pip_size: 2 },
            { pip: 0.01 },
            1000
        )).toThrow('No current Deriv tick');
    });

    it('calculates even and odd distributions', () => {
        const ticks = Array.from({ length: 600 }, (_, index) => index % 2 === 0 ? 1.2 : 1.3);
        const result = analyseEvenOdd(ticks);
        expect(result.sampleSize).toBe(600);
        expect(result.evenCount).toBe(300);
        expect(result.oddCount).toBe(300);
        expect(result.assessment).toBe('WAIT');
    });

    it('calculates over and under for an exact barrier', () => {
        const digits = [1.01, 1.02, 1.03, 1.04, 1.05, 1.06];
        const result = analyseOverUnder(digits, 4);
        expect(result.overCount).toBe(2);
        expect(result.underCount).toBe(3);
        expect(result.overProbability).toBeCloseTo(0.4);
        expect(result.assessment).toBe('WAIT');
    });

    it('accepts digit 9 as the maximum Over / Under barrier', () => {
        const result = analyseOverUnder([1.07, 1.08, 1.09], 9);
        expect(result.overCount).toBe(0);
        expect(result.underCount).toBe(2);
        expect(result.sampleSize).toBe(2);
    });

    it('measures rise, fall and reversals', () => {
        const result = analyseRiseFall([100, 101, 102, 101, 100, 101]);
        expect(result.riseCount).toBe(3);
        expect(result.fallCount).toBe(2);
        expect(result.reversals).toBe(2);
    });

    it('calculates matches and differs', () => {
        const result = analyseMatchesDiffers([1.11, 1.12, 1.13, 1.14, 1.15], 5);
        expect(result.matches).toBe(1);
        expect(result.differs).toBe(4);
        expect(result.matchProbability).toBeCloseTo(0.2);
        expect(result.assessment).toBe('WAIT');
    });

    it('returns a distribution for all digits', () => {
        const result = digitDistribution([0, 1, 1, 2, 9]);
        expect(result.counts).toEqual([1, 2, 1, 0, 0, 0, 0, 0, 0, 1]);
        expect(result.percentages[1]).toBeCloseTo(0.4);
    });

    it('reports streaks, ticks since each digit, window distributions, and transitions', () => {
        const result = analyseDigitPatterns([1, 2, 2, 3, 3, 3], 3);

        expect(result.latestStreak).toEqual({ digit: 3, length: 3 });
        expect(result.ticksSinceDigit).toEqual([null, 5, 3, 0, null, null, null, null, null, null]);
        expect(result.recentWindow.counts).toEqual([0, 0, 0, 3, 0, 0, 0, 0, 0, 0]);
        expect(result.previousWindow.counts).toEqual([0, 1, 2, 0, 0, 0, 0, 0, 0, 0]);
        expect(result.transitionMatrix[1][2]).toBe(1);
        expect(result.transitionMatrix[2][3]).toBe(1);
        expect(result.transitionMatrix[3][3]).toBe(2);
    });

    it('keeps Wilson confidence intervals inside valid bounds', () => {
        expect(wilsonInterval(0, 100)).toEqual({ low: 0, high: expect.any(Number) });
        expect(wilsonInterval(50, 100).low).toBeGreaterThan(0);
        expect(wilsonInterval(50, 100).high).toBeLessThan(1);
    });
});
