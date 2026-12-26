"use client";

import type { ReactNode } from "react";
import { Icon } from "./ui";

/**
 * Batch 1 board primitives for the procurement family.
 *
 * Every measurement here is transcribed from the approved panels in
 * `authority-extracts/boards-v2` (1440x900 device frame): page heading at
 * y≈97/34px, content band x 278..1405, summary card 96px tall in a two-column
 * grid with a 14px gutter, and a 76px action bar pinned to the bottom of the
 * viewport at y 816.6. Screens compose these; nothing else defines new spacing.
 */

export type BoardTone = "green" | "blue" | "lilac" | "amber" | "red" | "neutral";

const TONE_TILE: Record<BoardTone, string> = {
  green: "bg-[#E5F6F2] text-[#0F6B4A]",
  blue: "bg-[#EAF0FF] text-[#234EDC]",
  lilac: "bg-[#F1EBFF] text-[#5A3AC7]",
  amber: "bg-[#FFF2D8] text-[#8A5A0B]",
  red: "bg-[#FCE9ED] text-[#B4232F]",
  neutral: "bg-[#EEF1F8] text-[#5D6886]",
};

/**
 * One board page: the heading band (title + subtitle), the content column and
 * the optional bottom action bar. Children land on the band below the heading.
 */
export function BoardPage({
  title,
  subtitle,
  action,
  footer,
  children,
}: {
  title: string;
  subtitle?: string;
  /** Top-right control rendered on the heading row (e.g. `Add supplier`). */
  action?: ReactNode;
  /** Action bar pinned inside the band, `y 816.6`, 76px tall. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="sp-root">
      <main className="w-full min-h-[calc(100vh-64px)] bg-[#F3F6FC]">
        <div className="pl-12 pr-[35px] pt-8 pb-[140px]">
          <div className="flex items-start justify-between gap-6">
            <div>
              <h1 className="text-[34px] leading-[42px] font-bold text-[#142643] tracking-[-0.02em]">{title}</h1>
              {subtitle && <p className="mt-[7px] text-[15px] leading-[22px] text-[#546484]">{subtitle}</p>}
            </div>
            {action && <div className="shrink-0 pt-[3px]">{action}</div>}
          </div>
          <div className="pt-[25px]">{children}</div>
        </div>
        {footer}
      </main>
    </div>
  );
}

/**
 * The board's summary card: 556.8 x 96, white, 12px radius, a 30px icon tile at
 * (14, 13), a 16px title beside it and the record line below.
 */
export function BoardSummaryCard({
  icon,
  tone = "blue",
  title,
  value,
  titleAs = "h2",
}: {
  icon: string;
  tone?: BoardTone;
  title: string;
  value: ReactNode;
  titleAs?: "h2" | "h3";
}) {
  const Heading = titleAs;
  return (
    <section className="relative min-h-[96px] rounded-xl bg-white border border-[#D9E2F0]">
      <span className={`absolute left-[14px] top-[13px] w-[30px] h-[30px] rounded-lg flex items-center justify-center ${TONE_TILE[tone]}`}>
        <Icon name={icon} size={18} />
      </span>
      <Heading className="absolute left-[54px] top-[11px] right-[14px] text-[16px] leading-[24px] font-semibold text-[#142643] truncate">{title}</Heading>
      <p className="absolute left-[15px] top-[46px] right-[14px] text-[14px] leading-[20px] text-[#546484] truncate">{value}</p>
    </section>
  );
}

/** Two-column board card grid (556.8px columns, 14px gutter, 14px row gap). */
export function BoardCardGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-[14px] gap-y-[14px]">{children}</div>;
}

/** The 1127.5 x 76 action bar at the bottom of the board. */
export function BoardActionBar({ children }: { children: ReactNode }) {
  return (
    <div className="sticky bottom-0 z-10 bg-[#F9FBFE] border-t border-[#E4ECF7]">
      <div className="pl-12 pr-[35px] h-[76px] flex items-center justify-end gap-4">{children}</div>
    </div>
  );
}

/** Text-only board footer action (no box in the approved panels). */
export function BoardLinkAction({
  children,
  onClick,
  href,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
}) {
  const cls = "text-[15px] leading-[24px] font-semibold text-[#234EDC] hover:underline disabled:text-[#8C99B4] disabled:no-underline disabled:cursor-not-allowed px-2";
  if (href && !disabled) return <a href={href} className={cls}>{children}</a>;
  return <button type="button" onClick={onClick} disabled={disabled} className={cls}>{children}</button>;
}

/** Secondary board action: white 120x48 button, 1px #D9E2F0 border. */
export function BoardSecondaryAction({
  children,
  onClick,
  disabled,
  title,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="h-[48px] min-w-[120px] px-5 rounded-lg bg-white border border-[#D9E2F0] text-[15px] font-semibold text-[#142643] hover:bg-[#F4F7FC] disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}

/** Primary board action: #234EDC, 120x48. `note` renders the board's HOLD mark. */
export function BoardPrimaryAction({
  children,
  onClick,
  disabled,
  title,
  note,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  title?: string;
  note?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      className="h-[48px] min-w-[120px] px-5 rounded-lg bg-[#234EDC] hover:bg-[#1B3FBE] text-[15px] font-semibold text-white disabled:bg-[#8C99B4] disabled:cursor-not-allowed inline-flex items-center gap-2"
    >
      <span>{children}</span>
      {note && <span className="text-[11px] font-bold tracking-[0.04em] text-white/85">{note}</span>}
    </button>
  );
}

/** Labelled form field: 14px bold label over a 46px control, 82px row pitch. */
export function BoardField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="block text-[14px] leading-[22px] font-semibold text-[#142643]">{label}</span>
      <div className="mt-[2px]">{children}</div>
    </label>
  );
}

/** Board text control: 100% wide, 46px tall white field, 13px inset. */
export const BOARD_INPUT =
  "w-full h-[46px] px-[13px] rounded-lg bg-white border border-[#CBD7E8] text-[15px] leading-[22px] text-[#142643] focus:border-[#234EDC] placeholder:text-[#8C99B4]";

/** Two-column board form (555.8px columns, 16px gutter, 82px row pitch). */
export function BoardFormGrid({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-[16px] gap-y-[12px]">{children}</div>;
}

/** The board's danger-tinted secondary action (Block supplier). */
export function BoardDangerAction({
  children,
  onClick,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="h-[48px] min-w-[126px] px-5 rounded-lg bg-[#FFF0F2] border border-[#D9E2F0] text-[15px] font-semibold text-[#B4232F] hover:bg-[#FDE4E8] disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {children}
    </button>
  );
}
