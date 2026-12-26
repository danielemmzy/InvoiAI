import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "md" | "sm" | "lg";

const classes = (variant: ButtonVariant, size: ButtonSize, extra?: string) =>
  ["v3-btn", `v3-btn--${variant}`, size === "md" ? "" : `v3-btn--${size}`, extra ?? ""]
    .filter(Boolean)
    .join(" ");

/**
 * Canonical button. 40px tall, 10px radius, 20px inline padding, 600 weight.
 * `busy` disables the control without changing its label so an in-flight
 * mutation can never be double-submitted.
 */
export function Button({
  variant = "primary",
  size = "md",
  icon,
  busy,
  children,
  className,
  disabled,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  busy?: boolean;
}) {
  return (
    <button
      type={rest.type ?? "button"}
      className={classes(variant, size, className)}
      disabled={disabled || busy}
      aria-busy={busy || undefined}
      {...rest}
    >
      {icon ? (
        <span aria-hidden="true" className="sk-i sk-i-16">
          {icon}
        </span>
      ) : null}
      {children}
    </button>
  );
}

/** Same geometry as a button, rendered as a link for navigation actions. */
export function ButtonLink({
  href,
  variant = "primary",
  size = "md",
  icon,
  children,
  className,
}: {
  href: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Link href={href} className={classes(variant, size, className)}>
      {icon ? (
        <span aria-hidden="true" className="sk-i sk-i-16">
          {icon}
        </span>
      ) : null}
      {children}
    </Link>
  );
}

export default Button;
