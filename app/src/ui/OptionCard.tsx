// One of a few ways forward, as a large button: an icon, what the option is, and one line on
// what choosing it leads to. The title is the button's name and the line its description, so
// a screen reader says "I have an invitation, button", then the detail.
import { useId } from 'react';
import { Icon, type IconName } from './Icon';

export function OptionCard({
  icon,
  title,
  detail,
  disabled,
  onClick,
}: {
  icon: IconName;
  title: string;
  detail: string;
  disabled?: boolean | undefined;
  onClick: () => void;
}) {
  const id = useId();
  return (
    <button
      type="button"
      className="option-card"
      aria-labelledby={id + '-title'}
      aria-describedby={id + '-detail'}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="option-card-icon">
        <Icon name={icon} size={24} />
      </span>
      <span className="option-card-text">
        <strong id={id + '-title'}>{title}</strong>
        <span id={id + '-detail'}>{detail}</span>
      </span>
      <span className="option-card-go">
        <Icon name="forward" size={20} />
      </span>
    </button>
  );
}
