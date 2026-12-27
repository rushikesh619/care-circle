// Changing a member's role and relationship, in a small dialog. The care recipient's place is
// offered only while the circle has none, as on the invitation; the server checks it again.
import { useId, useState } from 'react';
import type { Member } from './api-types';
import { needsRelationship, relationshipFields } from './relationship.mts';
import {
  careReceiverNote,
  offeredRoles,
  roleHints,
  roleLabel,
  type CareReceiverPlace,
} from './team-rules.mts';
import { Field } from './ui/Field';
import { FormDialog } from './ui/FormDialog';

export function MemberRoleDialog({
  member,
  place,
  disabled,
  save,
  onError,
  onClose,
}: {
  member: Member;
  /** Why the care recipient's place is taken by someone else; null while it is open. */
  place: CareReceiverPlace;
  disabled: boolean;
  /** Sends the change; resolves true once it went through. */
  save: (body: { role: string; relationLabel?: string }) => Promise<boolean>;
  onError: (message: string) => void;
  onClose: () => void;
}) {
  const name = useId();
  const [role, setRole] = useState<string>(member.role),
    [relation, setRelation] = useState(
      needsRelationship(member.role) ? (member.relationLabel ?? '') : '',
    );
  const unchanged =
    role === member.role &&
    (!needsRelationship(role) || relation.trim() === (member.relationLabel ?? ''));
  return (
    <FormDialog
      heading={'Change role: ' + member.name}
      dirty={!unchanged}
      close={onClose}
      send={() => save({ role, ...relationshipFields(role, relation) })}
      confirmLabel="Save role"
      disabled={disabled || unchanged}
      onError={onError}
    >
      <fieldset className="segmented segmented-stack" disabled={disabled}>
        <legend>Role</legend>
        {offeredRoles(place, member.role).map((x) => (
          <label key={x} className={role === x ? 'segment selected' : 'segment'}>
            <input
              type="radio"
              name={name}
              value={x}
              checked={role === x}
              onChange={() => setRole(x)}
            />
            <span className="segment-text">
              <strong>{roleLabel(x)}</strong>
              <small>{roleHints[x]}</small>
            </span>
          </label>
        ))}
      </fieldset>
      {place && member.role !== 'CARE_RECIPIENT' && (
        <p className="muted segmented-hint">{careReceiverNote(place)}</p>
      )}
      {needsRelationship(role) && (
        <Field label="Relationship to recipient">
          {(control) => (
            <input
              {...control}
              required
              maxLength={100}
              value={relation}
              disabled={disabled}
              onChange={(e) => setRelation(e.target.value)}
            />
          )}
        </Field>
      )}
    </FormDialog>
  );
}
