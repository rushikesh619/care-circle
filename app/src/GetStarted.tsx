// What a signed-in person with no care circle sees first: the two ways in, and the screen that
// waits with them while an administrator answers a join request.
import type { MouseEventHandler } from 'react';
import { Loader } from './Brand';
import { OptionCard } from './ui/OptionCard';

/** The first choice: join a circle that exists, or start one. */
export function GetStarted({
  disabled,
  onJoin,
  onCreate,
  onCheck,
}: {
  disabled: boolean;
  onJoin: () => void;
  onCreate: () => void;
  /** Looks again for circles this account already belongs to. */
  onCheck: MouseEventHandler<HTMLButtonElement>;
}) {
  return (
    <article className="card login get-started">
      <h1>How would you like to get started?</h1>
      <p className="muted">
        A care circle is the private space where one person’s care is organised: their medicines,
        visits and documents, and the family and caregivers who help.
      </p>
      <div className="option-cards">
        <OptionCard
          icon="mail"
          title="I have an invitation"
          detail="Join a circle that someone has already set up, with the code they sent you."
          disabled={disabled}
          onClick={onJoin}
        />
        <OptionCard
          icon="people"
          title="Start a new care circle"
          detail="For yourself or for someone you care for. You invite the family and caregivers."
          disabled={disabled}
          onClick={onCreate}
        />
      </div>
      <p className="get-started-check">
        Already added to a circle?{' '}
        <button type="button" className="link-button" disabled={disabled} onClick={onCheck}>
          Check again
        </button>
      </p>
    </article>
  );
}

/**
 * Shown after a join request that an administrator has to approve. The app looks for the
 * person's circles again every 30 seconds and whenever the window is returned to, so the
 * circle opens by itself once they are approved; nothing here has to be pressed.
 */
export function WaitingForApproval({
  disabled,
  onCheck,
  onAnotherCode,
}: {
  disabled: boolean;
  onCheck: MouseEventHandler<HTMLButtonElement>;
  /** Leaves the waiting screen to enter another invitation code. */
  onAnotherCode: () => void;
}) {
  return (
    <article className="card login waiting-card">
      <Loader label="Waiting for an administrator" />
      <h1>Your request has been sent</h1>
      <p>
        An administrator of the care circle has to approve it. This page keeps checking and opens
        your circle as soon as they do. You can also close it and sign in again later.
      </p>
      <p className="muted">
        Nothing after a while? Ask the person who invited you to look under Join requests on their
        Team page.
      </p>
      <div className="waiting-actions">
        <button type="button" className="link-button" disabled={disabled} onClick={onCheck}>
          Check now
        </button>
        <button type="button" className="link-button" disabled={disabled} onClick={onAnotherCode}>
          Use a different invitation
        </button>
      </div>
    </article>
  );
}
