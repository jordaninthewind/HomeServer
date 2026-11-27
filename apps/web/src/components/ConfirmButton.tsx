import { useEffect, useState, type ReactNode } from "react";

const DISARM_MS = 4_000;

interface Props {
  children: ReactNode;
  /** Shown after the first click; a second click runs `onConfirm`. */
  confirmLabel: ReactNode;
  onConfirm: () => void;
  disabled?: boolean;
  className?: string;
  title?: string;
}

/**
 * A button that needs two clicks: the first arms it (it turns red and asks to
 * confirm), the second acts. It disarms itself after a few seconds.
 */
export function ConfirmButton({ children, confirmLabel, onConfirm, disabled, className = "btn", title }: Props) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), DISARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);

  useEffect(() => {
    if (disabled) setArmed(false);
  }, [disabled]);

  return (
    <button
      type="button"
      className={`${className}${armed ? " btn--danger" : ""}`}
      disabled={disabled}
      title={title}
      onClick={() => {
        if (!armed) return setArmed(true);
        setArmed(false);
        onConfirm();
      }}
      onBlur={() => setArmed(false)}
    >
      {armed ? confirmLabel : children}
    </button>
  );
}
