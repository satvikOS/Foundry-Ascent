import { describe, expect, it } from 'vitest';

import { readMermaid } from '@foundry/ai';

import { NO_READS, memory } from './testing/inputs.js';
import { onStep, readTurnOf, replyOf, understood } from './testing/understood.js';

/** "Where am I, what now?" for an invented preserves stall: code's card of where it stands, then what they need. */

const LOST = 'ok so the pier said maybe, the dorm shop said no. where does that leave me';
const ON = { reads: { ...NO_READS, steps: [onStep('pricing')] } };

describe('their position, as code draws it', () => {
  it('opens a reply the reading decides: the stage, what is proven and open, and the stages with this one marked', () => {
    const t = readTurnOf(
      LOST,
      understood({ kind: 'next', also: ['update'], points: ['The pier said maybe.'] }),
      ON,
    );
    expect(t.prompt.reading?.opened).toBe('position');
    const card = t.prompt.lead?.text ?? '';
    expect(card).toMatch(/^\| Stage \| Proven \| Still open \|\n\|---\|---\|---\|\n\| \d of 7: /u);
    const drawing = /```mermaid\n([\s\S]*?)\n```/u.exec(card)?.[1] ?? '';
    // Always a drawing of the subset the chat draws.
    expect(readMermaid(drawing).ok).toBe(true);
    expect(drawing.match(/\(You are here: /gu)).toHaveLength(1);
    expect(t.prompt.lead?.voice).toMatch(/^You are on stage \d of 7, /u);
    expect(t.prompt.diagnose?.blocking).toBeTruthy();
  });

  it('counts as proven only what their record shows, never a stage they were placed at', () => {
    const talks = memory({
      type: 'evidence',
      title: 'Talks',
      content: 'Six market managers interviewed; four said spoiled fruit costs them every week.',
    });
    const t = readTurnOf(LOST, understood({ kind: 'next' }), { reads: { ...NO_READS, memory: [talks] } });
    const rows = (t.prompt.lead?.text ?? '').split('\n').filter((r) => /^\| (?!Stage|---)/u.test(r));
    const proven = rows.map((r) => r.split('|')[2]?.trim() ?? '').filter((c) => c !== '');
    expect(proven.length).toBeGreaterThan(0);
    // Each is a fact of theirs, or a criterion with its evidence after a colon: none is a bare name.
    for (const c of proven)
      expect(c === 'nothing yet' || c.includes(':') || /interviewed|managers/u.test(c)).toBe(true);
  });

  it('shows their record’s evidence as proven where no criterion holds it, and never a goal', () => {
    const lab = memory({
      type: 'evidence',
      title: 'Lab test',
      content: 'The coating kept a test panel 9 degrees cooler than bare metal.',
    });
    const goal = memory({
      type: 'milestone',
      title: 'Goal',
      content: 'Two warehouses sign paid roof trials.',
    });
    const t = readTurnOf(LOST, understood({ kind: 'next' }), {
      reads: { ...NO_READS, steps: [onStep('pricing')], memory: [lab, goal] },
    });
    const card = t.prompt.lead?.text ?? '';
    expect(card).toContain('9 degrees cooler');
    expect(card).not.toContain('nothing yet');
    expect(card).not.toContain('paid roof trials');
  });

  it('shows a fact once, as they said it, never a note that says it again with words of its own', () => {
    const bench = memory({
      type: 'evidence',
      title: 'Bench test',
      content:
        'On the bench the new filter caught 7 grams of grit an hour more than the stock part over an August week.',
    });
    const note = {
      ...bench,
      id: 'aaaaaaaa-0000-4000-8000-0000000000a1',
      origin: 'ai',
      content: 'The filter beat the stock part by 7 grams an hour on the hot bench.',
    };
    const growers = memory({
      type: 'evidence',
      title: 'Growers',
      content: 'Five growers called; three said grit clogs the line; none was asked what they would pay.',
    });
    const spares = memory({
      type: 'fact',
      title: 'Spares',
      content: 'Each grower keeps 7 spare filters in the shed.',
    });
    const t = readTurnOf(LOST, understood({ kind: 'next' }), {
      reads: { ...NO_READS, steps: [onStep('pricing')], memory: [note, bench, growers, spares] },
    });
    const card = t.prompt.lead?.text ?? '';
    expect(card).toContain('than the stock part over an August week');
    expect(card).not.toContain('hot bench');
    // Two things they said that share a number are two things.
    expect(card).toContain('7 spare filters');
    expect(card).toContain('none was asked what they would pay');
  });

  it('opens once in a conversation: asked again, the writer goes on from it', () => {
    const first = readTurnOf(LOST, understood({ kind: 'next' }), ON);
    const again = readTurnOf('ok now what', understood({ kind: 'next' }), {
      ...ON,
      earlierReplies: [first.prompt.lead?.text ?? ''],
    });
    expect(first.prompt.reading?.opened).toBe('position');
    expect(again.prompt.reading?.opened).not.toBe('position');
  });

  it('opens a plain "what now" too', () => {
    const t = readTurnOf('so what now after the market day', understood({ kind: 'next' }), ON);
    expect(t.prompt.reading?.opened).toBe('position');
  });

  it('never opens an ask that only says "next" of something else, or asks how to do a thing', () => {
    for (const m of [
      'Which number by the next market would tell me the jars sell?',
      'How would I find out if the pier crowd buys?',
    ])
      expect(readTurnOf(m, understood({ kind: 'next' }), ON).prompt.reading?.opened).not.toBe('position');
  });

  it('stands whole in the reply, with the writer’s diagnosis after it and the step last', () => {
    const t = readTurnOf('Please get me organised.', null, {});
    const reply = replyOf(
      t,
      'Please get me organised.',
      'Nobody has seen the idea written down yet, and that is what blocks you. Do not build anything yet: no app, no logo.',
    );
    expect(reply).toContain(t.prompt.lead?.text.split('\n\nHere it is')[0] ?? '?');
    expect(reply).toMatch(/Do not build anything yet: no app, no logo\.\n\n\*\*Next:\*\*/u);
  });

  it('on a call is one sentence', () => {
    const t = readTurnOf('Please get me organised.', null, { channel: 'voice' });
    const said = replyOf(
      t,
      'Please get me organised.',
      'What blocks you is the page nobody has seen.',
      'voice',
    );
    expect(said).toMatch(/^You are on stage 1 of 7, pin down the idea\. /u);
    expect(said).not.toMatch(/\||```|flowchart/u);
  });
});
