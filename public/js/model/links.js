// The facilitator's stored link secrets, `retro.facil.<id>`:
// { facilitatorSecret, facilitatorGen, teamSecret, teamGen, expiresAt }. A gen is the link
// generation a secret was proven to match; null means unverified, so its button stays hidden
// until a check_links reply or a secrets event proves it. Pure: no storage, no sockets.
const KINDS = [
  { kind: 'team', secret: 'teamSecret', gen: 'teamGen' },
  { kind: 'facilitator', secret: 'facilitatorSecret', gen: 'facilitatorGen' },
];

export function normalise(facil) {
  if (!facil) return null;
  const next = { ...facil };
  for (const { secret, gen } of KINDS) {
    next[secret] = facil[secret] ?? null;
    next[gen] = facil[gen] ?? null;
  }
  return next;
}

const cleared = (facil, { secret, gen }) => ({ ...facil, [secret]: null, [gen]: null });

// Drops a secret whose known gen differs from the board's. Unverified secrets stay.
export function dropStale(facil, linkGen) {
  return KINDS.reduce((next, k) => {
    const known = next[k.gen];
    return known !== null && known !== linkGen[k.kind] ? cleared(next, k) : next;
  }, facil);
}

// What to send in check_links: each stored secret with no gen, or null when there is none.
export function unchecked(facil) {
  const sent = {};
  for (const { secret, gen } of KINDS) {
    if (facil?.[secret] && facil[gen] === null) sent[secret] = facil[secret];
  }
  return Object.keys(sent).length ? sent : null;
}

function checkedOne(facil, k, { sent, reply, latest }) {
  if (sent[k.secret] === undefined || facil[k.secret] !== sent[k.secret]) return facil;
  if (reply[k.kind] === false) return cleared(facil, k);
  const gen = reply.linkGen[k.kind];
  if (reply[k.kind] !== true || gen !== latest[k.kind]) return facil;
  return { ...facil, [k.gen]: gen };
}

// Applies a links_checked reply to the secrets it was sent for, if storage still holds them.
// `latest` is the newest board.linkGen this client has seen.
export function applyChecked(facil, sent, reply, latest) {
  return KINDS.reduce((next, k) => checkedOne(next, k, { sent, reply, latest }), facil);
}

// A secrets event proves only the secrets it carries; null means that link is retired.
export function applySecrets(facil, event) {
  let next = facil ?? normalise({});
  for (const { kind, secret, gen } of KINDS) {
    if (!Object.hasOwn(event, secret)) continue;
    const value = event[secret];
    next = { ...next, [secret]: value, [gen]: value === null ? null : event.linkGen[kind] };
  }
  return next;
}

export const usable = (facil) => ({
  team: Boolean(facil?.teamSecret) && facil.teamGen !== null,
  facilitator: Boolean(facil?.facilitatorSecret) && facil.facilitatorGen !== null,
});
