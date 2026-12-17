import { subDays } from "date-fns";
import { Op } from "sequelize";
import { TeamPreferenceDefaults } from "@shared/constants";
import { TeamPreference } from "@shared/types";
import { TeamValidation } from "@shared/validations";
import { Minute } from "@shared/utils/time";
import Logger from "@server/logging/Logger";
import { SearchQuery, Team } from "@server/models";
import { sequelizeReadOnly } from "@server/storage/database";
import { TaskPriority } from "./base/BaseTask";
import type { Props } from "./base/CronTask";
import { CronTask, TaskInterval } from "./base/CronTask";

const DEFAULT_RETENTION_DAYS =
  TeamPreferenceDefaults[TeamPreference.SearchHistoryRetentionDays] ?? 365;

export default class CleanupOldSearchQueriesTask extends CronTask {
  private getTeamRetentionDays(team: Team): number {
    const preferences = team.preferences;
    const value =
      preferences?.[TeamPreference.SearchHistoryRetentionDays] ??
      preferences?.[TeamPreference.SearchHistoryRetention];

    return typeof value === "number" &&
      TeamValidation.searchHistoryRetentionDays.includes(value)
      ? value
      : DEFAULT_RETENTION_DAYS;
  }

  public async perform({ partition }: Props) {
    const maxSearchQueriesPerTask = 100000;
    let totalSearchQueriesDeleted = 0;

    const teams = await Team.findAll({
      attributes: ["id", "preferences"],
      paranoid: false,
    });
    const teamsByRetentionDays = new Map<number, string[]>();

    for (const team of teams) {
      const retentionDays = this.getTeamRetentionDays(team);
      const teamIds = teamsByRetentionDays.get(retentionDays);

      if (teamIds) {
        teamIds.push(team.id);
      } else {
        teamsByRetentionDays.set(retentionDays, [team.id]);
      }
    }

    try {
      for (const [retentionDays, teamIds] of teamsByRetentionDays) {
        const cutoffDate = subDays(new Date(), retentionDays);

        await sequelizeReadOnly.transaction(async (transaction) =>
          SearchQuery.findAllInBatches(
            {
              attributes: ["id"],
              where: {
                createdAt: {
                  [Op.lt]: cutoffDate,
                },
                teamId: {
                  [Op.in]: teamIds,
                },
                ...this.getPartitionWhereClause("id", partition),
              },
              batchLimit: 1000,
              totalLimit: maxSearchQueriesPerTask,
              order: [["createdAt", "ASC"]],
              transaction,
            },
            async (searchQueries) => {
              totalSearchQueriesDeleted += await SearchQuery.destroy({
                where: {
                  id: {
                    [Op.in]: searchQueries.map((searchQuery) => searchQuery.id),
                  },
                },
              });
            }
          )
        );
      }
    } finally {
      if (totalSearchQueriesDeleted > 0) {
        Logger.info("task", `Deleted old search queries`, {
          totalSearchQueriesDeleted,
        });
      }
    }
  }

  public get cron() {
    return {
      interval: TaskInterval.Hour,
      partitionWindow: 15 * Minute.ms,
    };
  }

  public get options() {
    return {
      attempts: 1,
      priority: TaskPriority.Background,
    };
  }
}
