import type { Visibility } from "@prisma/client";

// What a person can pick for their new videos. PASSWORD is not a choice: a
// password video needs its own password, set per video in Share.
export const DEFAULT_VISIBILITY_CHOICES = ["PRIVATE", "WORKSPACE", "ANYONE_WITH_LINK"] as const;

export type DefaultVisibility = (typeof DEFAULT_VISIBILITY_CHOICES)[number];

/**
 * The visibility a new video gets: its owner's own setting. A missing or
 * unusable value falls back to WORKSPACE, the narrower of the shared choices.
 */
export function newVideoVisibility(ownerSetting: Visibility | null | undefined): DefaultVisibility {
  return (DEFAULT_VISIBILITY_CHOICES as readonly string[]).includes(ownerSetting ?? "")
    ? (ownerSetting as DefaultVisibility)
    : "WORKSPACE";
}
