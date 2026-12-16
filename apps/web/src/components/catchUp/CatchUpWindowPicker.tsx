import { scheduleTimeZoneLabel } from "@t3tools/client-runtime/scheduled-task-time-zone";
import { CATCH_UP_MAX_WINDOW_DAYS } from "@t3tools/contracts";
import { msg, T, useGT, useMessages } from "gt-react";
import { CalendarIcon, ChevronDownIcon } from "lucide-react";
import { useId, useState } from "react";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "~/components/ui/popover";
import { Separator } from "~/components/ui/separator";
import { Toggle, ToggleGroup } from "~/components/ui/toggle-group";
import { useClientSettings } from "~/hooks/useSettings";
import { formatDateTimeTimestamp } from "~/timestampFormat";

import { CATCH_UP_PRESETS, type CatchUpPreset, type CatchUpWindowProblem } from "./catchUp.logic";
import { CatchUpRange } from "./CatchUpReport";

const PRESET_LABELS = {
  sinceLast: msg("Since last catch-up"),
  lastNight: msg("Last night"),
  weekend: msg({ context: "preset: from Friday evening until now" })`Weekend`,
  custom: msg({ context: "preset: a time window the user enters" })`Custom`,
} satisfies Record<CatchUpPreset, unknown>;

const isCatchUpPreset = (value: unknown): value is CatchUpPreset =>
  CATCH_UP_PRESETS.some((preset) => preset === value);

function PresetStart({ start, timeZone }: { start: string; timeZone: string }) {
  const gt = useGT();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  return gt({
    context: "where a time window starts",
  })`from ${{ start: formatDateTimeTimestamp(start, timestampFormat, timeZone) }}`;
}

/** Why a window cannot be caught up on, in words. */
export function CatchUpWindowProblemText({ problem }: { problem: CatchUpWindowProblem }) {
  const gt = useGT();
  if (problem === "tooLong") {
    return gt`A catch-up covers at most ${{ days: CATCH_UP_MAX_WINDOW_DAYS }} days. Pick a shorter window.`;
  }
  return problem === "empty"
    ? gt`The start must be before the end.`
    : gt`Enter a start and an end.`;
}

/**
 * One button that names the chosen window and opens the presets and the two dates. Picking a
 * preset closes it; Custom and the dates leave it open, since the dates are still to be typed.
 */
export function CatchUpWindowPicker({
  preset,
  starts,
  range,
  problem,
  inputs,
  timeZone,
  onPreset,
  onEdit,
}: {
  preset: CatchUpPreset;
  /** Where each preset's window starts as of now; null for the custom one. */
  starts: Readonly<Record<CatchUpPreset, string | null>>;
  /** The chosen window; null when the two dates do not name one. */
  range: { readonly from: string; readonly to: string } | null;
  /** What is wrong with the chosen window. Shown beside the dates: the popup covers the page's. */
  problem: CatchUpWindowProblem | null;
  /** The From and To inputs: wall-clock times in the zone. */
  inputs: { readonly from: string; readonly to: string };
  timeZone: string;
  onPreset: (preset: CatchUpPreset) => void;
  onEdit: (next: { readonly from?: string; readonly to?: string }) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const fromId = useId();
  const toId = useId();
  const problemId = useId();
  const describedBy = problem === null ? undefined : problemId;
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" size="sm" className="min-w-0 shrink" />}>
        <CalendarIcon aria-hidden />
        <span className="truncate @4xl/catch-up:shrink-0">{m(PRESET_LABELS[preset])}</span>
        {range === null ? null : (
          <span className="hidden truncate font-normal text-muted-foreground @4xl/catch-up:inline">
            <CatchUpRange from={range.from} to={range.to} timeZone={timeZone} />
          </span>
        )}
        <ChevronDownIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup align="start" padding="compact" aria-label={gt`Time window`}>
        <div className="flex flex-col gap-2">
          <ToggleGroup
            aria-label={gt`Time window`}
            variant="default"
            size="sm"
            orientation="vertical"
            className="w-full flex-col"
            value={[preset]}
            onValueChange={(next) => {
              // Pressing the chosen preset again un-presses it: that keeps it and closes.
              const picked = isCatchUpPreset(next[0]) ? next[0] : preset;
              if (picked !== preset) onPreset(picked);
              if (picked !== "custom") setOpen(false);
            }}
          >
            {CATCH_UP_PRESETS.map((value) => {
              const start = starts[value];
              return (
                <Toggle key={value} value={value}>
                  <span className="flex w-full items-center justify-between gap-6">
                    {m(PRESET_LABELS[value])}
                    {start === null ? null : (
                      <span className="text-xs font-normal text-muted-foreground">
                        <PresetStart start={start} timeZone={timeZone} />
                      </span>
                    )}
                  </span>
                </Toggle>
              );
            })}
          </ToggleGroup>
          <Separator />
          <div className="grid grid-cols-[auto_1fr] items-center gap-x-2 gap-y-1.5 px-1.5">
            <Label htmlFor={fromId}>
              <T context="start of a time window">From</T>
            </Label>
            <Input
              id={fromId}
              type="datetime-local"
              nativeInput
              size="sm"
              className="w-52"
              aria-describedby={describedBy}
              value={inputs.from}
              onChange={(event) => onEdit({ from: event.target.value })}
            />
            <Label htmlFor={toId}>
              <T context="end of a time window">To</T>
            </Label>
            <div className="flex items-center gap-2">
              <Input
                id={toId}
                type="datetime-local"
                nativeInput
                size="sm"
                className="w-52"
                aria-describedby={describedBy}
                value={inputs.to}
                onChange={(event) => onEdit({ to: event.target.value })}
              />
              <span className="text-xs text-muted-foreground">
                {scheduleTimeZoneLabel(timeZone) ?? timeZone}
              </span>
            </div>
          </div>
          {problem === null ? null : (
            // No wider than the dates above it: a long sentence wraps instead of stretching the popup.
            <p id={problemId} className="w-0 min-w-full px-1.5 text-xs text-warning-foreground">
              <CatchUpWindowProblemText problem={problem} />
            </p>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
