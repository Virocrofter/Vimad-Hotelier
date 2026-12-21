import type { HTMLAttributes as DivHTMLAttributes, KeyboardEvent as DivKeyboardEvent } from 'react';
import {
  createContext,
  forwardRef,
  useContext,
  useState,
  useCallback,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cn } from '../../lib/utils';

/* ─── TabItem-array API (legacy) ─── */

export interface TabItem {
  id: string;
  label: ReactNode;
  content: ReactNode;
  disabled?: boolean;
}

interface TabsProps {
  tabs?: TabItem[];
  defaultTab?: string;
  className?: string;
  onChange?: (id: string) => void;
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  children?: ReactNode;
}

/* ─── Compound tabs context ─── */

interface TabsContextValue {
  value: string;
  setValue: (value: string) => void;
}

const TabsContext = createContext<TabsContextValue | null>(null);

function useTabsContext() {
  const ctx = useContext(TabsContext);
  if (!ctx) throw new Error('Tabs components must be used within <Tabs>');
  return ctx;
}

/* Arrow-key navigation over [role=tab] triggers (P8) */
function handleTabKeyDown(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'Home' && e.key !== 'End') {
    return;
  }
  const triggers = Array.from(
    e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])')
  );
  if (!triggers.length) return;
  e.preventDefault();
  const current = triggers.indexOf(document.activeElement as HTMLButtonElement);
  let next = current < 0 ? 0 : current;
  if (e.key === 'ArrowRight') next = (current + 1) % triggers.length;
  if (e.key === 'ArrowLeft') next = (current - 1 + triggers.length) % triggers.length;
  if (e.key === 'Home') next = 0;
  if (e.key === 'End') next = triggers.length - 1;
  triggers[next].focus();
  triggers[next].click();
}

function CompoundTabs({
  value,
  defaultValue,
  onValueChange,
  className,
  children,
}: Omit<TabsProps, 'tabs' | 'defaultTab' | 'onChange'>) {
  const isControlled = value !== undefined;
  const [internalValue, setInternalValue] = useState(defaultValue ?? '');
  const currentValue = isControlled ? (value as string) : internalValue;

  const setValue = useCallback(
    (next: string) => {
      if (!isControlled) setInternalValue(next);
      onValueChange?.(next);
    },
    [isControlled, onValueChange]
  );

  return (
    <TabsContext.Provider value={{ value: currentValue, setValue }}>
      <div className={cn('space-y-4', className)}>{children}</div>
    </TabsContext.Provider>
  );
}

type ExtendedTabsListProps = DivHTMLAttributes<HTMLDivElement> & { children?: ReactNode };

export function TabsList({ className, children, onKeyDown, ...rest }: ExtendedTabsListProps) {
  return (
    <div
      {...rest}
      role="tablist"
      onKeyDown={onKeyDown}
      className={cn('flex w-full items-center overflow-x-auto border-b border-border', className)}
    >
      {children}
    </div>
  );
}

type ExtendedTabsTriggerProps = DivHTMLAttributes<HTMLButtonElement> & {
  value: string;
  children?: ReactNode;
};

export const TabsTrigger = forwardRef<HTMLButtonElement, ExtendedTabsTriggerProps>(
  ({ value, children, className, onKeyDown, ...rest }, ref) => {
    const { value: active, setValue } = useTabsContext();
    const handleTriggerKeyDown = (event: DivKeyboardEvent<HTMLButtonElement>) => {
      onKeyDown?.(event);
      if (event.defaultPrevented) return;
      if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(event.key)) return;
      const buttons = Array.from(
        event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>(
          'button[role="tab"]'
        ) ?? []
      );
      const index = buttons.indexOf(event.currentTarget);
      if (index === -1) return;
      let nextIndex = index;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % buttons.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + buttons.length) % buttons.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = buttons.length - 1;
      event.preventDefault();
      event.stopPropagation();
      const nextButton = buttons[nextIndex];
      nextButton?.focus();
      const nextValue = nextButton?.dataset.value;
      if (nextValue) setValue(nextValue);
    };
    return (
      <button
        {...rest}
        ref={ref}
        type="button"
        role="tab"
        data-value={value}
        aria-selected={active === value}
        tabIndex={active === value ? 0 : -1}
        onClick={() => setValue(value)}
        onKeyDown={handleTriggerKeyDown}
        className={cn(
          'relative flex items-center gap-2 border-b-2 shrink-0 whitespace-nowrap px-4 py-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          active === value
            ? 'border-primary text-primary'
            : 'border-transparent text-text-secondary hover:text-text-primary',
          className
        )}
      >
        {children}
      </button>
    );
  }
);
TabsTrigger.displayName = 'TabsTrigger';

type ExtendedTabsContentProps = DivHTMLAttributes<HTMLDivElement> & {
  value: string;
  forceMount?: boolean;
};

export function TabsContent({
  value,
  forceMount = false,
  children,
  className,
  ...rest
}: ExtendedTabsContentProps) {
  const { value: active } = useTabsContext();
  const isActive = active === value;
  if (!forceMount && !isActive) return null;
  return (
    <div
      {...rest}
      role="tabpanel"
      hidden={!isActive}
      data-state={isActive ? 'active' : 'inactive'}
      className={cn(className, !isActive && 'hidden')}
    >
      {children}
    </div>
  );
}

export function Tabs({ tabs, defaultTab, onChange, children, ...compoundProps }: TabsProps) {
  if (tabs) {
    return (
      <LegacyTabs tabs={tabs} defaultTab={defaultTab} onChange={onChange} {...compoundProps} />
    );
  }
  return <CompoundTabs {...compoundProps}>{children}</CompoundTabs>;
}

function LegacyTabs({
  tabs,
  defaultTab,
  className,
  onChange,
}: Required<Pick<TabsProps, 'tabs'>> & TabsProps) {
  const [active, setActive] = useState(defaultTab ?? tabs[0]?.id);

  const handleChange = (id: string) => {
    setActive(id);
    onChange?.(id);
  };

  const activeTab = tabs.find((t) => t.id === active) ?? tabs[0];

  return (
    <div className={cn('space-y-4', className)}>
      <div
        role="tablist"
        onKeyDown={handleTabKeyDown}
        className="flex w-full items-center border-b border-border"
      >
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active === tab.id}
            tabIndex={active === tab.id ? 0 : -1}
            disabled={tab.disabled}
            onClick={() => handleChange(tab.id)}
            className={cn(
              'relative flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium transition-colors',
              active === tab.id
                ? 'border-primary text-primary'
                : 'border-transparent text-text-secondary hover:text-text-primary',
              tab.disabled && 'cursor-not-allowed opacity-50'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>
      <div role="tabpanel">{activeTab?.content}</div>
    </div>
  );
}
