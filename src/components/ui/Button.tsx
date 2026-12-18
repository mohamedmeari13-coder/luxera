import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { Icon, type IconName } from "./Icon";

export type ButtonVariant = "solid" | "outline" | "quiet" | "foil";
export type ButtonSize = "sm" | "md" | "lg";

/*
 * solid: the main action of a screen, onyx.
 * outline: a second action next to it.
 * quiet: low-emphasis text actions ("Edit", "Remove").
 * foil: champagne, reserved for the one decisive action of a flow (paying for an order).
 */
const variants: Record<ButtonVariant, string> = {
  solid: "bg-onyx text-pearl hover:bg-onyx-soft",
  outline: "border border-onyx text-onyx hover:bg-onyx/[0.04]",
  quiet:
    "text-onyx underline decoration-champagne decoration-1 underline-offset-[6px] hover:decoration-onyx px-0!",
  foil: "bg-[linear-gradient(100deg,#d6bb85,#efe0bd_45%,#c8a96e)] text-onyx hover:brightness-[1.03] shadow-[inset_0_0_0_1px_rgba(127,94,42,0.45)]",
};

const sizes: Record<ButtonSize, string> = {
  sm: "h-9 px-4 text-sm gap-2",
  md: "h-12 px-7 text-[0.9375rem] gap-2.5",
  lg: "h-14 px-9 text-base gap-3",
};

export function buttonClasses(
  variant: ButtonVariant = "solid",
  size: ButtonSize = "md",
  className?: string,
) {
  return cn(
    "inline-flex select-none items-center justify-center whitespace-nowrap rounded-[var(--radius-control)] font-medium tracking-[0.02em]",
    "transition-[background-color,filter,text-decoration-color] duration-200 ease-[var(--ease-silk)]",
    "active:translate-y-px disabled:pointer-events-none disabled:opacity-45 aria-disabled:pointer-events-none aria-disabled:opacity-45",
    variants[variant],
    sizes[size],
    className,
  );
}

type Common = {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
  iconPosition?: "start" | "end";
  children: ReactNode;
};

function Content({
  icon,
  iconPosition = "start",
  children,
  busy,
}: Pick<Common, "icon" | "iconPosition" | "children"> & { busy?: boolean }) {
  return (
    <>
      {busy ? (
        <span
          className="size-4 animate-spin rounded-full border border-current border-e-transparent"
          aria-hidden="true"
        />
      ) : (
        icon && iconPosition === "start" && <Icon name={icon} size={18} />
      )}
      <span>{children}</span>
      {!busy && icon && iconPosition === "end" && (
        <Icon name={icon} size={18} />
      )}
    </>
  );
}

type ButtonProps = Common &
  Omit<ComponentProps<"button">, "children"> & { busy?: boolean };

/** A button. While `busy`, it shows a spinner and cannot be pressed twice. */
export function Button({
  variant,
  size,
  icon,
  iconPosition,
  busy = false,
  className,
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClasses(variant, size, className)}
      aria-busy={busy || undefined}
      disabled={rest.disabled || busy}
      {...rest}
    >
      <Content icon={icon} iconPosition={iconPosition} busy={busy}>
        {children}
      </Content>
    </button>
  );
}

type LinkProps = Common & Omit<ComponentProps<typeof Link>, "children">;

/** A link that looks like a button: for navigation, never for actions. */
export function ButtonLink({
  variant,
  size,
  icon,
  iconPosition,
  className,
  children,
  ...rest
}: LinkProps) {
  return (
    <Link className={buttonClasses(variant, size, className)} {...rest}>
      <Content icon={icon} iconPosition={iconPosition}>
        {children}
      </Content>
    </Link>
  );
}
