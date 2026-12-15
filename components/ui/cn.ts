import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// classname merge (spec 05-components §11.2: className merges last at
// every call site via cn(variantClasses, className)). twMerge makes
// conflicting utilities resolve to the later class instead of CSS order.
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
