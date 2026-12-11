import { AggregateField } from "firebase-admin/firestore";

async function count(query) {
  const snapshot = await query.count().get();
  return Number(snapshot.data()?.count || 0);
}

async function sum(query, field) {
  const snapshot = await query.aggregate({
    total: AggregateField.sum(field),
  }).get();
  const value = Number(snapshot.data()?.total || 0);
  return Number.isFinite(value) ? value : 0;
}

/**
 * Generate executive analytics using Firestore aggregation queries.
 *
 * This intentionally never downloads user, post, campaign, listing, or order
 * documents. Firestore evaluates the filters and aggregate operations server
 * side, so cost and latency scale with index entries rather than document
 * payload size. Per-user array lengths are not aggregatable; averageFollowers
 * is therefore omitted until a trusted followersCount projection is maintained.
 */
export async function generatePlatformAnalytics({ db, now = new Date() }) {
  if (!db || typeof db.collection !== "function") {
    throw new TypeError("A Firestore database instance is required.");
  }
  const currentTime = now instanceof Date ? now : new Date(now);
  if (!Number.isFinite(currentTime.getTime())) {
    throw new TypeError("A valid analytics timestamp is required.");
  }

  const users = db.collection("users");
  const posts = db.collection("posts");
  const campaigns = db.collection("enterpriseCampaigns");
  const listings = db.collection("marketplaceListings");
  const orders = db.collection("marketplaceOrders");

  const activeSince = new Date(currentTime.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [
    totalUsers,
    activeUsers,
    premiumUsers,
    verifiedCreators,
    qualifiedCreators,
    totalPosts,
    totalVideos,
    totalStories,
    totalEngagement,
    activeEnterpriseCampaigns,
    totalEnterpriseCampaignBudget,
    totalMarketplaceListings,
    completedMarketplaceOrders,
    marketplaceRevenue,
  ] = await Promise.all([
    count(users),
    count(users.where("lastLogin", ">=", activeSince)),
    count(users.where("premium", "==", true)),
    count(users.where("creatorVerified", "==", true)),
    count(users.where("creatorEconomy.premiumQualified", "==", true)),
    count(posts),
    count(posts.where("type", "==", "video")),
    count(posts.where("type", "==", "story")),
    sum(users, "creatorEconomy.engagementScore"),
    count(campaigns.where("status", "==", "active")),
    sum(campaigns.where("status", "==", "active"), "budget"),
    count(listings),
    count(orders.where("status", "==", "completed")),
    sum(orders.where("status", "==", "completed"), "amount"),
  ]);

  const averageEngagement = totalUsers === 0
    ? 0
    : Number((totalEngagement / totalUsers).toFixed(2));

  let communityHealth = "Excellent";
  if (averageEngagement < 20) communityHealth = "Poor";
  else if (averageEngagement < 50) communityHealth = "Good";

  let platformHealth = "Excellent";
  if (activeUsers < 10) platformHealth = "Needs attention";
  else if (activeUsers < 100) platformHealth = "Developing";

  let overallHealthScore = 100;
  if (activeUsers < 100) overallHealthScore -= 15;
  if (premiumUsers === 0) overallHealthScore -= 10;
  if (verifiedCreators === 0) overallHealthScore -= 10;
  if (qualifiedCreators === 0) overallHealthScore -= 10;
  overallHealthScore = Math.max(0, overallHealthScore);

  return {
    totalUsers,
    activeCreators: activeUsers,
    activeUsers,
    premiumUsers,
    verifiedCreators,
    qualifiedCreators,
    premiumCreators: qualifiedCreators,
    totalPosts,
    totalVideos,
    totalStories,
    averageEngagement,
    communityHealth,
    activeEnterpriseCampaigns,
    totalEnterpriseCampaignBudget,
    marketplaceRevenue,
    totalMarketplaceListings,
    completedMarketplaceOrders,
    platformHealth,
    overallHealthScore,
    generatedAt: currentTime,
  };
}
