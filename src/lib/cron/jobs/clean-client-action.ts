import cron, { ScheduledTask } from "node-cron";
import moment from "moment-timezone";
import { getKnexSync } from "../../knex.js";
import { CronLogger } from "../cron-logger";
import { createSafeJob } from "../safe-job-wrapper";

const logger = new CronLogger("CleanClientActionJob");

/** Longer than a device could reasonably keep an unsent action. */
const KEEP_DAYS = 30;

export async function cleanClientActionJob() {
  const before = moment()
    .tz("Asia/Phnom_Penh")
    .subtract(KEEP_DAYS, "day")
    .format("YYYY-MM-DD HH:mm:ss");
  const removed = await getKnexSync()("client_action")
    .where("created_at", "<", before)
    .delete();
  logger.info(`Removed ${removed} old client actions`);
  return { removed };
}

export function registerCleanClientActionJob(): ScheduledTask {
  return cron.schedule(
    "0 30 4 * * *",
    createSafeJob("CleanClientActionJob", cleanClientActionJob, {
      maxRetries: 2,
      retryDelay: 5000,
      enableDbLogging: true,
    }),
    { timezone: process.env.TZ || "Asia/Phnom_Penh" },
  );
}
