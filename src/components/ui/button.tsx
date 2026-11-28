import * as React from 'react';
// Adapted from shadcn/ui button (MIT), https://github.com/shadcn-ui/ui.
export function Button({
  className = '',
  type = 'button',
  ...props
}: React.ComponentProps<'button'>) {
  return (
    <button
      type={type}
      className={`inline-flex min-h-10 items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50 ${className}`}
      {...props}
    />
  );
}
