import toast from "react-hot-toast";
import { translate } from "../../../i18n";

/** A toast with an "Undo" button; deletions in the notes are always undoable. */
export function toastWithUndo(message: string, onUndo: () => void) {
  toast((item) => (
    <span className="flex items-center gap-3 text-sm">
      {message}
      <button
        type="button"
        className="rounded-sm px-2 py-0.5 font-medium text-primary hover:bg-primary-muted"
        onClick={() => {
          toast.dismiss(item.id);
          onUndo();
        }}
      >
        {translate("notes:actions.undo")}
      </button>
    </span>
  ), { duration: 6000 });
}
