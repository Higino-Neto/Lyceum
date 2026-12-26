import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { selectedEngine } from "../../features/conversion/converterEngine";
import { APP_SETTINGS_STORAGE_KEY } from "../../theme/appearance";
import { PluginsSettingsPanel } from "../../components/settings/SettingsPanels";
import { renderWithProviders } from "../helpers/renderWithProviders";

afterEach(() => localStorage.clear());

it("converts with the new engine unless the classic one is chosen", () => {
  expect(selectedEngine()).toEqual({ engine: "next" });
  localStorage.setItem(APP_SETTINGS_STORAGE_KEY, JSON.stringify({ converter: "classic" }));
  expect(selectedEngine()).toEqual({});
});

it("keeps the PDF Builder off until it is turned on in the beta features", async () => {
  renderWithProviders(<PluginsSettingsPanel />);
  const toggle = await screen.findByRole("switch", { name: /pdf builder/i });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  fireEvent.click(toggle);
  await waitFor(() => expect(toggle).toHaveAttribute("aria-checked", "true"));
});
