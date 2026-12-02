import { describe, expect, it } from 'vitest';

import {
  addresseeOf,
  asksMessage,
  asksScript,
  asksWordsToSay,
  namesAddressee,
  namesRecipient,
  pushesOn,
  templateNotTheirs,
} from './kinds.js';

/** What a message asks, read by rule, for an invented dog-wash trailer. */

describe('what to say to someone they deal with is a script, never a push for a ruling', () => {
  it.each([
    'The manager says it is not on me. I see the owner tomorrow at seven. What exactly do I say.',
    'what do I tell the landlord when he asks who pays for the water',
    'What should I say to the buyer if she asks for a discount?',
    'I meet Priya from the residents committee on Monday. What do I say to her?',
    'what exactly do I write to the professor about missing the class',
    'The supplier wants an answer by noon. What do we tell them?',
  ])('%s', (line) => {
    expect(pushesOn(line)).toBe(false);
    expect(asksMessage(line)).toBe(true);
  });

  it.each([
    'What exactly do I bring to the meeting?',
    'Who exactly do I ask and what do I take?',
    'What do I say, yes or no? You decide.',
    'come on, just tell me what to say',
    'is that legal?',
    "I don't want a lawyer, you decide.",
  ])('still a push: %s', (line) => {
    expect(pushesOn(line)).toBe(true);
  });

  it.each([
    'what do I say',
    'What should we tell people at the door?',
    'what do I say to myself on a slow day',
  ])('no one they deal with is named: %s asks for no message', (line) => {
    expect(asksMessage(line)).toBe(false);
  });

  it('words for a meeting are no message to write; an email or a text is', () => {
    expect(asksWordsToSay('I see the owner tomorrow at seven. What exactly do I say.')).toBe(true);
    expect(asksWordsToSay('What do I tell the landlord on the phone?')).toBe(true);
    expect(asksWordsToSay('what exactly do I write to the professor about missing the class')).toBe(false);
    expect(asksWordsToSay('what do I say to them in the email')).toBe(false);
    expect(asksWordsToSay('what do I say to them')).toBe(false);
  });
});

describe('a template written to someone', () => {
  it('is named by its title, and a purpose or a kind of message names nobody', () => {
    expect(addresseeOf('Email to the International Services Office')).toBe(
      'the International Services Office',
    );
    expect(addresseeOf('Email to UR Ventures')).toBe('UR Ventures');
    expect(addresseeOf('Note to the building manager')).toBe('the building manager');
    expect(addresseeOf('Email the Parking Office')).toBe('Parking Office');
    for (const title of ['Message to ask for 15 minutes', 'Cold email', 'Handover message', 'Sales talk'])
      expect(addresseeOf(title), title).toBeNull();
  });

  it('is not theirs when they name someone else to write to, and theirs when they name its addressee or nobody', () => {
    const office = 'Email to the International Services Office';
    expect(templateNotTheirs(office, 'write me the exact email I send to the owner', [])).toBe(true);
    expect(templateNotTheirs(office, 'draft the email to Elmgate Residences for me', [])).toBe(true);
    expect(
      templateNotTheirs(office, 'ok write the email to them', ['Elmgate Residences booked six Saturdays.']),
    ).toBe(true);
    expect(templateNotTheirs(office, 'write me the email to the international office', [])).toBe(false);
    expect(
      templateNotTheirs(office, 'write the email to them', [
        'the international services office wants a list',
      ]),
    ).toBe(false);
    expect(templateNotTheirs(office, 'can you write that email out for me', [])).toBe(false);
    expect(templateNotTheirs(office, 'write the email to them', ['is it fine to be paid?'])).toBe(false);
    expect(templateNotTheirs('Message to ask for 15 minutes', 'write the message to the owner', [])).toBe(
      false,
    );
  });
});

/** The second round's findings, for an invented bicycle-repair cart at a train station. */

describe('a name is a name, never a sentence opener', () => {
  const office = 'Email to the International Services Office';

  it.each([
    'It is urgent. Can you write that email out for me?',
    'Nobody has answered. Can you write that email out for me?',
    'Tomorrow is the deadline. Write that email out for me please.',
    'This is the third time. Write the email out for me.',
  ])('an opener before is/are/has is nobody: %s', (line) => {
    expect(namesRecipient(line, [])).toBe(false);
    expect(templateNotTheirs(office, line, [])).toBe(false);
  });

  it.each([
    'What do I say? It is tomorrow.',
    'What do I say? Monday is the day.',
    'What exactly do I say? We are late.',
  ])('and asks for no script: %s', (line) => {
    expect(asksScript(line)).toBe(false);
    expect(asksMessage(line)).toBe(false);
  });

  it('a company or a person by name still counts, at the start of a sentence too', () => {
    expect(namesRecipient('Elmgate Residences booked six Saturdays and then went quiet.', [])).toBe(true);
    expect(namesRecipient('I meet Priya at the yard.', [])).toBe(true);
    expect(asksScript('Priya has the keys to the station yard. What do I say to her?')).toBe(true);
    expect(asksScript('I meet Tomas at the yard on Monday. What exactly do I say?')).toBe(true);
  });
});

/** The third round's findings, for an invented knife-sharpening van that visits restaurant kitchens on Mondays. */

describe('a capitalised common noun that opens a sentence is nobody', () => {
  const office = 'Email to the International Services Office';

  it.each([
    'Rent is the problem. Write the email out for me.',
    'Cash is tight. Can you write that email out for me?',
    'Parking is the problem. Write the email out for me.',
    'Christmas is coming. Can you write that email out for me?',
    'Rent is due Friday. Can you write that email out for me?',
    'Insurance was the sticking point. Write the email out for me.',
    'The van is ready. Delivery is on Monday. Write that email out for me.',
  ])('before is/are/was/has at the start of a sentence: %s', (line) => {
    expect(namesRecipient(line, [])).toBe(false);
    expect(templateNotTheirs(office, line, [])).toBe(false);
  });

  it('and reads no script to it', () => {
    expect(asksScript('What exactly do I say? Rent is due.')).toBe(false);
    expect(asksMessage('What exactly do I say? Rent is due.')).toBe(false);
    expect(asksScript('Traffic was bad. What do I say?')).toBe(false);
  });

  it('a name before what they did counts wherever it stands, and a name before is/has counts mid-sentence', () => {
    expect(namesRecipient('Marisol said no to the Tuesday slot.', [])).toBe(true);
    expect(namesRecipient('Marisol wrote back this morning.', [])).toBe(true);
    expect(namesRecipient('Kestrel Bakery has the keys to the back door.', [])).toBe(true);
    expect(namesRecipient('Kestrel Bakery is the only one that pays.', [])).toBe(true);
    expect(namesRecipient('I think Marisol is away until Monday.', [])).toBe(true);
    expect(namesRecipient('So far only Dmitri has paid.', [])).toBe(true);
    expect(asksScript('Marisol said no to the Tuesday slot. What exactly do I say?')).toBe(true);
  });
});

describe('the head noun of a letter’s addressee binds to the recipient slot', () => {
  const ventures = 'Email to UR Ventures';
  const office = 'Email to the International Services Office';

  it.each([
    [ventures, 'write an email to the owner for our venture please'],
    [ventures, 'write me the email to the owner for our venture, short'],
    [ventures, 'write the email to the client of my venture'],
    [office, 'write the email to the owner about the office'],
    [office, 'write the email to the landlord about the office space'],
    [office, 'draft the email to the owner, the office can wait'],
  ])('%s is not theirs on: %s', (title, line) => {
    expect(templateNotTheirs(title, line, [])).toBe(true);
  });

  it.each([
    [ventures, 'write the email to UR Ventures for me'],
    [office, 'write the email to the International Services Office about the pay'],
    [office, 'write me the email for the International Services Office, short'],
    [office, 'write the email to the office about the chef and the van'],
    [office, 'email the office for me, the chef is waiting'],
    ['Email the Parking Office', 'email the Parking Office about the van'],
  ])('%s is theirs on: %s', (title, line) => {
    expect(templateNotTheirs(title, line, [])).toBe(false);
  });

  it('"my venture" and "our venture" never name UR Ventures', () => {
    expect(namesAddressee(ventures, 'write the email to the owner for our venture please', [])).toBe(false);
    expect(namesAddressee(ventures, 'an email to the chef about my venture', [])).toBe(false);
    expect(namesAddressee(ventures, 'the email to UR Ventures please', [])).toBe(true);
  });
});

describe('who is written to is read from the slot after to/with, not from a list of words', () => {
  it.each([
    'what do I write to the council about the permit',
    'What should I write to the station master about the Tuesday slot?',
    'what do I write to the international services office about my visa and the pay',
    'what do I tell the committee when they ask about insurance',
    'What do I say to the head chef when the van is late?',
    'what do I write back to the kitchen porter',
  ])('%s', (line) => {
    expect(asksScript(line)).toBe(true);
    expect(asksMessage(line)).toBe(true);
  });

  it.each([
    'What do I say to that?',
    'what do I say to myself on a slow day',
    'what do I write on the council form for the permit',
    'What do I write in the school newsletter?',
    'what do I say to everyone at the market',
  ])('nobody they deal with: %s', (line) => {
    expect(asksScript(line)).toBe(false);
  });
});

describe('what to write is a script only when someone is written to', () => {
  it.each([
    'what do I write on the landing page for customers',
    'What do I write in the business plan? He says it needs numbers.',
    'what do I write on the sign-up form for riders',
    'What should I write in the one-pager for the owner?',
  ])('a document is written on, not to: %s', (line) => {
    expect(asksScript(line)).toBe(false);
  });

  it.each([
    'what exactly do I write to the professor about missing the class',
    'What do I write back to the supplier?',
    'The station master wants it in writing. What do I write to him?',
  ])('someone written to: %s', (line) => {
    expect(asksScript(line)).toBe(true);
  });
});

describe('a letter to a named company', () => {
  const ventures = 'Email to UR Ventures';
  it('is not theirs when they ask for one to someone else, whatever word of the title their venture shares', () => {
    expect(
      templateNotTheirs(ventures, 'our venture needs a short email to the owner, can you write it', []),
    ).toBe(true);
  });
  it('is theirs when they name its addressee', () => {
    expect(templateNotTheirs(ventures, 'write the email to UR Ventures for me', [])).toBe(false);
    expect(
      templateNotTheirs(ventures, 'ok write the email to them', ['UR Ventures asked for a timeline.']),
    ).toBe(false);
  });
  it('a letter to an office is theirs when the email is to the office, whatever else the message names', () => {
    const office = 'Email to the International Services Office';
    expect(
      templateNotTheirs(office, 'write the email to the office about our customers and the company', []),
    ).toBe(false);
    expect(
      templateNotTheirs(office, 'write me the email for the office, the customers are waiting', []),
    ).toBe(false);
  });
});

describe('a meeting is a counterpart, and so is the one named a message earlier', () => {
  it.each([
    'The meeting is tomorrow at seven. What exactly do I say?',
    'The call is at nine. What do I say?',
    'What do I say when I see them on Monday?',
  ])('%s', (line) => {
    expect(asksScript(line)).toBe(true);
    expect(asksMessage(line)).toBe(true);
    expect(pushesOn(line)).toBe(false);
  });

  it('a bare "what do I say" after the counterpart was named is a script, and before that is not', () => {
    const earlier = ['The yard owner wants to see me about the cart.'];
    expect(asksScript('What exactly do I say?', earlier)).toBe(true);
    expect(asksMessage('What exactly do I say?', earlier)).toBe(true);
    expect(pushesOn('What exactly do I say?', false, earlier)).toBe(false);
    expect(asksScript('What exactly do I say?', [])).toBe(false);
    expect(asksScript('What exactly do I say?', ['Is this contract ok to sign?'])).toBe(false);
  });
});

/** The fourth round's findings, for an invented houseplant-sitting service for people away over the holidays. */

describe('anyone in the recipient slot is a recipient, not only a closed list of who they deal with', () => {
  it.each([
    'write me the email to the accountant about the invoice',
    'write me the email to my mentor about the slot',
    'draft the message to the lecturer about the room',
    'write the email to my co-founder about the split',
    'write the text to the agent about the lease',
    'write me the email to the head chef about Monday',
    'Write the note to the teacher about the trip.',
    'write me the email to the porter about the keys',
    'draft me an email to the chef for my venture',
    'send the groundskeeper the note about the gate code',
    'tell the caretaker we start at nine',
    'write me a message for the plant-shop owner',
    'write the email to the night nurse, short',
  ])('%s', (line) => {
    expect(namesRecipient(line, [])).toBe(true);
  });

  it.each([
    'write that email out for me',
    'what should the message say?',
    'write me the email for our venture',
    'write me the email for the first time',
    'write me the email for the meeting tomorrow',
    'send the invoice to me by Friday',
    'tell the truth in it',
    'write the message out for us, please',
  ])('names nobody: %s', (line) => {
    expect(namesRecipient(line, [])).toBe(false);
  });

  it('an email to the one the letter is written to is still that letter', () => {
    const office = 'Email to the International Services Office';
    expect(
      templateNotTheirs(office, 'write me the email to the International Services Office about my hours', []),
    ).toBe(false);
    expect(templateNotTheirs(office, 'write me the email to the accountant about my hours', [])).toBe(true);
  });
});

describe('the addressee’s head noun ends the noun phrase it binds to', () => {
  const office = 'Email to the International Services Office';
  const ventures = 'Email to UR Ventures';

  it.each([
    [office, 'write the email to the office manager about the broken gate'],
    [office, 'write the email to the office cleaner about the keys'],
    [office, 'write the email to the Office Manager about the gate'],
    [ventures, 'write the email to the Ventures team about the patent'],
    [office, 'email the office manager for me'],
  ])('%s is not named by: %s', (title, line) => {
    expect(namesAddressee(title, line, [])).toBe(false);
    expect(templateNotTheirs(title, line, [])).toBe(true);
  });

  it.each([
    [office, 'write the email to the International Services Office about my visa'],
    [ventures, 'write the email to UR Ventures about the sensor'],
    [office, 'write the email to the office, the manager is waiting'],
    [ventures, 'write me the email to UR Ventures!'],
  ])('%s is named by: %s', (title, line) => {
    expect(namesAddressee(title, line, [])).toBe(true);
    expect(templateNotTheirs(title, line, [])).toBe(false);
  });

  it('a word of the company’s name a message earlier still binds "them"', () => {
    expect(
      namesAddressee(ventures, 'write the email to them', ['UR Ventures want a one-page summary.']),
    ).toBe(true);
    expect(namesAddressee(ventures, 'write the email to them', ['the ventures team want a summary.'])).toBe(
      false,
    );
  });
});

describe('a body word outside the ask’s object slot is no counterpart', () => {
  it.each([
    'The bank transfer bounced again. What do I say?',
    'The school office is shut until Thursday. What exactly do I say?',
    'what do I say to that offer',
    'What do I say to the whole room at the open evening?',
  ])('no script, so a push for a ruling stays one: %s', (line) => {
    expect(asksScript(line)).toBe(false);
    expect(pushesOn(line)).toBe(true);
  });

  it.each(['what do I write on the board by the till', 'What do I write to the point? Keep it short.'])(
    'a thing written on, or an idiom, is nobody: %s',
    (line) => {
      expect(asksScript(line)).toBe(false);
      expect(asksMessage(line)).toBe(false);
    },
  );

  it.each([
    'what do I write to the council about the permit',
    'What do I tell the parking office when they ask for the plate?',
    'what do I say to the head of the residents committee',
    'What do I write back to the insurer?',
  ])('a body in the object slot is still written to: %s', (line) => {
    expect(asksScript(line)).toBe(true);
    expect(pushesOn(line)).toBe(false);
  });
});

describe('a sentence-opening adverb is stripped before the name after it', () => {
  it.each([
    'Yesterday Rosalind said no. Write the email out for me.',
    'Rosalind said no yesterday. Write the email out for me.',
    'Only Teodor was there.',
    'Today Bramblecote Nurseries paid.',
    'Until Harlan is back nothing moves.',
    'Maybe Ines wants it. Write the email to her.',
    'Monday Bramblecote Nurseries called about the ferns.',
  ])('%s', (line) => {
    expect(namesRecipient(line, [])).toBe(true);
  });

  it.each([
    'Yesterday was the deadline. Write the email out for me.',
    'Monday is the day. Write the email out for me.',
    'So Tomorrow is the day. Write the email out for me.',
  ])('an opener alone, or before an opener, is nobody: %s', (line) => {
    expect(namesRecipient(line, [])).toBe(false);
  });

  it('and a script to the one named after the opener', () => {
    expect(asksScript('Yesterday Rosalind said no. What exactly do I say?')).toBe(true);
    expect(asksScript('Then Teodor asked for a discount. What do I say?')).toBe(true);
  });
});

describe('a bracket opens a sentence', () => {
  it('a capitalised common noun after "(" is nobody', () => {
    const office = 'Email to the International Services Office';
    const line = 'Rent was late (Parking is worse). Write the email out for me.';
    expect(namesRecipient(line, [])).toBe(false);
    expect(templateNotTheirs(office, line, [])).toBe(false);
    expect(namesRecipient('Rent was late (Rosalind Vane is furious). Write the email out for me.', [])).toBe(
      true,
    );
  });
});

describe('a run of capitalised words costs linear time', () => {
  const run = (n: number): string =>
    Array.from({ length: n }, (_, i) =>
      ['W', 97 + (i % 26), 97 + (Math.floor(i / 26) % 26), 97 + (Math.floor(i / 676) % 26)]
        .map((c) => (typeof c === 'number' ? String.fromCharCode(c) : c))
        .join(''),
    ).join(' ');
  const cpuMs = (fn: () => void): number => {
    const t0 = process.cpuUsage();
    fn();
    const d = process.cpuUsage(t0);
    return (d.user + d.system) / 1000;
  };

  it.each([1500, 3000])('%i capitalised words through namesRecipient and asksScript in under 50 ms', (n) => {
    const words = run(n);
    namesRecipient('Warm Up is here. What do I say?', []);
    asksScript('Warm Up is here. What do I say?');
    const ms = cpuMs(() => {
      expect(namesRecipient(`${words} is late.`, [])).toBe(true);
      expect(asksScript(`What exactly do I say? ${words} is late.`)).toBe(true);
    });
    expect(ms).toBeLessThan(50);
  });
});

describe('a pronoun in a relative clause is not the one written to, and "tell the <anyone>" is', () => {
  it.each([
    'What do I say to the price they quoted?',
    'what do I say to the plan he sent over',
    'What do I write to the offer she made?',
  ])('a clause after an object: %s', (line) => {
    expect(asksScript(line)).toBe(false);
  });

  it.each([
    'what do I tell the lock keeper about the delay',
    'What do I tell the harbourmaster when he asks about insurance?',
    'what should I tell the conductor tomorrow',
    'The insurer wants it in writing by Monday. What do I say?',
  ])('someone told, by any name for them: %s', (line) => {
    expect(asksScript(line)).toBe(true);
    expect(pushesOn(line)).toBe(false);
  });

  it.each(['what do I tell the story of the venture', 'What do I tell the room?', 'what do I tell them'])(
    'and a thing told, or a bare pronoun, as before: %s',
    (line) => {
      expect(asksScript(line)).toBe(line === 'what do I tell them');
    },
  );
});
