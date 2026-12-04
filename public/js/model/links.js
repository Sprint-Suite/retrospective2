// The facilitator's stored link secrets, `retro.facil.<id>`: { facilitatorSecret,
// facilitatorGen, facilitatorSeen, teamSecret, teamGen, teamSeen, expiresAt }. A gen is the
// link generation a secret was proven to match; null means unverified, so its button stays
// hidden until a check_links reply or a secrets event proves it. A `seen` watermark is the
// highest generation any tab has observed for that link; it only rises, so a late event from
// one tab can never revive a secret another tab already knows is dead. Pure: no storage.
const KINDS = [
  { kind: 'team', secret: 'teamSecret', gen: 'teamGen', seen: 'teamSeen' },
  {
    kind: 'facilitator',
    secret: 'facilitatorSecret',
    gen: 'facilitatorGen',
    seen: 'facilitatorSeen',
  },
];

const genOr0 = (value) => (Number.isInteger(value) ? value : 0);

export function normalise(facil) {
  if (!facil) return null;
  const next = { ...facil };
  for (const { secret, gen, seen } of KINDS) {
    next[secret] = facil[secret] ?? null;
    next[gen] = facil[gen] ?? null;
    next[seen] = genOr0(facil[seen]);
  }
  return next;
}

const cleared = (facil, { secret, gen }) => ({ ...facil, [secret]: null, [gen]: null });

// Raises each watermark to linkGen's, then drops a secret whose known gen is below it.
// Unverified secrets stay; only a failed check drops them.
export function observe(facil, linkGen) {
  return KINDS.reduce((next, k) => {
    const seen = Math.max(genOr0(next[k.seen]), genOr0(linkGen?.[k.kind]));
    const raised = { ...next, [k.seen]: seen };
    return raised[k.gen] !== null && raised[k.gen] < seen ? cleared(raised, k) : raised;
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

function checkedOne(facil, k, { sent, reply }) {
  if (sent[k.secret] === undefined || facil[k.secret] !== sent[k.secret]) return facil;
  if (reply[k.kind] === false) return cleared(facil, k);
  const gen = reply.linkGen[k.kind];
  if (reply[k.kind] !== true || gen !== facil[k.seen]) return facil;
  return { ...facil, [k.gen]: gen };
}

// Applies a links_checked reply to the secrets it was sent for, if storage still holds them.
// A match proves a secret only at the newest generation any tab has seen.
export function applyChecked(facil, sent, reply) {
  const next = observe(facil, reply.linkGen);
  return KINDS.reduce((acc, k) => checkedOne(acc, k, { sent, reply }), next);
}

// A secrets event proves only the secrets it carries; null means that link is retired.
// A secret from a generation below its watermark is ignored.
export function applySecrets(facil, event) {
  const start = facil ?? normalise({});
  const fresh = KINDS.filter(
    (k) => Object.hasOwn(event, k.secret) && event.linkGen[k.kind] >= genOr0(start[k.seen]),
  );
  const next = fresh.reduce((acc, k) => {
    const value = event[k.secret];
    return { ...acc, [k.secret]: value, [k.gen]: value === null ? null : event.linkGen[k.kind] };
  }, start);
  return observe(next, event.linkGen);
}

// A link's secrets replace the stored ones they name, unverified unless unchanged; any
// secret the fragment does not carry, and every watermark, is kept.
export function mergeFragment(stored, carried) {
  return KINDS.reduce(
    (next, { secret, gen }) => {
      const value = carried[secret];
      return value && value !== next[secret] ? { ...next, [secret]: value, [gen]: null } : next;
    },
    normalise(stored ?? {}),
  );
}

export const usable = (facil) => ({
  team: Boolean(facil?.teamSecret) && facil.teamGen !== null,
  facilitator: Boolean(facil?.facilitatorSecret) && facil.facilitatorGen !== null,
});
