/**
 * lib/greetings.js
 * Shared constants for fraternal greetings (public page + admin).
 * Keys must match the ENUM in server/migrations/2026-12-18-fraternal-greetings.sql.
 */

export const GREETING_CATEGORIES = [
  { value: 'methodist_leader', label: 'Methodist Leader', plural: 'Methodist Leaders' },
  { value: 'partner_church',   label: 'Partner Church',   plural: 'Partner Churches' },
  { value: 'organization',     label: 'Organisation',     plural: 'Organisations' },
];

export const greetingCategoryLabel = (value) =>
  GREETING_CATEGORIES.find((c) => c.value === value)?.label || 'Greeting';

/** "2026-12-01" → "1 December 2026", without a timezone shift. */
export function formatReceivedDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || '');
  if (!m) return '';
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

// Honorifics skipped when building initials ("Rt. Rev. Dr. John Moyo" → "JM").
const HONORIFICS = /^(the|rt|right|very|most|rev|revd|reverend|bishop|archbishop|dr|prof|mr|mrs|ms|his|her|grace|eminence)\.?$/i;

/** Up to two initials for an avatar placeholder. */
export function initials(name) {
  const words = String(name || '').split(/\s+/).filter(Boolean);
  const named = words.filter((w) => !HONORIFICS.test(w));
  return (named.length ? named : words)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}
