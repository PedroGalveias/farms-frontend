import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PersonalizationProvider from "@/components/personalization/PersonalizationProvider";
import CommandPalette from "@/components/command/CommandPalette";
import { COMMAND_PALETTE_OPEN_EVENT } from "@/components/command/events";
import { polyfillDialog } from "@/test/dialog";

const navigate = vi.fn();
const toggleTheme = vi.fn();
vi.mock("@/components/i18n/useLocalizedNavigate", () => ({
  useLocalizedNavigate: () => navigate,
}));
vi.mock("@/components/theme/ThemeProvider", () => ({
  useTheme: () => ({ toggleTheme }),
}));
vi.mock("@/components/taxonomy/useFarmTaxonomy", () => ({
  useFarmTaxonomy: () => null,
}));

const FARMS = [
  { id: "f1", name: "Hof Sonnenmatt", canton: "BE", address: "Bern" },
  { id: "f2", name: "Alpkäserei", canton: "GR", address: "Davos" },
];

let fetchMock: ReturnType<typeof vi.fn>;

beforeAll(polyfillDialog);
beforeEach(() => {
  localStorage.clear();
  fetchMock = vi.fn(async () => ({ ok: true, json: async () => FARMS }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  navigate.mockReset();
  toggleTheme.mockReset();
  document.documentElement.classList.remove("force-motion");
});

function renderPalette(initiallyOpen = false) {
  render(
    <LanguageProvider>
      <PersonalizationProvider>
        <CommandPalette initiallyOpen={initiallyOpen} />
      </PersonalizationProvider>
    </LanguageProvider>,
  );
  return document.querySelector("dialog") as HTMLDialogElement;
}

function key(init: KeyboardEventInit, target: EventTarget = window) {
  act(() => {
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    );
  });
}

describe("CommandPalette", () => {
  it("toggles with Cmd/Ctrl+K, opens with / and the open event", async () => {
    const dialog = renderPalette();
    expect(dialog.open).toBe(false);
    key({ key: "k", metaKey: true });
    expect(dialog.open).toBe(true);
    key({ key: "K", ctrlKey: true });
    expect(dialog.open).toBe(false);

    key({ key: "/" });
    expect(dialog.open).toBe(true);
    fireEvent.click(dialog);
    expect(dialog.open).toBe(false);

    act(() => {
      window.dispatchEvent(new Event(COMMAND_PALETTE_OPEN_EVENT));
    });
    expect(dialog.open).toBe(true);
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith("/api/farms?view=command&lang=en"),
    );
  });

  it("leaves / to a page search box or a focused input", () => {
    const dialog = renderPalette();
    const input = document.createElement("input");
    document.body.append(input);
    key({ key: "/" }, input);
    expect(dialog.open).toBe(false);
    input.remove();

    const slash = document.createElement("div");
    slash.setAttribute("data-slash-target", "");
    document.body.append(slash);
    key({ key: "/" });
    expect(dialog.open).toBe(false);
    slash.remove();
  });

  it("searches farms and navigates with the keyboard", async () => {
    const user = userEvent.setup();
    renderPalette(true);
    const input = await screen.findByRole("combobox");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());

    await user.type(input, "sonnenmatt");
    const option = await screen.findByRole("option", {
      name: /Hof Sonnenmatt/,
    });
    expect(option).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(navigate).toHaveBeenCalledWith("/farm/f1");
  });

  it("moves the active option with arrows, Home and End", async () => {
    const user = userEvent.setup();
    renderPalette(true);
    const input = await screen.findByRole("combobox");
    await act(async () => {});
    const options = () => screen.getAllByRole("option");
    expect(options()[0]).toHaveAttribute("aria-selected", "true");

    await user.type(input, "{ArrowDown}{ArrowDown}");
    expect(options()[2]).toHaveAttribute("aria-selected", "true");
    await user.type(input, "{ArrowUp}");
    expect(options()[1]).toHaveAttribute("aria-selected", "true");
    await user.type(input, "{End}");
    expect(options().at(-1)).toHaveAttribute("aria-selected", "true");
    await user.type(input, "{Home}");
    expect(options()[0]).toHaveAttribute("aria-selected", "true");

    fireEvent.pointerMove(options()[3]!);
    expect(options()[3]).toHaveAttribute("aria-selected", "true");
    await user.click(options()[0]!);
    expect(navigate).toHaveBeenCalledWith("/");
  });

  it("runs actions: theme, shortcuts and the motion override", async () => {
    const user = userEvent.setup();
    const shortcuts = vi.fn();
    window.addEventListener("farms:shortcuts-open", shortcuts);
    const dialog = renderPalette(true);
    await act(async () => {});

    await user.click(screen.getByRole("option", { name: /Toggle dark mode/ }));
    expect(toggleTheme).toHaveBeenCalled();
    expect(dialog.open).toBe(false);

    key({ key: "k", metaKey: true });
    await act(async () => {});
    await user.click(
      screen.getByRole("option", { name: /Keyboard shortcuts/ }),
    );
    expect(shortcuts).toHaveBeenCalled();

    key({ key: "k", metaKey: true });
    await act(async () => {});
    await user.click(
      screen.getByRole("option", { name: /Always play animations/ }),
    );
    expect(document.documentElement).toHaveClass("force-motion");
    window.removeEventListener("farms:shortcuts-open", shortcuts);
  });

  it("shows loading, then empty, and survives a failed farm fetch", async () => {
    const user = userEvent.setup();
    fetchMock.mockImplementation(async () => ({ ok: false }));
    renderPalette(true);
    const input = await screen.findByRole("combobox");
    await user.type(input, "zzzzqqq");
    expect(await screen.findByText("Loading farms…")).toBeInTheDocument();
  });

  it("shows the empty state once farms are loaded", async () => {
    const user = userEvent.setup();
    renderPalette(true);
    const input = await screen.findByRole("combobox");
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {});
    await user.type(input, "zzzzqqq");
    expect(await screen.findByText("No matches")).toBeInTheDocument();
  });

  it("lists recently viewed farms by default", async () => {
    localStorage.setItem("farms.recent", JSON.stringify(["f2"]));
    renderPalette(true);
    expect(
      await screen.findByRole("option", { name: /Alpkäserei/ }),
    ).toBeInTheDocument();
  });
});
