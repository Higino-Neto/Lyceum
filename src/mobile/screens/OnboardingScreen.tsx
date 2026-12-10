import { BookOpen, Check, FolderSearch, Languages, UserRound } from "lucide-react";
import { useState } from "react";
import { useLanguage, useTranslation } from "../../i18n";
import { useMobileApp } from "../app/appContext";
import { enableDeviceAccess } from "../sources/SourcesScreen";
import { Button, Chip } from "../ui/components";
import { completeOnboarding } from "./onboardingState";

type Step = "welcome" | "language" | "books" | "account";
const STEPS: Step[] = ["welcome", "language", "books", "account"];

/** First run: four short steps, every one skippable. */
export default function OnboardingScreen() {
  const { t } = useTranslation();
  const { language, options, changeLanguage } = useLanguage();
  const { dispatch, navigate, importer } = useMobileApp();
  const [step, setStep] = useState<Step>("welcome");
  const [granting, setGranting] = useState(false);
  const index = STEPS.indexOf(step);

  const finish = (then?: () => void) => {
    completeOnboarding();
    dispatch({ type: "reset", route: { name: "tabs", tab: "home" } });
    then?.();
  };
  const next = () => (index < STEPS.length - 1 ? setStep(STEPS[index + 1]) : finish());

  return (
    <div className="m-app flex min-h-[100dvh] flex-col px-6 pb-[max(24px,env(safe-area-inset-bottom))] pt-[max(28px,env(safe-area-inset-top))]" data-testid="onboarding">
      <div className="flex items-center justify-between">
        <div className="flex gap-1.5" aria-hidden="true">{STEPS.map((item, position) => <span key={item} className={`h-1.5 rounded-full ${position <= index ? "w-6 bg-primary" : "w-3 bg-border"}`} />)}</div>
        <button type="button" className="m-btn m-btn--ghost m-btn--sm" onClick={() => finish()}>{t("mobile:m3.onboarding.skip")}</button>
      </div>

      <div key={step} className="m-route-enter flex flex-1 flex-col justify-center">
        {step === "welcome" && <>
          <span className="grid h-16 w-16 place-items-center rounded-3xl bg-primary text-primary-foreground"><BookOpen size={30} /></span>
          <h1 className="m-display mt-6">{t("mobile:m3.onboarding.welcomeTitle")}</h1>
          <p className="m-body mt-3 text-foreground-muted">{t("mobile:m3.onboarding.welcomeBody")}</p>
        </>}
        {step === "language" && <>
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary-muted text-primary"><Languages size={26} /></span>
          <h1 className="m-display mt-6">{t("mobile:m3.onboarding.languageTitle")}</h1>
          <p className="m-body mt-3 text-foreground-muted">{t("mobile:m3.onboarding.languageBody")}</p>
          <div className="mt-6 flex flex-wrap gap-2">
            {options.map((option) => <Chip key={option.code} selected={language === option.code} icon={language === option.code ? Check : undefined} onClick={() => { void changeLanguage(option.code); }}>{option.label}</Chip>)}
          </div>
        </>}
        {step === "books" && <>
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary-muted text-primary"><FolderSearch size={26} /></span>
          <h1 className="m-display mt-6">{t("mobile:m3.onboarding.booksTitle")}</h1>
          <p className="m-body mt-3 text-foreground-muted">{t("mobile:m3.sources.accessBody")}</p>
          <ul className="m-caption mt-4 list-disc space-y-1 pl-5">
            <li>{t("mobile:m3.sources.accessPoint1")}</li>
            <li>{t("mobile:m3.sources.accessPoint2")}</li>
            <li>{t("mobile:m3.sources.accessPoint3")}</li>
          </ul>
        </>}
        {step === "account" && <>
          <span className="grid h-14 w-14 place-items-center rounded-2xl bg-primary-muted text-primary"><UserRound size={26} /></span>
          <h1 className="m-display mt-6">{t("mobile:m3.onboarding.accountTitle")}</h1>
          <p className="m-body mt-3 text-foreground-muted">{t("mobile:m3.onboarding.accountBody")}</p>
        </>}
      </div>

      <div className="space-y-2">
        {step === "books" ? <>
          <Button block disabled={granting} onClick={async () => {
            setGranting(true);
            const granted = await enableDeviceAccess().catch(() => false);
            setGranting(false);
            if (granted) { completeOnboarding(); dispatch({ type: "reset", route: { name: "tabs", tab: "home" } }); navigate({ name: "sources" }); }
          }} data-testid="onboarding-grant">{t("mobile:m3.sources.accessButton")}</Button>
          <Button block variant="ghost" onClick={() => finish(() => { void importer.pickFiles(); })}>{t("mobile:m3.home.pickFiles")}</Button>
          <Button block variant="ghost" onClick={next}>{t("mobile:m3.onboarding.later")}</Button>
        </> : step === "account" ? <>
          <Button block onClick={() => finish(() => navigate({ name: "profile" }))}>{t("mobile:m3.onboarding.signIn")}</Button>
          <Button block variant="ghost" onClick={() => finish()}>{t("mobile:m3.onboarding.withoutAccount")}</Button>
        </> : (
          <Button block onClick={next} data-testid="onboarding-next">{t("mobile:m3.onboarding.next")}</Button>
        )}
      </div>
    </div>
  );
}
