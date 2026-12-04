// Which credentials each hello carries, and what an `invalid` reply proves.
// The server answers one `invalid` for any bad part of a hello, so a credential
// is cleared only after a hello that carried it alone was refused.
export const MAX_HELLOS = 3;

// The secret on offer: a fresh fragment secret wins over a stored facilitator
// secret. `facil` is what to store if this secret is welcomed.
export function secretCandidate(fragment, storedFacil) {
  if (fragment.facilitatorSecret) {
    const facil = {
      teamSecret: fragment.teamSecret,
      facilitatorSecret: fragment.facilitatorSecret,
    };
    return { field: 'facilitatorSecret', value: fragment.facilitatorSecret, stored: false, facil };
  }
  if (fragment.teamSecret) {
    return { field: 'teamSecret', value: fragment.teamSecret, stored: false, facil: null };
  }
  if (storedFacil?.facilitatorSecret) {
    const value = storedFacil.facilitatorSecret;
    return { field: 'facilitatorSecret', value, stored: true, facil: storedFacil };
  }
  return null;
}

// A fragment facilitator secret rides with the token (it may promote the
// participant); any other secret waits until the token alone has failed.
export function firstAttempt(token, secret) {
  if (token && secret?.field === 'facilitatorSecret' && !secret.stored) {
    return { token, secret };
  }
  if (token) return { token, secret: null };
  return secret ? { token: null, secret } : null;
}

export function helloFor(attempt) {
  const hello = {};
  if (attempt.token) hello.participantToken = attempt.token;
  if (attempt.secret) hello[attempt.secret.field] = attempt.secret.value;
  return hello;
}

// Returns which store to clear ('token', 'facil' or null) and the next attempt, if any.
export function afterInvalid(attempt, secret) {
  if (attempt.token && attempt.secret) {
    return { clear: null, next: { token: attempt.token, secret: null } };
  }
  if (attempt.token) {
    return { clear: 'token', next: secret ? { token: null, secret } : null };
  }
  return { clear: attempt.secret.stored ? 'facil' : null, next: null };
}
