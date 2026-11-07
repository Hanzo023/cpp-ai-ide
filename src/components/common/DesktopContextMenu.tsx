import React from 'react';
import * as ContextMenuPrimitive from '@radix-ui/react-context-menu';
import { clsx } from 'clsx';

export const ContextMenu = ContextMenuPrimitive.Root;
export const ContextMenuTrigger = ContextMenuPrimitive.Trigger;
export const ContextMenuGroup = ContextMenuPrimitive.Group;
export const ContextMenuPortal = ContextMenuPrimitive.Portal;
export const ContextMenuSub = ContextMenuPrimitive.Sub;
export const ContextMenuRadioGroup = ContextMenuPrimitive.RadioGroup;

export const ContextMenuContent = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Content>
>(({ className, ...props }, ref) => (
  <ContextMenuPrimitive.Portal>
    <ContextMenuPrimitive.Content
      ref={ref}
      className={clsx(
        'z-50 min-w-[200px] overflow-hidden rounded-xl border border-ide-border bg-ide-surface/95 p-1 text-ide-text shadow-2xl backdrop-blur-xl animate-in fade-in-80 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
        'specular-rim text-[13px] select-none',
        className
      )}
      {...props}
    />
  </ContextMenuPrimitive.Portal>
));
ContextMenuContent.displayName = ContextMenuPrimitive.Content.displayName;

export const ContextMenuItem = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Item>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Item> & {
    inset?: boolean;
    shortcut?: string;
  }
>(({ className, inset, shortcut, children, ...props }, ref) => (
  <ContextMenuPrimitive.Item
    ref={ref}
    className={clsx(
      'group relative flex h-7.5 cursor-pointer items-center justify-between rounded-lg px-2 text-[12px] font-medium outline-none transition-colors',
      'hover:bg-ide-hover hover:text-ide-text focus:bg-ide-hover focus:text-ide-text data-[disabled]:pointer-events-none data-[disabled]:opacity-40',
      inset && 'pl-7',
      className
    )}
    {...props}
  >
    <div className="flex items-center gap-2 text-ide-text group-hover:text-ide-text min-w-0">{children}</div>
    {shortcut && (
      <span className="ml-auto pl-3 font-mono text-[10px] tracking-wide text-ide-muted group-hover:text-ide-text">
        {shortcut}
      </span>
    )}
  </ContextMenuPrimitive.Item>
));
ContextMenuItem.displayName = ContextMenuPrimitive.Item.displayName;

export const ContextMenuSeparator = React.forwardRef<
  React.ElementRef<typeof ContextMenuPrimitive.Separator>,
  React.ComponentPropsWithoutRef<typeof ContextMenuPrimitive.Separator>
>(({ className, ...props }, ref) => (
  <ContextMenuPrimitive.Separator
    ref={ref}
    className={clsx('-mx-1 my-1 h-px bg-ide-border', className)}
    {...props}
  />
));
ContextMenuSeparator.displayName = ContextMenuPrimitive.Separator.displayName;
