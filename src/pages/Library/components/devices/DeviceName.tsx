import { useRef } from "react";
import type { LibraryDevice } from "../../../../types/DeviceTypes";

/** The name of a device, or the field to change it. `null` is giving up. */
export default function DeviceName({ device, editing, onFinish, label, className = "" }: {
  device: LibraryDevice;
  editing: boolean;
  onFinish: (name: string | null) => void;
  label: string;
  className?: string;
}) {
  // Leaving the field after Enter or Esc must not answer twice.
  const doneRef = useRef(false);
  if (!editing) {
    doneRef.current = false;
    return <span className={`truncate ${className}`} title={device.name}>{device.name}</span>;
  }
  const finish = (name: string | null) => {
    if (doneRef.current) return;
    doneRef.current = true;
    onFinish(name);
  };
  return (
    <input
      autoFocus
      type="text"
      defaultValue={device.name}
      maxLength={60}
      aria-label={label}
      onFocus={(event) => event.currentTarget.select()}
      onClick={(event) => event.stopPropagation()}
      onBlur={(event) => finish(event.currentTarget.value)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") finish(event.currentTarget.value);
        if (event.key === "Escape") finish(null);
      }}
      className={`min-w-0 rounded-sm border border-border-strong bg-surface px-1.5 py-0.5 text-foreground focus:outline-none ${className}`}
    />
  );
}
