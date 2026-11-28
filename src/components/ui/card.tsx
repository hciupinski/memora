import * as React from 'react';
// Adapted from shadcn/ui card (MIT), https://github.com/shadcn-ui/ui.
export function Card({ className = '', ...props }: React.ComponentProps<'div'>) {
  return (
    <div
      className={`rounded-xl border bg-card text-card-foreground shadow-sm ${className}`}
      {...props}
    />
  );
}
