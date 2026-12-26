import { handleEvent } from "./webhooks.js";

// Imports CodeRabbit comments that were written before the webhook was running.
export async function backfillRepo({ auth, store, fullName, botLogin, limit = 20 }) {
  const token = await auth.installationToken(fullName);
  const pulls = await auth.request(`/repos/${fullName}/pulls?state=all&sort=updated&direction=desc&per_page=${limit}`, token);
  const repository = { full_name: fullName };
  let imported = 0;

  for (const x of pulls) {
    const pull_request = { number: x.number, title: x.title, user: x.user, html_url: x.html_url, state: x.state, merged: Boolean(x.merged_at), head: x.head };
    await handleEvent("pull_request", { action: "imported", repository, pull_request }, store, botLogin);
    const base = `/repos/${fullName}`;
    for (const review of await auth.pages(`${base}/pulls/${x.number}/reviews`, token)) {
      if (await handleEvent("pull_request_review", { action: "imported", repository, pull_request, review }, store, botLogin)) imported++;
    }
    for (const comment of await auth.pages(`${base}/pulls/${x.number}/comments`, token)) {
      if (await handleEvent("pull_request_review_comment", { action: "imported", repository, pull_request, comment }, store, botLogin)) imported++;
    }
    const issue = { number: x.number, title: x.title, html_url: x.html_url, pull_request: { html_url: x.html_url } };
    for (const comment of await auth.pages(`${base}/issues/${x.number}/comments`, token)) {
      if (await handleEvent("issue_comment", { action: "imported", repository, issue, comment }, store, botLogin)) imported++;
    }
  }
  return { pulls: pulls.length, imported };
}
