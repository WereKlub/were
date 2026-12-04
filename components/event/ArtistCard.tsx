"use client";

import Image from "next/image";
import Link from "next/link";
import { IG } from "@/components/icons/IG";
import { t } from "@/lib/i18n/translations";

interface Artist {
  _id: string;
  name: string;
  bio?: string;
  image?: string;
  socialLink?: string;
  isResident?: boolean;
}

interface ArtistCardProps {
  artist: Artist;
  currentLanguage: string;
}

export default function ArtistCard({
  artist,
  currentLanguage,
}: ArtistCardProps) {
  const artistDisplayName = artist.name || "Artist";
  const bioText = artist.bio
    ?.split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ");

  return (
    <div className="flex w-full overflow-hidden rounded-md border border-border bg-card text-card-foreground">
      {artist.image ? (
        <div className="relative min-h-28 w-28 shrink-0 self-stretch sm:min-h-36 sm:w-36">
          <Image
            src={artist.image}
            alt={t(currentLanguage, "artistCard.imageAlt", {
              artistName: artistDisplayName,
            })}
            fill
            className="object-cover"
            sizes="144px"
          />
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col justify-center px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <h4 className="w-full text-base font-semibold leading-snug text-foreground sm:w-auto">
            {artist.name}
          </h4>
          <div className="flex h-5 shrink-0 items-center gap-2">
            {artist.isResident ? (
              <div className="inline-flex h-5 items-center rounded-md bg-green-100 px-1.5 text-xs text-green-700 dark:bg-green-900/30 dark:text-green-300">
                <span className="relative mr-1.5 flex h-2 w-2">
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-green-400 opacity-75"></span>
                  <span className="relative inline-flex h-2 w-2 rounded-full bg-green-500"></span>
                </span>
                {t(currentLanguage, "artistCard.residentBadge")}
              </div>
            ) : null}
            {artist.socialLink ? (
              <Link
                href={artist.socialLink}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t(currentLanguage, "artistCard.socialAriaLabel", {
                  artistName: artistDisplayName,
                })}
                className="inline-flex h-5 w-5 items-center justify-center text-muted-foreground transition-colors hover:text-[#E4405F]"
              >
                <IG className="h-5 w-5" />
              </Link>
            ) : null}
          </div>
        </div>

        {bioText ? (
          <p className="mt-1 line-clamp-2 text-sm leading-5 text-muted-foreground sm:line-clamp-3">
            {bioText}
          </p>
        ) : (
          <p className="mt-1 text-xs italic text-muted-foreground">
            {t(
              currentLanguage,
              artist.socialLink || artist.image
                ? "artistCard.noBio"
                : "artistCard.noDetails",
            )}
          </p>
        )}
      </div>
    </div>
  );
}
