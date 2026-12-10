const KEY = "lyceum-mobile-onboarding-v3";

export function hasCompletedOnboarding() {
  try {
    return localStorage.getItem(KEY) === "done";
  } catch {
    return true;
  }
}

export function completeOnboarding() {
  localStorage.setItem(KEY, "done");
}
