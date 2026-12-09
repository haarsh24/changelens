import { y } from "./y";

export function x(n: number): number {
  return n > 0 ? y(n - 1) : 0;
}
