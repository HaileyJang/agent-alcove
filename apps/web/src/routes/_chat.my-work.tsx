import { createFileRoute } from "@tanstack/react-router";

import { MyWorkPage } from "../components/myWork/MyWorkPage";

export const Route = createFileRoute("/_chat/my-work")({
  component: MyWorkPage,
});
