import {
  cloneElement,
  createContext,
  forwardRef,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  Attributes as ReactAttributes,
  ButtonHTMLAttributes as ReactButtonHTMLAttributes,
  HTMLAttributes as ReactHTMLAttributes,
  MouseEvent as ReactMouseEvent,
  MutableRefObject as ReactMutableRefObject,
  ReactElement,
  ReactNode,
  Ref as ReactRef,
} from 'react';
import { cn } from '@/lib/utils';

// ─── DropdownMenu Root ───

const DropdownMenuContext = createContext<{
  open: boolean;
  setOpen: (open: boolean) => void;
}>({
  open: false,
  setOpen: () => {},
});

const DropdownMenu = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);

  return (
    <DropdownMenuContext.Provider value={{ open, setOpen }}>
      <div className="relative inline-block text-left">{children}</div>
    </DropdownMenuContext.Provider>
  );
};

// ─── DropdownMenu Trigger ───

type TriggerChildProps = {
  className?: string;
  onClick?: (e: ReactMouseEvent<HTMLButtonElement>) => void;
  ref?: ReactRef<HTMLButtonElement>;
};

const DropdownMenuTrigger = forwardRef<
  HTMLButtonElement,
  ReactButtonHTMLAttributes<HTMLButtonElement> & {
    asChild?: boolean;
  }
>(({ className, children, onClick, asChild = false, ...props }, ref) => {
  const { open, setOpen } = useContext(DropdownMenuContext);

  const handleClick = (e: ReactMouseEvent<HTMLButtonElement>) => {
    setOpen(!open);
    onClick?.(e);
  };

  // asChild: merge props INTO the child instead of wrapping it in a <button>
  // (prevents illegal <button> inside <button> when the child is a Button)
  if (asChild && isValidElement<TriggerChildProps>(children)) {
    const childProps = children.props;

    const setRefs = (node: HTMLButtonElement | null) => {
      // Only handle the forwarded ref — do not attempt to merge with child ref
      // Merging with children.props.ref violates React Compiler immutability rules
      // Child components that need ref access should use forwardRef at their call site
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref && typeof ref === 'object') {
        (ref as ReactMutableRefObject<HTMLButtonElement | null>).current = node;
      }
    };

    return cloneElement(
      children as ReactElement<Record<string, unknown>>,
      {
        ...props,
        ref: setRefs,
        className: cn('inline-flex justify-center', className, childProps.className),
        onClick: (e: ReactMouseEvent<HTMLButtonElement>) => {
          childProps.onClick?.(e);
          handleClick(e);
        },
      } as ReactAttributes & Record<string, unknown>
    );
  }

  return (
    <button
      ref={ref}
      type="button"
      className={cn('inline-flex justify-center', className)}
      onClick={handleClick}
      {...props}
    >
      {children}
    </button>
  );
});
DropdownMenuTrigger.displayName = 'DropdownMenuTrigger';

// ─── DropdownMenu Content ───

const DropdownMenuContent = forwardRef<
  HTMLDivElement,
  ReactHTMLAttributes<HTMLDivElement> & {
    align?: 'start' | 'center' | 'end';
  }
>(({ className, align = 'end', children, ...props }, ref) => {
  const { open, setOpen } = useContext(DropdownMenuContext);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (contentRef.current && !contentRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    if (open) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [open, setOpen]);

  if (!open) return null;

  const alignClasses = {
    start: 'left-0',
    center: 'left-1/2 -translate-x-1/2',
    end: 'right-0',
  };

  return (
    <div
      ref={(node) => {
        contentRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref && typeof ref === 'object') {
          (ref as ReactMutableRefObject<HTMLDivElement | null>).current = node;
        }
      }}
      className={cn(
        'absolute z-50 mt-2 min-w-[8rem] overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md',
        alignClasses[align],
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
});
DropdownMenuContent.displayName = 'DropdownMenuContent';

// ─── DropdownMenu Item ───

const DropdownMenuItem = forwardRef<
  HTMLButtonElement,
  ReactButtonHTMLAttributes<HTMLButtonElement>
>(({ className, onClick, ...props }, ref) => {
  const { setOpen } = useContext(DropdownMenuContext);

  return (
    <button
      ref={ref}
      type="button"
      className={cn(
        'relative flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground',
        className
      )}
      onClick={(e) => {
        setOpen(false);
        onClick?.(e);
      }}
      {...props}
    />
  );
});
DropdownMenuItem.displayName = 'DropdownMenuItem';

// ─── DropdownMenu Label ───

const DropdownMenuLabel = forwardRef<HTMLDivElement, ReactHTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('px-2 py-1.5 text-sm font-semibold', className)} {...props} />
  )
);
DropdownMenuLabel.displayName = 'DropdownMenuLabel';

// ─── DropdownMenu Separator ───

const DropdownMenuSeparator = forwardRef<HTMLDivElement, ReactHTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('-mx-1 my-1 h-px bg-muted', className)} {...props} />
  )
);
DropdownMenuSeparator.displayName = 'DropdownMenuSeparator';

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
};
