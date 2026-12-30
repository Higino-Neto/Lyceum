import { FormEvent, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { ArrowRight, BookOpen, LogIn, Mail } from "lucide-react";
import toast from "react-hot-toast";
import {
  AuthField,
  AuthShell,
  authButtonClasses,
  authInputClasses,
} from "../components/auth/AuthShell";
import { ProviderButtons } from "../components/auth/ProviderButtons";
import { PasswordField } from "../components/auth/PasswordField";
import { signIn } from "../utils/auth";
import { InfoHint } from "../components/ui/Tip";
import { useTranslation } from "../i18n";

interface LocationState {
  from?: string;
}

export default function SignIn() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);

  const enterApp = () => navigate((location.state as LocationState | null)?.from || "/", { replace: true });

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

    setLoading(true);
    try {
      await signIn(email, password);
      toast.success(t("auth:signIn.success"));
      enterApp();
    } catch (error) {
      toast.error((error instanceof Error && error.message) || t("auth:signIn.error"));
    } finally {
      setLoading(false);
    }
  }

  return (
    <AuthShell
      icon={LogIn}
      titleKey="auth:signIn.title"
      subtitleKey="auth:signIn.subtitle"
      footer={
        <>
          {t("auth:signIn.noAccount")}{" "}
          <Link to="/signup" className="text-primary transition hover:text-primary">
            {t("auth:signIn.createAccount")}
          </Link>
        </>
      }
    >
      <ProviderButtons onSignedIn={enterApp} />
      <form onSubmit={handleSubmit} className="space-y-4">
        <AuthField label={t("auth:fields.email")}>
          <div className="relative">
            <Mail
              size={17}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-foreground-subtle"
            />
            <input
              type="email"
              placeholder={t("auth:fields.emailPlaceholder")}
              required
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className={`${authInputClasses} pl-10`}
            />
          </div>
        </AuthField>

        <div className="space-y-2">
          <PasswordField
            label={t("auth:fields.password")}
            autoComplete="current-password"
            value={password}
            onChange={setPassword}
          />
          <div className="flex justify-end">
            <Link
              to="/forgot-password"
              className="text-xs font-medium text-primary transition hover:text-primary"
            >
              {t("auth:signIn.forgotPassword")}
            </Link>
          </div>
        </div>

        <button type="submit" disabled={loading} className={authButtonClasses}>
          {loading ? t("auth:signIn.submitting") : t("auth:signIn.submit")}
          <ArrowRight size={17} />
        </button>

        <div className="flex items-center justify-center gap-1">
          <Link to="/library" className="inline-flex items-center gap-2 rounded-sm px-2 py-1 text-sm font-medium text-foreground-muted transition hover:text-foreground">
            <BookOpen size={15} />
            {t("auth:signIn.withoutAccount")}
          </Link>
          <InfoHint text={t("auth:signIn.withoutAccountHint")} />
        </div>
      </form>
    </AuthShell>
  );
}
