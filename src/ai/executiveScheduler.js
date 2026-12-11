import { runTranslationScheduler } from "../translation/translationScheduler";

import { runCommunityScheduler } from "./communityScheduler";

import { updateRevenueInsights } from "./revenueInsights";

import { updateCreatorEconomyInsights } from "./creatorEconomyInsights";

/**
 * Inclura Executive Scheduler
 *
 * Runs all AI intelligence engines and reports partial failures accurately.
 */
export async function runExecutiveScheduler() {
  try {
    console.log("Executive AI Started...");

    await updateRevenueInsights();
    await updateCreatorEconomyInsights();
    await runTranslationScheduler();

    const communityResult = await runCommunityScheduler();
    if (!communityResult || communityResult.success !== true) {
      throw new Error(
        communityResult?.error || "Community analytics refresh failed."
      );
    }

    console.log("Executive AI Completed.");
    return true;
  } catch (error) {
    console.error("Executive Scheduler Failed:", error);
    return false;
  }
}
