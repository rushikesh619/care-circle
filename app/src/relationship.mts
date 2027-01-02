// Mirrors server relationFor(): caregivers are hired or professional helpers, so the family
// relationship field is hidden and never sent for them.
export const needsRelationship = (role: string) => role !== 'CAREGIVER';

/** Request fields for an invitation or member update. */
export const relationshipFields = (role: string, relation: string) =>
  needsRelationship(role) ? { relationLabel: relation.trim() } : {};

/** "Family member · Daughter", or just the role when no relationship applies. */
export const roleSummary = (roleLabel: string, role: string, relation?: string | null) =>
  needsRelationship(role) && relation ? roleLabel + ' · ' + relation : roleLabel;
