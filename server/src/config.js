export const getConfig = () => ({
  clientId: process.env.GITHUB_CLIENT_ID,
  clientSecret: process.env.GITHUB_CLIENT_SECRET,
  slug: process.env.GITHUB_APP_SLUG,
  appUrl: (process.env.APP_URL || "http://localhost:5173").replace(/\/$/, ""),
  webhookSecret: process.env.GITHUB_WEBHOOK_SECRET,
  botLogin: process.env.REVIEW_BOT_LOGIN || "coderabbitai[bot]",
});
export const githubReady = (c) => Boolean(c.clientId && c.clientSecret);
export const installUrl = (c) => (c.slug ? `https://github.com/apps/${c.slug}/installations/new` : null);
export const appReady = (env = process.env) =>
  Boolean(env.GITHUB_APP_ID && (env.GITHUB_PRIVATE_KEY || env.GITHUB_PRIVATE_KEY_PATH));
