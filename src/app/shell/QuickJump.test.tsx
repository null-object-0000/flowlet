import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { QuickJump } from "./QuickJump";

vi.mock("../../features/exposed-models/useModels", () => ({
  useRouteCandidates: () => ({ data: ["1017", "1214", "1214"].map(version => ({
    virtual_model_id: "deepseek-v4.1-flash",
    upstream_model: "deepseek-v4.1-flash-" + version,
  })) }),
}));

vi.mock("../../features/channel-accounts/useAccounts", () => ({ useAccounts: () => ({ data: [{ id: "one", name: "team", api_key: "never-show" }] }) }));
vi.mock("../../features/channel-accounts/useChannelPresets", () => ({ useChannelPresets: () => ({ data: [] }) }));
function Location() {
  const { pathname, search } = useLocation();
  return <output>{pathname}{search}</output>;
}

it("matches the configured snapshot once and opens its canonical model", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><QuickJump routes={[{ to: "/models", label: "模型服务", icon: null }]} /><Location /></MemoryRouter>);
  await user.keyboard("{Control>}k{/Control}");
  const input = await screen.findByRole("combobox");
  await user.type(input, "1214");
  expect(screen.getAllByRole("option")).toHaveLength(1);
  expect(screen.getByRole("option")).toHaveTextContent("deepseek-v4.1-flash");
  expect(screen.getByRole("option")).toHaveTextContent("deepseek-v4.1-flash-1214");
  await user.keyboard("{Enter}");
  expect(screen.getByText("/models?model=deepseek-v4.1-flash")).toBeInTheDocument();
});

it("only shows available destinations and closes without navigating", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><QuickJump routes={[{ to: "/logs", label: "请求日志", icon: null }]} /><Location /></MemoryRouter>);
  await user.click(screen.getByRole("button", { name: "快速跳转" }));
  expect(screen.getAllByRole("option")).toHaveLength(1);
  await user.keyboard("{Escape}");
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  expect(screen.getByText("/")).toBeInTheDocument();
});

it("finds an account by name without rendering its key and filters failed requests", async () => {
  const user = userEvent.setup();
  render(<MemoryRouter><QuickJump routes={[{ to: "/", label: "运行概览", icon: null }, { to: "/logs", label: "请求日志", icon: null }]} /><Location /></MemoryRouter>);
  await user.keyboard("{Control>}k{/Control}");
  const input = await screen.findByRole("combobox");
  await user.type(input, "team");
  expect(screen.getByRole("option")).toHaveTextContent("team");
  expect(document.body.textContent).not.toContain("never-show");
  await user.clear(input);
  await user.type(input, "error{Enter}");
  expect(screen.getByText("/logs?status=error")).toBeInTheDocument();
});
