import { describe, expect, it } from 'vitest';
import { findBar } from '../src/model/barLookup';
import { newScore } from '../src/model/score';

describe('Go to bar: findBar', () => {
  it('reads bar numbers as printed: a pickup is bar 0', () => {
    const score = newScore({ bars: 5, pickup: 480 });
    expect(findBar(score, '0')).toEqual({ bar: 0 });
    expect(findBar(score, ' 4 ')).toEqual({ bar: 4 });
    expect(findBar(score, '5')).toEqual({ error: 'There is no bar 5: bars go from 0 to 4.' });
    expect(findBar(newScore({ bars: 5 }), '0')).toEqual({ error: 'There is no bar 0: bars go from 1 to 5.' });
  });

  it('counts in the movement of the cursor, or the one named, and finds rehearsal marks', () => {
    const score = newScore({ bars: 8 });
    score.bars[4] = { movement: { title: 'Minuet' } };
    score.bars[6] = { rehearsal: '' };
    expect(findBar(score, '2')).toEqual({ bar: 1 });
    expect(findBar(score, '2', 5)).toEqual({ bar: 5 });
    expect(findBar(score, '2:1')).toEqual({ bar: 4 });
    expect(findBar(score, '5', 5)).toEqual({ error: 'There is no bar 5 in Minuet: bars go from 1 to 4.' });
    expect(findBar(score, '3:1')).toEqual({ error: 'There is no movement 3: the score has 2.' });
    expect(findBar(score, 'a')).toEqual({ bar: 6 });
    expect(findBar(score, 'Z')).toEqual({ error: 'There is no bar or rehearsal mark "Z".' });
  });
});
