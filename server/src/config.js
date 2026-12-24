export const getConfig = () => ({
  clientId: process.env.GITHUB_CLIENT_ID,
  clientSecret: process.env.GITHUB_CLIENT_SECRET,
  slug: process.env.GITHUB_APP_SLUG,
  appUrl: (process.env.APP_URL || "http://localhost:5173").replace(/\/$/, ""),
});
export const githubReady = (c) => Boolean(c.clientId && c.clientSecret);
export const installUrl = (c) => (c.slug ? `https://github.com/apps/${c.slug}/installations/new` : null);
