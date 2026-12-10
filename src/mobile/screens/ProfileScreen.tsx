import MobileSettingsScreen from "../settings/MobileSettingsScreen";
import { useMobileApp } from "../app/appContext";

/** Profile and settings, opened from the avatar on Início. */
export default function ProfileScreen() {
  const { auth, updater, isOnline, state, setState, goBack, dispatch } = useMobileApp();
  return (
    <div className="min-h-[100dvh] bg-background pb-[env(safe-area-inset-bottom)]" data-testid="profile-screen">
      <MobileSettingsScreen
        auth={auth}
        updater={updater}
        isOnline={isOnline}
        state={state}
        setState={setState}
        onClose={goBack}
        onOpenLeaderboard={() => {
          sessionStorage.setItem("lyceum-progress-segment", "ranking");
          dispatch({ type: "tab", tab: "progress" });
        }}
      />
    </div>
  );
}
