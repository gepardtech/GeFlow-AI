import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-semibold ring-offset-background transition-all duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.98] disabled:hover:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "cta-btn bg-sky-500 text-white shadow-sm shadow-sky-500/25 hover:bg-sky-600 hover:text-white hover:shadow-lg hover:shadow-sky-500/35 dark:bg-sky-500 dark:text-white dark:hover:bg-sky-400 dark:hover:text-slate-950",
        destructive: "cta-btn bg-rose-600 text-white shadow-sm shadow-rose-500/25 hover:bg-rose-700 hover:text-white hover:shadow-lg hover:shadow-rose-500/35",
        outline: "cta-btn-outline border border-border bg-card text-foreground shadow-xs hover:bg-sky-500/10 hover:text-foreground hover:border-sky-500/60 hover:shadow-md hover:shadow-sky-500/20 dark:hover:bg-sky-400/15 dark:hover:text-foreground",
        secondary: "cta-btn bg-secondary text-white shadow-sm shadow-secondary/25 hover:bg-purple-600 hover:text-white hover:shadow-lg hover:shadow-purple-500/35",
        ghost: "text-foreground/85 hover:bg-primary/10 hover:text-foreground hover:translate-y-0",
        link: "text-sky-600 dark:text-sky-400 underline-offset-4 hover:underline hover:translate-y-0",
        hero: "cta-btn bg-hero-gradient text-white font-bold shadow-lg shadow-primary/30 hover:opacity-95 hover:text-white hover:shadow-xl hover:shadow-primary/45",
        "hero-outline": "cta-btn-outline border-2 border-primary-foreground/40 text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground hover:shadow-lg hover:shadow-primary/25 backdrop-blur-sm",
        accent: "cta-btn bg-accent text-white shadow-sm shadow-accent/25 hover:bg-purple-600 hover:text-white hover:shadow-lg hover:shadow-purple-500/35",
      },
      size: {
        default: "h-10 px-4 py-2",
        sm: "h-9 rounded-md px-3",
        lg: "h-11 rounded-md px-8",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return <Comp className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />;
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
