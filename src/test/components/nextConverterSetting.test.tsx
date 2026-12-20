import { fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { PluginsSettingsPanel } from "../../components/settings/SettingsPanels";
import { selectedEngine } from "../../features/conversion/converterEngine";
import { renderWithProviders } from "../helpers/renderWithProviders";

afterEach(() => {
  localStorage.clear();
});

it("offers the new converter when the build has it, off until it is turned on", async () => {
  (window as unknown as { api: object }).api = { ...window.api, hasNextConverter: () => Promise.resolve(true) };
  renderWithProviders(<PluginsSettingsPanel />);
  const toggle = await screen.findByRole("switch", { name: /novo conversor|new converter/i });
  expect(toggle).toHaveAttribute("aria-checked", "false");
  expect(selectedEngine()).toEqual({});
  fireEvent.click(toggle);
  await waitFor(() => expect(selectedEngine()).toEqual({ engine: "next" }));
});
