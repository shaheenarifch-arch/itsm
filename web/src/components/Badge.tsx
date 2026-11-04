export function Badge({ value }: { value: string }) {
  const k = value.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return <span className={`badge b-${k}`}>{value}</span>;
}
