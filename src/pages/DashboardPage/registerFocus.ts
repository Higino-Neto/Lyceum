const REGISTER_FORM_ID = "register-reading";

/** Takes the person to the form that logs a reading, ready to type. */
export function goToRegisterReading() {
  const form = document.getElementById(REGISTER_FORM_ID);
  if (!form) return;
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  form.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "center" });
  form.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
}

export { REGISTER_FORM_ID };
