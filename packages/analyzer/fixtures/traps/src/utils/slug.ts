import { kebabCase } from "lodash";

export function slugify(input: string): string {
  return kebabCase(input);
}
