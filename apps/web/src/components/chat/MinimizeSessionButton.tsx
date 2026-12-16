import { useGT } from "gt-react";
import { MinusIcon } from "lucide-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

/** Puts a spawned session away without stopping it; its chip in the agent dock reopens it. */
export function MinimizeSessionButton(props: { readonly onMinimize: () => void }) {
  const gt = useGT();
  return (
    <SharedTooltipTrigger
      render={
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label={gt({ context: "verb, puts a spawned agent session away" })`Minimize`}
          data-minimize-session="true"
          onClick={props.onMinimize}
        >
          <MinusIcon />
        </Button>
      }
      label={gt`Minimize to the agent dock`}
      side="bottom"
    />
  );
}
