import { evaluateOnlineBinaryModel, rankInstrumentCandidates } from '../ai-scanner.service';

describe('AI scanner service', () => {
    it('predicts each observation before learning that observation', () => {
        const result = evaluateOnlineBinaryModel([true, false], ['a', 'b'], 'a');

        expect(result).toMatchObject({
            sampleSize: 2,
            correct: 0,
            baselineCorrect: 0,
            prediction: true,
        });
    });

    it('returns a no-edge candidate by default and corrects tests across candidates', () => {
        const candidates = rankInstrumentCandidates(
            Array.from({ length: 120 }, (_, index) => 100 + index),
            Array.from({ length: 120 }, (_, index) => `1.${String(index % 10).padStart(1, '0')}`),
            5,
            5,
            12,
            101.9,
            1,
            'All'
        );

        expect(candidates).toHaveLength(4);
        expect(candidates.every(candidate => ['No reliable edge', 'Retest', 'Weak evidence'].includes(candidate.evidence))).toBe(true);
        expect(candidates.every(candidate => candidate.adjustedPValue >= 0 && candidate.adjustedPValue <= 1)).toBe(true);
    });
});
