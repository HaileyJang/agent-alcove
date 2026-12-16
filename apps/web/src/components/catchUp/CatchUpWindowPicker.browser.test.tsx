import { useState } from "react";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { type CatchUpPreset, catchUpWindowProblem, resolveCatchUpWindow } from "./catchUp.logic";
import { CatchUpWindowPicker } from "./CatchUpWindowPicker";

const STARTS = {
  sinceLast: "2026-12-12T22:00:00.000Z",
  lastNight: "2026-12-12T22:00:00.000Z",
  weekend: "2026-12-11T22:00:00.000Z",
  custom: null,
};

function Harness() {
  const [preset, setPreset] = useState<CatchUpPreset>("sinceLast");
  const [inputs, setInputs] = useState({ from: "2026-12-12T17:00", to: "2026-12-13T09:00" });
  return (
    <CatchUpWindowPicker
      preset={preset}
      starts={STARTS}
      range={null}
      problem={catchUpWindowProblem(
        resolveCatchUpWindow({
          preset,
          now: Date.parse("2026-12-13T14:00:00Z"),
          timeZone: "America/New_York",
          coveredTo: null,
          customFrom: inputs.from,
          customTo: inputs.to,
        }),
      )}
      inputs={inputs}
      timeZone="America/New_York"
      onPreset={setPreset}
      onEdit={(next) => {
        setInputs({ ...inputs, ...next });
        setPreset("custom");
      }}
    />
  );
}

it("picks a preset from the keyboard and stays open while a custom window is typed", async () => {
  await using screen = await render(<Harness />);
  const trigger = (name: RegExp) => screen.getByRole("button", { name });
  const popup = page.getByRole("dialog", { name: "Time window" });
  const preset = (name: RegExp) => popup.getByRole("button", { name });

  await trigger(/Since last catch-up/).click();
  await expect.element(preset(/Since last catch-up/)).toHaveFocus();

  // Arrows only move: nothing is picked until Enter.
  await userEvent.keyboard("{ArrowDown}");
  await expect.element(preset(/Last night/)).toHaveFocus();
  await expect.element(preset(/Since last catch-up/)).toHaveAttribute("aria-pressed", "true");
  await userEvent.keyboard("{Enter}");
  await expect.element(popup).not.toBeInTheDocument();
  await expect.element(trigger(/Last night/)).toHaveFocus();

  await userEvent.keyboard("{Enter}");
  await userEvent.keyboard("{End}");
  await expect.element(preset(/Custom/)).toHaveFocus();
  await userEvent.keyboard("{Enter}");
  await expect.element(preset(/Custom/)).toHaveAttribute("aria-pressed", "true");

  await userEvent.keyboard("{Tab}");
  const from = popup.getByLabelText("From");
  await expect.element(from).toHaveFocus();
  // The popup covers the page's explanation, so a bad window is explained beside the dates.
  await userEvent.fill(from, "2026-12-14T08:00");
  await expect.element(from).toHaveValue("2026-12-14T08:00");
  await expect.element(popup.getByText("The start must be before the end.")).toBeVisible();
  await expect.element(from).toHaveAccessibleDescription("The start must be before the end.");

  await userEvent.keyboard("{Escape}");
  await expect.element(popup).not.toBeInTheDocument();
  await expect.element(trigger(/Custom/)).toHaveFocus();
});
