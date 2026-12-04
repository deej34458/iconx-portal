'use strict';
// Builds a concise first-touch email from ONLY the facts provided.
// No AI, no invented credentials, no "founder", no deck unless includeDeck is true.

const SIGNATURE = 'D. Jenkins\nICONX\nSports Marketing & Partnerships\ndee@iconxpartners.com';
const DEFAULT_ASK = 'Would you be open to a quick intro, or could you point me to the right person to talk to about partnerships?';

function clean(s) {
  return String(s || '').replace(/\s+/g, ' ').trim();
}

function sentence(s) {
  s = clean(s);
  if (!s) return '';
  s = s.charAt(0).toUpperCase() + s.slice(1);
  return /[.!?]["')\]]?$/.test(s) ? s : s + '.';
}

function lowerFirst(s) {
  // "A campaign that..." -> "a campaign that..." unless it starts with an acronym/proper-looking word like "ICONX" or "Whataburger".
  if (!s) return s;
  const firstWord = s.split(' ')[0];
  if (['A', 'An', 'The', 'We', 'Our', 'This'].includes(firstWord)) {
    return s.charAt(0).toLowerCase() + s.slice(1);
  }
  return s;
}

function firstName(contact) {
  if (!contact) return '';
  let f = clean(contact.first_name);
  if (!f && contact.full_name) f = clean(contact.full_name).split(' ')[0];
  // Ignore placeholder-ish values.
  if (!f || /^(n\/?a|none|unknown|-+)$/i.test(f) || f.includes('@')) return '';
  return f.charAt(0).toUpperCase() + f.slice(1);
}

function generateDraft({ contact, opportunity, includeDeck }) {
  const o = opportunity || {};
  const brand = clean(o.brand) || clean(contact && contact.company);
  const athlete = clean(o.athlete_event);
  const campaign = clean(o.campaign_name);
  const idea = clean(o.campaign_idea);
  const intro = clean(o.athlete_intro);
  const fit = clean(o.brand_fit);
  const ask = clean(o.ask);

  // Subject: short, specific, no hype.
  let subject;
  if (athlete && brand) subject = `${athlete} x ${brand}` + (campaign ? `: ${campaign}` : ' partnership idea');
  else if (brand && campaign) subject = `${campaign} for ${brand}`;
  else if (brand) subject = `Partnership idea for ${brand}`;
  else if (athlete) subject = `Partnership idea with ${athlete}`;
  else subject = 'Partnership idea from ICONX';

  const name = firstName(contact);
  const paras = [];
  paras.push(name ? `Hi ${name},` : 'Hi there,');

  paras.push(
    "I'm D. Jenkins with ICONX. We develop endorsement campaigns for baseball players and sponsorship opportunities for baseball camps and events."
  );

  // Who the athlete/event is — only from what was provided.
  if (athlete && intro) {
    const introText = sentence(intro);
    const mentionsName = introText.toLowerCase().includes(athlete.toLowerCase());
    const startsWithArticle = /^(a|an|the)\s/i.test(introText);
    if (mentionsName || !startsWithArticle) paras.push(`I'm reaching out about ${athlete}. ${introText}`);
    else paras.push(`I'm reaching out about ${athlete}, ${lowerFirst(introText)}`);
  } else if (athlete) {
    paras.push(`I'm reaching out about a campaign idea with ${athlete}.`);
  } else if (intro) {
    paras.push(sentence(intro));
  }

  // Campaign hook + why it fits.
  const hook = [];
  if (idea) {
    const ideaText = sentence(idea);
    if (campaign) hook.push(`The idea${brand ? ` for ${brand}` : ''} is "${campaign}." ${ideaText}`);
    else hook.push(`The idea${brand ? ` for ${brand}` : ''}: ${lowerFirst(ideaText)}`);
  } else if (campaign) {
    hook.push(`The campaign concept${brand ? ` for ${brand}` : ''} is "${campaign}."`);
  }
  if (fit) hook.push(sentence(fit));
  if (hook.length) paras.push(hook.join(' '));

  if (includeDeck) paras.push("I've attached a short deck with the details.");

  paras.push(ask ? sentence(ask) : DEFAULT_ASK);
  const body = paras.join('\n\n') + '\n\nThanks,\n' + SIGNATURE;
  return { subject, body };
}

module.exports = { generateDraft, SIGNATURE, DEFAULT_ASK };
