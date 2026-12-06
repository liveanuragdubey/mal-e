// Slots let an earlier wave render a later wave's component without importing it.
// A slice's index.ts calls registerSlot; <Slot name ... /> renders nothing until then.
import { createElement, useSyncExternalStore, type ComponentType, type ReactNode } from 'react';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyComponent = ComponentType<any>;

const registry = new Map<string, AnyComponent>();
const listeners = new Set<() => void>();
let version = 0;

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const snapshot = () => version;

export function registerSlot(name: string, component: AnyComponent): void {
  registry.set(name, component);
  version++;
  for (const fn of listeners) fn();
}

export function hasSlot(name: string): boolean {
  return registry.has(name);
}

/** Tests only: forget every registration. */
export function __resetSlotsForTest(): void {
  registry.clear();
  version++;
  for (const fn of listeners) fn();
}

export type SlotProps = { name: string; children?: ReactNode; [prop: string]: unknown };

/** Renders the component registered under `name` with the other props, or nothing. */
export function Slot({ name, ...props }: SlotProps): ReactNode {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const C = registry.get(name);
  return C ? createElement(C, props) : null;
}

/** Renders the slot when registered, otherwise its children as they are (used for `gate`). */
export function SlotOr({ name, children, ...props }: SlotProps): ReactNode {
  useSyncExternalStore(subscribe, snapshot, snapshot);
  const C = registry.get(name);
  return C ? createElement(C, props, children) : children;
}
