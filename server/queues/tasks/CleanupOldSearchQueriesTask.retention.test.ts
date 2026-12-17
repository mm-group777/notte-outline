import { subDays } from "date-fns";
import { TeamPreference } from "@shared/types";
import { SearchQuery, Team } from "@server/models";
import { migrations } from "@server/storage/database";
import { buildSearchQuery, buildTeam } from "@server/test/factories";
import CleanupOldSearchQueriesTask from "./CleanupOldSearchQueriesTask";

let now = new Date();
const partition = { partitionIndex: 0, partitionCount: 1 };

const runCleanup = () =>
  new CleanupOldSearchQueriesTask().perform({ limit: 10000, partition });

const buildTeamWithRetention = async (days?: number) => {
  const team = await buildTeam();

  if (days !== undefined) {
    team.setPreference(TeamPreference.SearchHistoryRetentionDays, days);
    await team.save();
  }

  return team;
};

beforeAll(async () => {
  await migrations.up();
}, 120_000);

beforeEach(() => {
  now = new Date(Date.now() + 60_000);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("CleanupOldSearchQueriesTask retention", () => {
  it("uses the 30, 90 and 365 day workspace thresholds and 365 days without a preference", async () => {
    const team30 = await buildTeamWithRetention(30);
    const team90 = await buildTeamWithRetention(90);
    const team365 = await buildTeamWithRetention(365);
    const unsetTeam = await buildTeam();

    const storedUnsetTeam = await Team.findByPk(unsetTeam.id);
    expect(
      storedUnsetTeam?.getPreference(
        TeamPreference.SearchHistoryRetentionDays
      )
    ).toEqual(365);

    const windows = [
      { team: team30, threshold: 30 },
      { team: team90, threshold: 90 },
      { team: team365, threshold: 365 },
      { team: unsetTeam, threshold: 365 },
    ];
    const queries = await Promise.all(
      windows.map(async ({ team, threshold }) => ({
        old: await buildSearchQuery({
          teamId: team.id,
          createdAt: subDays(now, threshold + 1),
        }),
        recent: await buildSearchQuery({
          teamId: team.id,
          createdAt: subDays(now, threshold - 1),
        }),
      }))
    );

    await runCleanup();

    for (const { old, recent } of queries) {
      expect(await SearchQuery.findByPk(old.id)).toBeNull();
      expect(await SearchQuery.findByPk(recent.id)).not.toBeNull();
    }
  });

  it("keeps the exact boundary and cleans each workspace without touching another", async () => {
    const team30 = await buildTeamWithRetention(30);
    const team90 = await buildTeamWithRetention(90);
    const defaultTeam = await buildTeam();

    const cutoff30 = subDays(now, 30);
    const cutoff90 = subDays(now, 90);
    const cutoff365 = subDays(now, 365);

    const entries = [
      {
        teamId: defaultTeam.id,
        createdAt: subDays(now, 200),
        shouldRemain: true,
        name: "default team query older than the 30 and 90 day thresholds",
      },
      {
        teamId: team30.id,
        createdAt: subDays(now, 45),
        shouldRemain: false,
        name: "30 day team query older than its threshold",
      },
      {
        teamId: team90.id,
        createdAt: cutoff90,
        shouldRemain: true,
        name: "90 day team query exactly at its threshold",
      },
      {
        teamId: team30.id,
        createdAt: subDays(now, 2),
        shouldRemain: true,
        name: "30 day team recent query",
      },
      {
        teamId: defaultTeam.id,
        createdAt: subDays(now, 400),
        shouldRemain: false,
        name: "default team query older than 365 days",
      },
      {
        teamId: team30.id,
        createdAt: cutoff30,
        shouldRemain: true,
        name: "30 day team query exactly at its threshold",
      },
      {
        teamId: team90.id,
        createdAt: subDays(now, 60),
        shouldRemain: true,
        name: "90 day team recent query",
      },
      {
        teamId: team90.id,
        createdAt: new Date(cutoff90.getTime() - 1),
        shouldRemain: false,
        name: "90 day team query just beyond its threshold",
      },
      {
        teamId: defaultTeam.id,
        createdAt: cutoff365,
        shouldRemain: true,
        name: "default team query exactly at 365 days",
      },
      {
        teamId: team90.id,
        createdAt: subDays(now, 120),
        shouldRemain: false,
        name: "90 day team query older than its threshold",
      },
      {
        teamId: team30.id,
        createdAt: new Date(cutoff30.getTime() - 1),
        shouldRemain: false,
        name: "30 day team query just beyond its threshold",
      },
      {
        teamId: defaultTeam.id,
        createdAt: subDays(now, 45),
        shouldRemain: true,
        name: "default team query older than the 30 day threshold",
      },
      {
        teamId: defaultTeam.id,
        createdAt: new Date(cutoff365.getTime() - 1),
        shouldRemain: false,
        name: "default team query just beyond 365 days",
      },
    ];

    const queries = [];
    for (const entry of entries) {
      queries.push({
        ...entry,
        query: await buildSearchQuery({
          teamId: entry.teamId,
          createdAt: entry.createdAt,
        }),
      });
    }

    await runCleanup();

    for (const { query, shouldRemain, name } of queries) {
      const stored = await SearchQuery.findByPk(query.id);
      expect(
        stored !== null,
        `${name} (createdAt ${query.createdAt.toISOString()}) should ${
          shouldRemain ? "remain" : "be deleted"
        }`
      ).toEqual(shouldRemain);
    }
  });
});
