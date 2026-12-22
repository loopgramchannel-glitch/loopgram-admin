import { createFileRoute, redirect } from "@tanstack/react-router";

// The "You" page was removed; old links go home.
export const Route = createFileRoute("/you")({
  // Prebuilt as a static file: the move to Home happens in the browser, not on a server.
  ssr: false,
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
