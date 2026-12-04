import type { ReactNode } from "react";
import { cn } from "@/lib/actions/utils";
import { appPageContainerClass } from "@/components/layout/app-page-shell";

export function PageIntro({
  title,
  subtitle,
  compact = false,
  className,
  bodyClassName,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Tighter spacing for detail pages (product, event). */
  compact?: boolean;
  className?: string;
  /** Narrow column for heading + subtitle (matches footer-aligned intro). */
  bodyClassName?: string;
}) {
  return (
    <div
      className={cn(
        "w-full min-h-[253px] py-16 md:min-h-[300px] md:py-20",
        compact && "py-8 md:py-10",
        className,
      )}
    >
      <div className={appPageContainerClass}>
        <div className={cn("max-w-lg md:max-w-xl", bodyClassName)}>
          <h1
            className={cn(
              "font-display text-4xl font-black uppercase tracking-tight text-balance md:text-5xl",
              compact ? "mb-3" : "mb-8",
            )}
          >
            {title}
          </h1>
          {subtitle ? (
            <p className="text-base leading-relaxed text-muted-foreground md:text-lg">
              {subtitle}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
