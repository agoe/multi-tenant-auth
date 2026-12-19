/**
 * Format rules for organization slugs and codes (owner decision 2026-12-18): both start with a
 * letter. The database holds the same rules (db/auth-org-code.sql).
 */

/** Slug: a lowercase letter first, then lowercase letters, digits and dashes, not ending in a dash. */
export const SLUG = /^[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** Code: a letter A-Z first, then three letters or digits. Unique and immutable. */
export const CODE = /^[A-Z][A-Z0-9]{3}$/;
