import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  ready: true,
  user: null as { email: string } | null,
  role: null as string | null,
}));
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ ...state, settings: null }) }));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children, ...props }: React.PropsWithChildren<{ to: string }>) => <a href={to} {...props}>{children}</a>,
}));
import { MoreMenu } from "@/components/MoreMenu";

afterEach(cleanup);
beforeEach(() => { state.ready = true; state.user = null; state.role = null; });
const open = () => { render(<MoreMenu />); fireEvent.click(screen.getByRole("button", { name: /^(More|Account settings and more)$/ })); };

it("does not expose Creator Studio to a guest", () => {
  open();
  expect(screen.queryByRole("menuitem", { name: "Creator Studio" })).toBeNull();
});
it("does not expose Creator Studio to an ordinary signed-in member", () => {
  state.user = { email: "member@example.com" }; state.role = "user";
  open();
  expect(screen.queryByRole("menuitem", { name: "Creator Studio" })).toBeNull();
});
it("exposes Creator Studio to the verified owner", () => {
  state.user = { email: "owner@example.com" }; state.role = "owner";
  open();
  expect(screen.getByRole("menuitem", { name: "Creator Studio" }).getAttribute("href")).toBe("/studio");
});
it("shows a guest no sign-in or account link", () => {
  open();
  expect(screen.queryByRole("menuitem", { name: "Sign in" })).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Account settings" })).toBeNull();
  expect(screen.queryByText("Guest")).toBeNull();
  expect(screen.queryByRole("menuitem", { name: "Cookie & privacy settings" })).toBeNull();
});
it("keeps Account settings for a signed-in account", () => {
  state.user = { email: "owner@example.com" }; state.role = "owner";
  open();
  expect(screen.getByRole("menuitem", { name: "Account settings" }).getAttribute("href")).toBe("/settings");
});
