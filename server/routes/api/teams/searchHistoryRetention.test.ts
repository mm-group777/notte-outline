import { randomUUID } from "node:crypto";
import http from "node:http";
import { PlanFeature, TeamPreference } from "@shared/types";
import { Team } from "@server/models";
import onerror from "@server/onerror";
import webService from "@server/services/web";
import { migrations } from "@server/storage/database";
import { buildAdmin, buildTeam, buildUser } from "@server/test/factories";

interface SessionUser {
  getSessionToken(): string;
}

const serverId = randomUUID();
const app = webService();
onerror(app);
const callback = app.callback();
const server = http.createServer((req, res) => {
  res.setHeader("x-test-server", serverId);
  callback(req, res);
});

let baseUrl = "";

beforeAll(async () => {
  await migrations.up();

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("test server did not bind to a TCP port");
  }

  baseUrl = `http://127.0.0.1:${address.port}`;
}, 120_000);

afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

const post = async (
  path: string,
  user: SessionUser | undefined,
  body?: Record<string, unknown>
) => {
  const headers: Record<string, string> = {};
  if (user) {
    headers.Authorization = `Bearer ${user.getSessionToken()}`;
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const responseServerId = res.headers.get("x-test-server");
  if (responseServerId !== serverId) {
    const text = await res.text();
    throw new Error(
      `response from another server: status ${res.status}, header ${responseServerId}, first bytes ${text.slice(0, 80)}`
    );
  }

  return res;
};

const readTeam = async (teamId: string) => {
  const team = await Team.findByPk(teamId);
  if (!team) {
    throw new Error(`team ${teamId} not found`);
  }
  return team;
};

const updateRetention = (
  path: string,
  user: SessionUser,
  value: unknown,
  key: string = TeamPreference.SearchHistoryRetentionDays
) =>
  post(path, user, {
    preferences: {
      [key]: value,
    },
  });

const routes = ["/api/team.update", "/api/teams.update"] as const;
const allowedRetentionDays = [30, 90, 180, 365] as const;
const invalidRetentionValues = [0, 31, 366, 3650, "90", null, true] as const;

describe.each(routes)("Search history retention on %s", (route) => {
  it("defaults to 365 days without the advanced security entitlement", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });

    expect(team.entitlements).not.toContain(PlanFeature.AdvancedSecurity);
    expect(
      team.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(365);

    const stored = await readTeam(team.id);
    expect(stored.entitlements).not.toContain(PlanFeature.AdvancedSecurity);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(365);

    const res = await post(route, admin, {
      preferences: {
        [TeamPreference.SearchHistoryRetentionDays]: 90,
      },
    });
    expect(res.status).toEqual(200);

    const persisted = await readTeam(team.id);
    expect(
      persisted.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(90);
  });

  it.each(allowedRetentionDays)(
    "accepts and persists %i days without the advanced security entitlement",
    async (days) => {
      const team = await buildTeam();
      const admin = await buildAdmin({ teamId: team.id });
      expect(team.entitlements).not.toContain(PlanFeature.AdvancedSecurity);

      const res = await updateRetention(route, admin, days);
      const body = await res.json();

      expect(res.status).toEqual(200);
      expect(
        body.data.preferences[TeamPreference.SearchHistoryRetentionDays]
      ).toEqual(days);

      const stored = await readTeam(team.id);
      expect(
        stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
      ).toEqual(days);
    }
  );

  it.each(invalidRetentionValues)(
    "rejects the invalid value %p with 400 and leaves the stored value unchanged",
    async (value) => {
      const team = await buildTeam();
      const admin = await buildAdmin({ teamId: team.id });
      const initialRes = await updateRetention(route, admin, 90);
      expect(initialRes.status).toEqual(200);

      const res = await updateRetention(route, admin, value);
      const body = await res.json();

      expect(res.status).toEqual(400);
      expect(body.message).toMatch(/search history retention/i);

      const stored = await readTeam(team.id);
      expect(
        stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
      ).toEqual(90);
    }
  );

  it("accepts the upper boundary and rejects the value just beyond it", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });

    const accepted = await updateRetention(route, admin, 365);
    expect(accepted.status).toEqual(200);

    const rejected = await updateRetention(route, admin, 366);
    expect(rejected.status).toEqual(400);

    const stored = await readTeam(team.id);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(365);
  });

  it("accepts the lower boundary and rejects the value just below it", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });

    const accepted = await updateRetention(route, admin, 30);
    expect(accepted.status).toEqual(200);

    const rejected = await updateRetention(route, admin, 31);
    expect(rejected.status).toEqual(400);

    const stored = await readTeam(team.id);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(30);
  });

  it("requires an administrator and saves nothing for a non-admin member", async () => {
    const team = await buildTeam();
    const member = await buildUser({ teamId: team.id });
    const preferencesBefore = JSON.stringify(team.preferences);

    const res = await updateRetention(route, member, 90);
    const body = await res.json();

    expect(res.status).toEqual(403);
    expect(body.message).toBeTruthy();

    const stored = await readTeam(team.id);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(365);
    expect(stored.preferences).toEqual(JSON.parse(preferencesBefore));
  });

  it("leaves session length, link expiry, and other preferences unchanged", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });
    team.setPreference(TeamPreference.SessionLengthDays, 30);
    team.setPreference(TeamPreference.DefaultShareExpiryDays, 60);
    team.setPreference(TeamPreference.PublicBranding, true);
    team.setPreference(TeamPreference.MembersCanInvite, true);
    await team.save();

    const res = await updateRetention(route, admin, 90);
    const body = await res.json();

    expect(res.status).toEqual(200);
    expect(
      body.data.preferences[TeamPreference.SearchHistoryRetentionDays]
    ).toEqual(90);
    expect(body.data.preferences[TeamPreference.SessionLengthDays]).toEqual(30);
    expect(
      body.data.preferences[TeamPreference.DefaultShareExpiryDays]
    ).toEqual(60);
    expect(body.data.preferences[TeamPreference.PublicBranding]).toEqual(true);
    expect(body.data.preferences[TeamPreference.MembersCanInvite]).toEqual(
      true
    );

    const stored = await readTeam(team.id);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(90);
    expect(stored.getPreference(TeamPreference.SessionLengthDays)).toEqual(30);
    expect(stored.getPreference(TeamPreference.DefaultShareExpiryDays)).toEqual(
      60
    );
    expect(stored.getPreference(TeamPreference.PublicBranding)).toEqual(true);
    expect(stored.getPreference(TeamPreference.MembersCanInvite)).toEqual(true);
  });

  it("applies the same repeated request once and still accepts a later deliberate change", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });

    const [first, second] = await Promise.all([
      updateRetention(route, admin, 90),
      updateRetention(route, admin, 90),
    ]);

    expect(first.status).toEqual(200);
    expect(second.status).toEqual(200);

    const stored = await readTeam(team.id);
    expect(
      stored.preferences?.[TeamPreference.SearchHistoryRetentionDays]
    ).toEqual(90);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(90);

    const later = await updateRetention(route, admin, 180);
    expect(later.status).toEqual(200);

    const afterLater = await readTeam(team.id);
    expect(
      afterLater.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(180);
  });
});

describe("Search history retention across update routes", () => {
  it("rejects an invalid value on one route after the other route changed the preference", async () => {
    const team = await buildTeam();
    const admin = await buildAdmin({ teamId: team.id });

    const changed = await updateRetention(routes[0], admin, 180);
    expect(changed.status).toEqual(200);

    const rejected = await updateRetention(routes[1], admin, 31);
    const body = await rejected.json();
    expect(rejected.status).toEqual(400);
    expect(body.message).toMatch(/search history retention/i);

    const stored = await readTeam(team.id);
    expect(
      stored.getPreference(TeamPreference.SearchHistoryRetentionDays)
    ).toEqual(180);
  });
});
