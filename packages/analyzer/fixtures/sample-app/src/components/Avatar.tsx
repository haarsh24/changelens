export function Avatar({ name }: { name: string }) {
  return <span>{name.slice(0, 1)}</span>;
}
