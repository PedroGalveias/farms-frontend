import { afterEach, describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import GlobalNotFoundContent from "@/components/GlobalNotFoundContent";

afterEach(() => {
  window.history.replaceState(null, "", "/");
  document.documentElement.lang = "";
});

describe("GlobalNotFoundContent", () => {
  it("speaks English outside a locale segment", () => {
    window.history.replaceState(null, "", "/nowhere");
    render(<GlobalNotFoundContent />);
    expect(screen.getByText(/This page wandered/)).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Go to the directory" }),
    ).toHaveAttribute("href", "/");
    expect(document.documentElement.lang).toBe("en");
  });

  it("follows the locale in the path", () => {
    window.history.replaceState(null, "", "/fr/nowhere");
    render(<GlobalNotFoundContent />);
    expect(
      screen.getByRole("link", { name: "Ouvrir l’annuaire" }),
    ).toHaveAttribute("href", "/fr");
    expect(document.documentElement.lang).toBe("fr");
  });
});
