import { describe, expect, it } from 'vitest';
import { liftText, medText, runText, sleepText, weightText } from './entry';

// The server parses these strings with the same parsers as the bot (backend/*.js).
describe('form -> bot text', () => {
  it('sleep', () => {
    expect(sleepText('23:40', '06:50')).toEqual({ text: '23:40 06:50' });
    expect(sleepText('', '06:50')).toHaveProperty('error');
  });
  it('lift: several rows, bodyweight, default 1 set, blank rows ignored', () => {
    const row = (exercise: string, kg: string, reps: string, sets: string, bw = false) => ({ exercise, kg, bw, reps, sets });
    expect(liftText([row('Bench', '60', '8', '3'), row('pullup', '', '10', '3', true), row('deadlift', '100', '5', ''), row('', '', '', '')]))
      .toEqual({ text: 'Bench 60x8x3, pullup bwx10x3, deadlift 100x5x1' });
    expect(liftText([row('bench', '', '8', '3')])).toHaveProperty('error');
    expect(liftText([row('bench', '60', '8.5', '3')])).toHaveProperty('error');
    expect(liftText([row('a, b', '60', '8', '3')])).toEqual({ text: 'a  b 60x8x3' });
    expect(liftText([])).toHaveProperty('error');
  });
  it('run', () => {
    expect(runText('5', '32:30')).toEqual({ text: '5 32:30' });
    expect(runText('21.1', '1:58:00')).toEqual({ text: '21.1 1:58:00' });
    expect(runText('5', '32m')).toHaveProperty('error');
    expect(runText('', '32')).toHaveProperty('error');
  });
  it('meditation and weight', () => {
    expect(medText('15', 4)).toEqual({ text: '15 4' });
    expect(medText('15', null)).toEqual({ text: '15' });
    expect(medText('0', null)).toHaveProperty('error');
    expect(weightText('68.5')).toEqual({ text: '68.5' });
    expect(weightText('')).toHaveProperty('error');
  });
});
