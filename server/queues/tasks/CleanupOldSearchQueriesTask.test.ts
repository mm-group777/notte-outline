import { subDays } from "date-fns";
import { TeamPreference } from "@shared/types";
import { SearchQuery, Team } from "@server/models";
import { buildSearchQuery, buildTeam } from "@server/test/factories";
import CleanupOldSearchQueriesTask from "./CleanupOldSearchQueriesTask";

describe("CleanupOldSearchQueriesTask", () => {
  it("deletes search queries older than the retention window", async () => {
    const team = await buildTeam();
    const old = await buildSearchQuery({
      teamId: team.id,
      createdAt: subDays(new Date(), 400),
    });
    const recent = await buildSearchQuery({
      teamId: team.id,
      createdAt: subDays(new Date(), 5),
    });

    await new CleanupOldSearchQueriesTask().perform({
      limit: 10000,
      partition: {
        partitionIndex: 0,
        partitionCount: 1,
      },
    });

    expect(await SearchQuery.findByPk(old.id)).toBeNull();
    expect(await SearchQuery.findByPk(recent.id)).not.toBeNull();
  });

  it("uses each workspace retention threshold and keeps 365 days for unset preferences", async () => {
    const shortTeam = await buildTeam();
    shortTeam.setPreference(TeamPreference.SearchHistoryRetentionDays, 30);
    await shortTeam.save();

    const mediumTeam = await buildTeam();
    mediumTeam.setPreference(TeamPreference.SearchHistoryRetentionDays, 90);
    await mediumTeam.save();

    const defaultTeam = await buildTeam();

    const shortTeamOld = await buildSearchQuery({
      teamId: shortTeam.id,
      createdAt: subDays(new Date(), 60),
    });
    const shortTeamRecent = await buildSearchQuery({
      teamId: shortTeam.id,
      createdAt: subDays(new Date(), 10),
    });
    const mediumTeamOld = await buildSearchQuery({
      teamId: mediumTeam.id,
      createdAt: subDays(new Date(), 120),
    });
    const mediumTeamRecent = await buildSearchQuery({
      teamId: mediumTeam.id,
      createdAt: subDays(new Date(), 60),
    });
    const defaultTeamOld = await buildSearchQuery({
      teamId: defaultTeam.id,
      createdAt: subDays(new Date(), 200),
    });
    const defaultTeamRecent = await buildSearchQuery({
      teamId: defaultTeam.id,
      createdAt: subDays(new Date(), 10),
    });

    const storedDefaultTeam = await Team.findByPk(defaultTeam.id);
    expect(
      storedDefaultTeam?.getPreference(
        TeamPreference.SearchHistoryRetentionDays
      )
    ).toEqual(365);

    await new CleanupOldSearchQueriesTask().perform({
      limit: 10000,
      partition: {
        partitionIndex: 0,
        partitionCount: 1,
      },
    });

    expect(await SearchQuery.findByPk(shortTeamOld.id)).toBeNull();
    expect(await SearchQuery.findByPk(shortTeamRecent.id)).not.toBeNull();
    expect(await SearchQuery.findByPk(mediumTeamOld.id)).toBeNull();
    expect(await SearchQuery.findByPk(mediumTeamRecent.id)).not.toBeNull();
    expect(await SearchQuery.findByPk(defaultTeamOld.id)).not.toBeNull();
    expect(await SearchQuery.findByPk(defaultTeamRecent.id)).not.toBeNull();
  });

  it("deletes a query just beyond the workspace threshold and keeps one just within it", async () => {
    const team = await buildTeam();
    team.setPreference(TeamPreference.SearchHistoryRetentionDays, 180);
    await team.save();

    const beyond = await buildSearchQuery({
      teamId: team.id,
      createdAt: subDays(new Date(), 181),
    });
    const within = await buildSearchQuery({
      teamId: team.id,
      createdAt: subDays(new Date(), 179),
    });

    await new CleanupOldSearchQueriesTask().perform({
      limit: 10000,
      partition: {
        partitionIndex: 0,
        partitionCount: 1,
      },
    });

    expect(await SearchQuery.findByPk(beyond.id)).toBeNull();
    expect(await SearchQuery.findByPk(within.id)).not.toBeNull();
  });
});
