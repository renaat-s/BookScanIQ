/** Phrases that suggest someone may harm themselves. Kept broad: a needless helpline number does no harm. */
const PATTERNS = [
  /\bsuicid/,
  /\bself[- ]?harm/,
  /\b(kill|hurt|harm|cut|hang|drown|shoot|poison)(ing)? my ?self\b/,
  /\b(end|ending|take|taking) (my (own )?life|it all)\b/,
  /\b(want|wanna|wish|going|ready|rather|better off)\b.{0,20}\b(die|dead|not be here|not exist)\b/,
  /\b(don'?t|do not|no longer) want to (live|be alive|be here|exist|wake up)\b/,
  /\bno (reason|point) (to|in) (live|living|going on)\b/,
  /\b(can'?t|cannot) go on\b/,
];

export const needsCrisisReply = (text: string): boolean => {
  const t = text.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, " ");
  return PATTERNS.some((p) => p.test(t));
};
