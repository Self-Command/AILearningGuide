// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CloudProviderSettings } from "./CloudProviderSettings";
import { secretStore } from "@app/platform";

vi.mock("@app/platform", async () => {
  const actual = await vi.importActual<typeof import("@app/platform")>("@app/platform");
  return { ...actual, secretStore: vi.fn() };
});

describe("CloudProviderSettings on the web", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(secretStore).mockReset();
  });

  it("saves an API key through the secret store", async () => {
    // The real Web store, but reached through the mocked getter so the test does not depend on
    // which platform the getter memoised first in this worker.
    vi.mocked(secretStore).mockReturnValue({
      set: vi.fn(async (provider, secret) => localStorage.setItem(`secret:${provider}`, secret)),
      get: vi.fn(async () => null),
      delete: vi.fn(async (provider) => localStorage.removeItem(`secret:${provider}`)),
      has: vi.fn(async (provider) => localStorage.getItem(`secret:${provider}`) !== null),
    });

    render(<CloudProviderSettings />);
    const keyInput = screen.getByLabelText("API key") as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: "sk-test-123" } });
    fireEvent.click(screen.getByRole("button", { name: /store securely/i }));

    await waitFor(() => expect(localStorage.getItem("secret:openai")).toBe("sk-test-123"));
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/stored/i));
  });

  it("reads an already-stored key through the secret store on mount", async () => {
    vi.mocked(secretStore).mockReturnValue({
      set: vi.fn(),
      get: vi.fn(async () => null),
      delete: vi.fn(),
      has: vi.fn(async () => true),
    });

    render(<CloudProviderSettings />);
    await waitFor(() => expect(screen.getByRole("button", { name: /remove key/i })).toBeTruthy());
    expect(vi.mocked(secretStore).mock.results[0]?.value.has).toHaveBeenCalledWith("openai");
  });

  it("tells web users where their key is stored", async () => {
    vi.mocked(secretStore).mockReturnValue({
      set: vi.fn(),
      get: vi.fn(async () => null),
      delete: vi.fn(),
      has: vi.fn(async () => false),
    });
    render(<CloudProviderSettings />);
    const notice = screen.getAllByRole("note").find((el) => /Any script running in this browser/.test(el.textContent ?? ""));
    expect(notice?.textContent).toBe(
      "Keys are stored in this browser's local storage. Any script running in this browser can read them. The desktop app keeps keys in your system keychain.",
    );
  });
});
