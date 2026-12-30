import type { ReactElement } from "react";
import { Loader2 } from "lucide-react";
import { Navigate, useLocation } from "react-router-dom";

interface ProtectedRouteProps {
  isLoggedIn: boolean | null;
  /** Where the app starts for who has no account, when this is the page it starts on. */
  startWithoutAccount?: string;
  children: ReactElement;
}

export default function ProtectedRoute({
  isLoggedIn,
  startWithoutAccount,
  children,
}: ProtectedRouteProps) {
  const location = useLocation();
  // The router gives this key only to the page the app starts on.
  const starting = location.key === "default";

  if (isLoggedIn === null) {
    return (
      <div className="h-screen bg-background w-full flex items-center justify-center">
        <Loader2 className="w-8 h-8 text-foreground-subtle animate-spin" />
      </div>
    );
  }

  // An account is optional: the app never starts by asking for one.
  if (!isLoggedIn && starting && startWithoutAccount) {
    return <Navigate to={startWithoutAccount} replace />;
  }

  if (!isLoggedIn) {
    return (
      <Navigate
        to="/signin"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }
  return children;
}
