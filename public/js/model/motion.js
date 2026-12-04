// Reduced-motion preference, read live so a change in system settings applies at once.
const QUERY = '(prefers-reduced-motion: reduce)';
const REDUCED_SECONDS = 0.001;

export const reducedMotion = (media = (query) => matchMedia(query)) => media(QUERY).matches;

export const duration = (seconds, media) => (reducedMotion(media) ? REDUCED_SECONDS : seconds);

// Smoothing time constant for model/interp.js; 0 (follow exactly) under reduced motion.
export const smoothing = (tauMs, media) => (reducedMotion(media) ? 0 : tauMs);
