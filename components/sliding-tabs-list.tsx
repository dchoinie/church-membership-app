"use client";

import { useId } from "react";
import type { LucideIcon } from "lucide-react";
import { MotionConfig, motion } from "motion/react";
import { TabsList, TabsTrigger } from "@/components/ui/tabs";

/**
 * Compact tab toggle whose selected background slides between options. Use inside a
 * controlled <Tabs>, passing the same `value`.
 */
export function SlidingTabsList({
  value,
  items,
}: {
  value: string;
  items: Array<{ value: string; label: string; icon?: LucideIcon }>;
}) {
  const layoutId = useId();

  return (
    // "user" turns the slide off for people who have reduced motion enabled
    <MotionConfig
      reducedMotion="user"
      transition={{ type: "spring", duration: 0.35, bounce: 0.15 }}
    >
      <TabsList className="h-10 w-full border bg-card p-1 sm:w-fit">
        {items.map(({ value: itemValue, label, icon: Icon }) => (
          <TabsTrigger
            key={itemValue}
            value={itemValue}
            className="relative h-full cursor-pointer px-4 text-muted-foreground transition-colors duration-200 hover:text-foreground data-[state=active]:bg-transparent data-[state=active]:text-primary-foreground data-[state=active]:shadow-none"
          >
            {itemValue === value && (
              <motion.span
                layoutId={layoutId}
                className="absolute inset-0 bg-primary"
                // Inline so Motion can keep the corners round while it resizes
                style={{ borderRadius: 6 }}
              />
            )}
            <span className="relative flex items-center gap-2">
              {Icon && <Icon />}
              {label}
            </span>
          </TabsTrigger>
        ))}
      </TabsList>
    </MotionConfig>
  );
}
