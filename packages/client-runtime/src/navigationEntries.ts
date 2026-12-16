import { msg } from "gt-i18n";

export const OPTIONAL_NAVIGATION_ENTRIES = [
  "myWork",
  "reviewFactory",
  "catchUp",
  "pullRequests",
  "issues",
  "usage",
] as const;

export const NAVIGATION_ENTRY_LABELS = {
  myWork: msg("My work"),
  reviewFactory: msg("Review factory"),
  catchUp: msg("Catch up"),
  pullRequests: msg("Pull requests"),
  issues: msg({ context: "sidebar link to the list of issues" })`Issues`,
  usage: msg("Usage"),
};
