import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import LanguageProvider from "@/components/i18n/LanguageProvider";
import PwaRegister from "@/components/PwaRegister";

function renderPwaRegister() {
  return render(
    <LanguageProvider>
      <PwaRegister />
    </LanguageProvider>,
  );
}

afterEach(() => {
  // Unmount (and run the effect cleanups) while the fake worker still exists.
  cleanup();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  localStorage.clear();
  Reflect.deleteProperty(navigator, "serviceWorker");
});

function installPrompt(outcome: "accepted" | "dismissed") {
  const event = new Event("beforeinstallprompt", { cancelable: true });
  const prompt = vi.fn(async () => {});
  Object.assign(event, {
    prompt,
    userChoice: Promise.resolve({ outcome, platform: "web" }),
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return { event, prompt };
}

/** A fake ServiceWorkerContainer + registration the test can drive. */
function fakeServiceWorker({ waiting = false, controller = true } = {}) {
  const container = new EventTarget() as EventTarget & Record<string, unknown>;
  const registration = new EventTarget() as EventTarget &
    Record<string, unknown>;
  const waitingWorker = { postMessage: vi.fn() };
  registration.waiting = waiting ? waitingWorker : null;
  registration.installing = null;
  container.controller = controller ? {} : null;
  container.register = vi.fn(async () => registration);
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: container,
  });
  return { container, registration, waitingWorker };
}

describe("PwaRegister install prompt", () => {
  it("installs through the browser prompt", async () => {
    renderPwaRegister();
    const { event, prompt } = installPrompt("accepted");
    expect(event.defaultPrevented).toBe(true);
    expect(screen.getByText("Install farms")).toBeInTheDocument();
    expect(
      screen.getByText("Add it to your home screen for faster mobile access."),
    ).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Install" }));
    });
    expect(prompt).toHaveBeenCalled();
    expect(screen.queryByText("Install farms")).not.toBeInTheDocument();
    expect(localStorage.getItem("farms.install.dismissed")).toBeNull();
  });

  it("remembers a prompt the visitor dismissed", async () => {
    renderPwaRegister();
    installPrompt("dismissed");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Install" }));
    });
    expect(localStorage.getItem("farms.install.dismissed")).toBe("1");
  });
});

describe("PwaRegister service worker", () => {
  it("does nothing outside production", () => {
    const { container } = fakeServiceWorker();
    renderPwaRegister();
    expect(container.register).not.toHaveBeenCalled();
  });

  it("offers a waiting update and reloads only after it is applied", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { container, waitingWorker } = fakeServiceWorker({ waiting: true });
    const reload = vi.fn();
    vi.spyOn(window, "location", "get").mockReturnValue({
      ...window.location,
      reload,
    });
    renderPwaRegister();
    expect(await screen.findByText("Update ready")).toBeInTheDocument();
    expect(container.register).toHaveBeenCalledWith("/sw.js");

    // The first worker's claim must not reload the page.
    container.dispatchEvent(new Event("controllerchange"));
    expect(reload).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(waitingWorker.postMessage).toHaveBeenCalledWith({
      type: "SKIP_WAITING",
    });
    container.dispatchEvent(new Event("controllerchange"));
    container.dispatchEvent(new Event("controllerchange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("surfaces a worker that finishes installing under a controller", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { registration } = fakeServiceWorker();
    renderPwaRegister();
    await act(async () => {});

    registration.dispatchEvent(new Event("updatefound"));
    const worker = Object.assign(new EventTarget(), {
      state: "installing",
      postMessage: vi.fn(),
    });
    registration.installing = worker;
    registration.dispatchEvent(new Event("updatefound"));
    worker.dispatchEvent(new Event("statechange"));
    expect(screen.queryByText("Update ready")).not.toBeInTheDocument();

    worker.state = "installed";
    act(() => {
      worker.dispatchEvent(new Event("statechange"));
    });
    expect(screen.getByText("Update ready")).toBeInTheDocument();
  });

  it("waits for load before registering and tolerates failure", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const { container } = fakeServiceWorker();
    container.register = vi.fn(async () => {
      throw new Error("blocked");
    });
    vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    renderPwaRegister();
    expect(container.register).not.toHaveBeenCalled();
    await act(async () => {
      window.dispatchEvent(new Event("load"));
    });
    expect(container.register).toHaveBeenCalled();
    expect(screen.queryByText("Update ready")).not.toBeInTheDocument();
  });
});
