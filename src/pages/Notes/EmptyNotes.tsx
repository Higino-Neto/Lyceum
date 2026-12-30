import { useNavigate } from "react-router-dom";
import { BookOpen, Highlighter, NotebookPen, Plus, Search, TextSelect } from "lucide-react";
import WelcomePanel, { WelcomeAction } from "../../components/ui/WelcomePanel";
import { useTranslation } from "../../i18n";

/** Before the first note: how notes come to be. */
export function EmptyNotes({ onNew }: { onNew?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-10 sm:px-10">
      <WelcomePanel
        icon={<NotebookPen size={28} strokeWidth={1.75} />}
        title={t("notes:page.welcome.title")}
        actions={(
          <>
            <WelcomeAction primary icon={<BookOpen size={16} />} onClick={() => navigate("/library")}>{t("notes:page.welcome.openBook")}</WelcomeAction>
            {onNew && <WelcomeAction icon={<Plus size={16} />} onClick={onNew}>{t("notes:notebook.newNote")}</WelcomeAction>}
          </>
        )}
        steps={[
          { icon: <TextSelect size={16} />, title: t("notes:page.welcome.step1"), body: t("notes:page.welcome.step1Body") },
          { icon: <Highlighter size={16} />, title: t("notes:page.welcome.step2"), body: t("notes:page.welcome.step2Body") },
          { icon: <Search size={16} />, title: t("notes:page.welcome.step3"), body: t("notes:page.welcome.step3Body") },
        ]}
      />
    </div>
  );
}
