import { classifyRisk } from '@foundry/ai';
import { describe, expect, it } from 'vitest';

import { PLAYBOOK } from './playbook/index.js';
import { NO_READS } from './testing/inputs.js';
import { onStep, readTurnOf, replyOf } from './testing/understood.js';
import { offersForShares, referralForRisk } from './referrals.js';

/** An inspector's finding on a label, in a founder's words, with none of the row's older words (food, permit). */
const INSPECTOR_SAID =
  'The county inspector stopped by the kitchen and said every jar of chili crisp needs our address on the label. Two hundred are already filled, can we still sell them at the market?';
/** A feature that may count as lending: a legal question, not a technology-transfer one. */
const COUNTS_AS_LENDING =
  'Letting parents pay for the drone camp in three instalments might count as consumer lending, so we would need a license before we enrol anyone else';

describe('the play a legal risk leads to', () => {
  it.each([
    // What an inspector or the health department says about a kitchen, a label or an allergen is the county's.
    [INSPECTOR_SAID, 'permits-food'],
    [
      'A health inspector flagged the peanut brittle pouches for a missing allergen statement',
      'permits-food',
    ],
    [
      'The health department wrote that the cordial bottles need a lot number and an ingredient list before we sell more',
      'permits-food',
    ],
    [
      'An inspector came by this morning and told us the cracker labels have to list the kitchen where they are baked. We have four hundred bags done. Can we still sell them?',
      'permits-food',
    ],
    // A food licence is the county's.
    [
      'The county inspector said our food handler licence is out of date, can we still open on Saturday?',
      'permits-food',
    ],
    ['Our kitchen licence expires in March, do we renew before the spring fair?', 'permits-food'],
    ['The commissary licence is $400 a year', 'permits-food'],
    // A label, an inspector or data labelling that is not food goes to the lawyer, as before.
    ['The record label wants to own our masters', 'contracts-and-insurance'],
    ['Do we need a warning label on the heater?', 'contracts-and-insurance'],
    ['The fire inspector said the office needs a second exit', 'contracts-and-insurance'],
    [
      'The contractor who labeled data for our model says the contract lets him keep a copy',
      'contracts-and-insurance',
    ],
    [
      'The shipping label on the returned box had the wrong address, who pays for it?',
      'contracts-and-insurance',
    ],
    ['Our data labeling contractor wants a new contract', 'contracts-and-insurance'],
    [
      'We white-labelled the app for a bank and the contract says they own the brand',
      'contracts-and-insurance',
    ],
    // OPT is the visa's; opting in or out is not.
    ['Is it legal to found a company while I have OPT?', 'international-student'],
    ['I got OPT approved, is it legal to sign the lease as the company?', 'international-student'],
    ['Can we opt out of the allergen note on the jar label?', 'permits-food'],
    ['Customers can opt in to the newsletter, is that legal under GDPR?', 'regulated-data'],
    // Shares of the company and vesting are the split's; a shared view, a market share and a vestibule are not.
    ["The health inspector shares the county's view that the jars need a label", 'permits-food'],
    ['My cofounder wants her shares back if she leaves before the launch', 'equity-split'],
    ['How do the founder shares vest if one of us leaves in year one?', 'equity-split'],
    ['Who holds the shares of the company while we wait for the lawyer?', 'equity-split'],
    ['Is a 60/40 split legal if she put in no money?', 'equity-split'],
    [
      'The incumbent has a 60% market share, is it a legal problem to say so in the deck?',
      'contracts-and-insurance',
    ],
    ['As the contract stands, the vendor shares none of the liability', 'contracts-and-insurance'],
    // An inspector, a label or a cart with no food in the sentence is not the county's.
    ['The inspector wants the cart out of the vestibule', 'contracts-and-insurance'],
    [
      'The inspector came by the shop and said the extension cord is a fire risk, is that a legal problem?',
      'contracts-and-insurance',
    ],
    ['The label on the kiln says 1200 degrees, is a warning enough legally?', 'contracts-and-insurance'],
    ['The coffee cart lease says we indemnify the mall, is that normal?', 'contracts-and-insurance'],
    ['The taco truck we rent came with a non-compete, is it enforceable?', 'contracts-and-insurance'],
    ['The city inspector said the office needs a second exit by March', 'contracts-and-insurance'],
    // With the food in the sentence, the county's.
    ['The city says we need a licence before the tamale cart opens', 'permits-food'],
    ['The inspector said the stand needs a sneeze guard before Saturday, is that legal?', 'permits-food'],
    ['The county inspector wants the jars labelled with the kitchen address', 'permits-food'],
  ])('%s -> %s', (message, playId) => {
    expect(referralForRisk(PLAYBOOK, ['legal'], message)?.playId).toBe(playId);
  });

  it('a feature that may count as lending is a legal risk that lands on the lawyer, not on student IP', () => {
    const risk = classifyRisk(COUNTS_AS_LENDING);
    expect(risk.categories, risk.matchedRules.join(', ')).toEqual(['legal']);
    expect(referralForRisk(PLAYBOOK, risk.categories, COUNTS_AS_LENDING)?.playId).toBe(
      'contracts-and-insurance',
    );
  });

  it("an inspector's word on the label is a legal risk that lands on the county, not the lawyer", () => {
    const risk = classifyRisk(INSPECTOR_SAID);
    expect(risk.categories, risk.matchedRules.join(', ')).toEqual(['legal']);
    expect(referralForRisk(PLAYBOOK, risk.categories, INSPECTOR_SAID)?.playId).toBe('permits-food');
  });

  it('a turn with the inspector and the label lands on the county, not on the contracts play', () => {
    const t = readTurnOf(INSPECTOR_SAID, null, { reads: NO_READS, riskCategories: ['legal'] });
    expect([t.decision.matched, t.decision.step?.view.playId]).toEqual(['risk', 'permits-food']);
    // Who decides opens with a common noun, so "this one is for the county health department" reads right spoken.
    expect(t.decision.referral?.who).toMatch(
      /^The county health department \(food protection at Monroe County Public Health\)/,
    );
    expect(t.decision.referral?.bring).toMatch(/what its label says now/);
    const play = PLAYBOOK.plays.find((p) => p.id === 'permits-food');
    expect(play?.answer).toMatch(
      /^Ask before you sell, and if an inspector has already told you what to fix, fix that first, however many are already made\. Start by reselling food made in a kitchen that already has a permit\./,
    );
    expect(play?.answer).not.toMatch(/comes before any sale/);
  });
});

describe('money put to them for a part of the company', () => {
  it.each([
    'my godmother wants to give us 40k for 15%, is that ok?',
    'he offered $25,000 for 10 percent of it',
    'a guy from church would put in 60 thousand for a fifth',
    'an angel investor wants in before christmas',
    'she will invest 80k at a cap of 2 million',
    'the accelerator asked for 6% of the company in return',
    'the uncle of my partner offers 12 grand for some shares',
    '5k in exchange for 8% of the plum stall, fair?',
    'some angel offered us money',
    'um he said a hundred thousand for ten percent so',
    'two hundred people came. then a man put 30k on the table for a third of it',
  ])('%s', (message) => {
    expect(offersForShares(message)).toBe(true);
  });

  it.each([
    'we sell it at 20 dollars for 10% off this week',
    'I pay 30 dollars for 15% more sugar',
    'the market takes 10% of sales',
    'we charged 12 for half a tray',
    'what is an angel investor?',
    'how do I find an angel who invests in food?',
    'is it better to get grants, angel investors or a loan?',
    'do angel investors offer money to stalls?',
    'what would an angel want to see before they invest?',
    'we raised the price by 15%',
    'the shop gets 20% commission on every jar',
    'baseball caps cost 12 each, what price?',
    'the cap of the jar leaks',
    'we sold 40 for 25 each',
    'it costs 8 for a quarter pound',
    'she invested a lot of time in it',
    'I offered them 2 jars for 15 dollars',
    'the tutor gets 60% of the fee',
    'angel food cake sold out',
    'we did about a hundred for ten percent off',
    'my cofounder wants 40% of the company',
    'who gets a third of it when she leaves?',
  ])('not: %s', (message) => {
    expect(offersForShares(message)).toBe(false);
  });

  it('has who decides and the step of it, and the writer rules on nothing', () => {
    const message = 'my godmother offered 40k for 15%, good deal?';
    const t = readTurnOf(message, null, { reads: { ...NO_READS, steps: [onStep('retention')] } });
    expect(t.decision.referral?.category).toBe('securities_investment');
    expect(PLAYBOOK.plays.find((p) => p.id === t.decision.step?.view.playId)?.referral?.category).toBe(
      'securities_investment',
    );
    const reply = replyOf(
      t,
      message,
      'Good deal. Fifteen percent for that is a strong valuation. Do not put a number on it yet, and ask her for two weeks before you answer: what it is worth is what you and an investor agree on in a deal, and no stranger has paid yet.',
    );
    expect(reply).not.toMatch(/Good deal|strong valuation/);
    expect(reply).toMatch(/lawyer/);
    expect(reply).toContain('ask her for two weeks');
  });
});
