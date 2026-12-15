import { clsx, type ClassValue } from 'clsx';

// classname merge (spec 05-components §11.2: className merges last at
// every call site via cn(variantClasses, className)).
export function cn(...inputs: ClassValue[]): string {
  return clsx(inputs);
}
