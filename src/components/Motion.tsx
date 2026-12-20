"use client";

import NumberFlow from "@number-flow/react";
import { MotionConfig } from "motion/react";

export const spring = { type: "spring", visualDuration: 0.22, bounce: 0 } as const;

export function MotionProvider({ children }: { children: React.ReactNode }) {
  return <MotionConfig reducedMotion="user">{children}</MotionConfig>;
}

export function Money({ kop }: { kop: number }) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      <NumberFlow
        locales="ru-BY"
        value={kop / 100}
        format={{ minimumFractionDigits: kop % 100 ? 2 : 0, maximumFractionDigits: 2 }}
      />{" "}
      BYN
    </span>
  );
}
