import { CircleCheck } from "lucide-react";
import { useTranslation } from "../../../../i18n";

/** On a book of a device that the library has too. */
export default function OwnedMark({ className = "" }: { className?: string }) {
  const { t } = useTranslation();
  const label = t("library:usb.inLibrary");
  return (
    <span title={label} aria-label={label} role="img" className={`shrink-0 text-success ${className}`}>
      <CircleCheck size={15} strokeWidth={2.25} aria-hidden />
    </span>
  );
}
