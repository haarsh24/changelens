import { formatPrice } from "~/utils";

export function cartLine(total: number) {
  return formatPrice(total);
}
