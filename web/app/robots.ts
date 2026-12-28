import type { MetadataRoute } from "next";

// A self-hosted workspace has nothing for search engines. Link-preview
// fetchers (not search crawlers) may read a share page's Open Graph tags when
// someone pastes the link in a chat; share pages also carry a noindex tag.
const LINK_PREVIEW_BOTS = [
  "kakaotalk-scrap",
  "Slackbot-LinkExpanding",
  "facebookexternalhit",
  "Twitterbot",
  "LinkedInBot",
  "Discordbot",
  "TelegramBot",
  "WhatsApp",
];

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", disallow: "/" },
      { userAgent: LINK_PREVIEW_BOTS, allow: "/share/", disallow: "/" },
    ],
  };
}
