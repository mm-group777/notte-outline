import { createMemoryHistory } from "history";
import { Provider } from "mobx-react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Router } from "react-router-dom";
import { ThemeProvider } from "styled-components";
import { light } from "@shared/styles/theme";
import { Plan, TeamPreference, UserRole } from "@shared/types";
import type Team from "~/models/Team";
import { ActionContextProvider } from "~/hooks/useActionContext";
import stores from "~/stores";
import { client } from "~/utils/ApiClient";
import Security from "./Security";

const state = vi.hoisted(() => ({
  team: undefined as Team | undefined,
}));

vi.mock("~/hooks/useCurrentTeam", () => ({
  default: () => state.team,
}));

const post = vi.mocked(client.post);

const createTeam = (
  id: string,
  preferences: Record<string, unknown> = {}
): Team =>
  stores.auth.add({
    id,
    name: "Workspace",
    description: null,
    avatarUrl: "",
    sharing: true,
    inviteRequired: false,
    commenting: true,
    documentEmbeds: true,
    defaultCollectionId: null,
    memberCollectionCreate: true,
    memberTeamCreate: true,
    guestSignin: true,
    passkeysEnabled: true,
    defaultUserRole: UserRole.Member,
    guidanceMCP: null,
    preferences,
    allowedDomains: null,
    plan: Plan.Community,
    entitlements: [],
    url: "http://localhost",
  });

const setAbilities = (teamId: string, abilities: Record<string, boolean>) => {
  stores.policies.add({ id: teamId, abilities });
};

const getRetentionSelect = (container: HTMLElement): HTMLButtonElement => {
  const label = container.querySelector(
    'label[for="searchHistoryRetentionDays"]'
  );
  expect(label).not.toBeNull();
  const row = label?.closest("div")?.parentElement;
  const select = row?.querySelector('button[role="combobox"]');
  expect(select).not.toBeNull();
  return select as HTMLButtonElement;
};

const pointerDown = (element: Element) => {
  element.dispatchEvent(
    new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      button: 0,
    })
  );
};

const click = (element: Element) => {
  element.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 })
  );
};

const openSelect = async (select: HTMLButtonElement) => {
  await act(async () => {
    pointerDown(select);
    click(select);
  });
};

describe("Security settings", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    class ResizeObserver {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal("ResizeObserver", ResizeObserver);
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.hasPointerCapture = () => false;
    Element.prototype.setPointerCapture = vi.fn();
    Element.prototype.releasePointerCapture = vi.fn();
    post.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  const renderPage = async (team: Team) => {
    state.team = team;
    const history = createMemoryHistory({ initialEntries: ["/settings"] });
    await act(async () => {
      root.render(
        <Provider rootStore={stores}>
          <ThemeProvider theme={light}>
            <Router history={history}>
              <ActionContextProvider>
                <Security />
              </ActionContextProvider>
            </Router>
          </ThemeProvider>
        </Provider>
      );
    });
  };

  it("shows Search history retention defaulting to 365 days with the allowed choices", async () => {
    const team = createTeam("team-default-retention");
    setAbilities(team.id, {
      update: true,
      setDefaultShareExpiry: true,
      setSessionLength: true,
    });
    await renderPage(team);

    expect(container.textContent).toContain("Search history retention");
    const select = getRetentionSelect(container);
    expect(select.textContent).toContain("365 days");

    await openSelect(select);
    const options = Array.from(
      document.querySelectorAll('[role="option"]')
    ).map((option) => option.textContent?.trim());
    expect(options).toEqual(["30 days", "90 days", "180 days", "365 days"]);
  });

  it("saves 90 days and keeps it selected after reloading the page", async () => {
    const team = createTeam("team-save-retention", {
      [TeamPreference.EmailDisplay]: "members",
    });
    setAbilities(team.id, {
      update: true,
      setDefaultShareExpiry: true,
      setSessionLength: true,
    });

    let savedPreferences: Record<string, unknown> | undefined;
    post.mockImplementation(async (path, body) => {
      if (path === "/teams.update") {
        savedPreferences = (body as { preferences: Record<string, unknown> })
          .preferences;
        return {
          data: { id: team.id, ...(body as Record<string, unknown>) },
          policies: [],
        };
      }
      return { data: {}, policies: [] };
    });

    await renderPage(team);
    await openSelect(getRetentionSelect(container));

    const option = Array.from(
      document.querySelectorAll('[role="option"]')
    ).find((item) => item.textContent?.trim() === "90 days");
    expect(option).toBeDefined();

    await act(async () => {
      pointerDown(option as Element);
      click(option as Element);
    });

    await act(async () => {
      await vi.waitFor(() => {
        expect(savedPreferences).toBeDefined();
      });
    });

    const updateCall = post.mock.calls.find(
      ([path]) => path === "/teams.update"
    );
    expect(updateCall).toBeDefined();
    expect(updateCall?.[1]).toMatchObject({
      id: team.id,
      preferences: {
        [TeamPreference.EmailDisplay]: "members",
        [TeamPreference.SearchHistoryRetentionDays]: 90,
      },
    });
    expect(savedPreferences).toMatchObject({
      [TeamPreference.SearchHistoryRetentionDays]: 90,
    });

    act(() => root.unmount());
    root = createRoot(container);
    const reloadedTeam = createTeam(
      "team-reloaded-retention",
      savedPreferences ?? {}
    );
    setAbilities(reloadedTeam.id, {
      update: true,
      setDefaultShareExpiry: true,
      setSessionLength: true,
    });
    await renderPage(reloadedTeam);

    expect(getRetentionSelect(container).textContent).toContain("90 days");
  });

  it("shows Search history retention visible but disabled for a non-admin member", async () => {
    const team = createTeam("team-member-retention");
    setAbilities(team.id, { update: false });
    await renderPage(team);

    expect(container.textContent).toContain("Search history retention");
    const select = getRetentionSelect(container);
    expect(select.textContent).toContain("365 days");
    expect(select.disabled).toBe(true);
  });
});
