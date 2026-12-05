import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import CreateFarmDialog from "@/components/CreateFarmDialog";
import { de } from "@/lib/messages/de";
import { en } from "@/lib/messages/en";
import { fr } from "@/lib/messages/fr";
import { it as itMessages } from "@/lib/messages/it";
import { rm } from "@/lib/messages/rm";

function renderDialog() {
  return render(
    <LanguageProvider>
      <CreateFarmDialog open onClose={vi.fn()} onSuccess={vi.fn()} />
    </LanguageProvider>,
  );
}

describe("CreateFarmDialog category picker", () => {
  it("moves focus into the modal when it opens", async () => {
    renderDialog();

    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Close create farm dialog" }),
      ).toHaveFocus(),
    );
  });

  it("expands a category to reveal its subcategories (products)", async () => {
    const user = userEvent.setup();
    renderDialog();

    // Products are hidden until their category is expanded.
    expect(screen.queryByRole("button", { name: "Strawberries" })).toBeNull();

    await user.click(screen.getByRole("button", { name: /fruits/i }));
    expect(
      screen.getByRole("button", { name: "Strawberries" }),
    ).toBeInTheDocument();
  });

  it("selects a subcategory and reflects it on the category header", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole("button", { name: /fruits/i }));
    const strawberry = screen.getByRole("button", { name: "Strawberries" });
    await user.click(strawberry);

    expect(strawberry).toHaveAttribute("aria-pressed", "true");
    // The category header now shows a "1" selected-count badge.
    expect(
      screen.getByRole("button", { name: /fruits.*1|1.*fruits/i }),
    ).toBeInTheDocument();
  });

  it("associates validation errors and focuses the first invalid field", async () => {
    const user = userEvent.setup();
    renderDialog();

    await user.click(screen.getByRole("button", { name: "Create farm" }));

    const name = screen.getByRole("textbox", { name: "Farm name" });
    await waitFor(() => expect(name).toHaveFocus());
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Add a farm name.");
  });
});

describe("CreateFarmDialog submission", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function fillValidForm(user: ReturnType<typeof userEvent.setup>) {
    for (const [label, value] of Object.entries({
      "Farm name": "Hof",
      Address: "Dorfstrasse 1, 3000 Bern",
      Canton: "BE",
      Latitude: "46.948",
      Longitude: "7.447",
    })) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    await user.click(screen.getByRole("button", { name: /fruits/i }));
    await user.click(screen.getByRole("button", { name: "Strawberries" }));
  }

  // The dialog also loads the taxonomy; only the create POSTs matter here.
  type FetchSpy = { mock: { calls: Array<[unknown, RequestInit?]> } };

  function createCalls(spy: FetchSpy) {
    return spy.mock.calls.filter(([, init]) => init?.method === "POST");
  }

  function sentKeys(spy: FetchSpy) {
    return createCalls(spy).map(
      ([, init]) => JSON.parse(String(init?.body)).idempotency_key,
    );
  }

  it("reuses the idempotency key for an identical retry after a timeout", async () => {
    const user = userEvent.setup();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ error: "x" }), { status: 504 }),
      );
    renderDialog();
    await fillValidForm(user);

    await user.click(screen.getByRole("button", { name: "Create farm" }));
    const notice = await screen.findByText(
      en.create_timeout!,
      {},
      { timeout: 5000 },
    );
    expect(notice).toHaveTextContent(en.create_timeout!);
    expect(notice.textContent).not.toMatch(/duplicate/i);
    await user.click(screen.getByRole("button", { name: "Create farm" }));

    await waitFor(() => expect(createCalls(spy)).toHaveLength(2));
    const [first, second] = sentKeys(spy);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).toBe(first);
  });

  it("treats a 409 as an unknown outcome: timeout copy, same key on retry", async () => {
    const user = userEvent.setup();
    const backendText = "We expected a saved response, we didn't find it";
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ error: backendText }), { status: 409 }),
      );
    renderDialog();
    await fillValidForm(user);

    await user.click(screen.getByRole("button", { name: "Create farm" }));
    await screen.findByText(en.create_timeout!, {}, { timeout: 5000 });
    expect(screen.queryByText(backendText)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create farm" }));

    await waitFor(() => expect(createCalls(spy)).toHaveLength(2));
    const [first, second] = sentKeys(spy);
    expect(second).toBe(first);
  });

  it("mints a new key after a definite failure", async () => {
    const user = userEvent.setup();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () =>
          new Response(JSON.stringify({ error: "Boom" }), { status: 500 }),
      );
    renderDialog();
    await fillValidForm(user);

    await user.click(screen.getByRole("button", { name: "Create farm" }));
    await screen.findByText("Boom", {}, { timeout: 5000 });
    await user.click(screen.getByRole("button", { name: "Create farm" }));

    await waitFor(() => expect(createCalls(spy)).toHaveLength(2));
    const [first, second] = sentKeys(spy);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(second).not.toBe(first);
  });

  it("reports a network error as an unknown outcome and reuses the key", async () => {
    const user = userEvent.setup();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (_input, init) => {
        if (init?.method === "POST") throw new TypeError("Failed to fetch");
        return new Response("null", { status: 404 });
      });
    renderDialog();
    await fillValidForm(user);

    await user.click(screen.getByRole("button", { name: "Create farm" }));
    await screen.findByText(en.create_timeout!, {}, { timeout: 5000 });
    expect(screen.queryByText("Failed to fetch")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create farm" }));

    await waitFor(() => expect(createCalls(spy)).toHaveLength(2));
    const [first, second] = sentKeys(spy);
    expect(second).toBe(first);
  });

  it("mints a new key when the visitor edits the farm before resubmitting", async () => {
    const user = userEvent.setup();
    const spy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify({ error: "x" }), { status: 504 }),
      );
    renderDialog();
    await fillValidForm(user);

    await user.click(screen.getByRole("button", { name: "Create farm" }));
    await screen.findByText(en.create_timeout!, {}, { timeout: 5000 });
    await user.type(screen.getByRole("textbox", { name: "Farm name" }), " Süd");
    await user.click(screen.getByRole("button", { name: "Create farm" }));

    await waitFor(() => expect(createCalls(spy)).toHaveLength(2));
    const [first, second] = sentKeys(spy);
    expect(second).not.toBe(first);
  });
});

describe("create_timeout copy", () => {
  it("is non-empty and never promises duplicate protection in any locale", () => {
    for (const dict of [en, de, fr, itMessages, rm]) {
      expect(dict.create_timeout!.trim()).not.toBe("");
      expect(dict.create_timeout).not.toMatch(/duplicat|Duplikat|doublon/i);
    }
  });
});
