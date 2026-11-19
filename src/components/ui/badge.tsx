import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-none border border-black px-2.5 py-0.5 font-sans text-xs font-bold focus:outline-2 focus:outline-offset-2 focus:outline-black",
  {
    variants: {
      variant: {
        default: "bg-black text-white hover:opacity-60",
        secondary: "bg-white text-black hover:opacity-60",
        destructive: "bg-white text-black hover:opacity-60",
        outline: "bg-white text-black hover:opacity-60",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <div className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };